import { BadRequestException } from "@nestjs/common";
import { fork } from "node:child_process";
import { join } from "node:path";
import type { ParsedCache } from "@geostats/gpx-parser";
import type { CacheImportPreviewResult } from "@geostats/shared";

const PREVIEW_TIMEOUT_MS = 15_000;
const PARSER_LIMITS = {
  IMPORT_MAX_BYTES: 15 * 1024 * 1024,
  IMPORT_MAX_ZIP_ENTRIES: 25,
  IMPORT_MAX_ZIP_ENTRY_BYTES: 5 * 1024 * 1024,
  IMPORT_MAX_ZIP_TOTAL_BYTES: 25 * 1024 * 1024,
  IMPORT_MAX_WAYPOINTS: 25_000
};

export type PreviewCache = Omit<ParsedCache, "raw" | "hiddenDate"> & { hiddenDate: string | null };
export type DetailedPreview = CacheImportPreviewResult & { records?: PreviewCache[] };
export type PreviewInput = { compare?: boolean; path: string; fileName: string; gcUsername?: string | null };
export type PreviewResult = { preview: DetailedPreview } | { error: string };

export type PreviewProcessOptions = {
  forkProcess?: typeof fork;
  timeoutMs?: number;
};

export function runImportPreview(
  input: PreviewInput,
  options?: PreviewProcessOptions
): Promise<DetailedPreview> {
  const env = Object.fromEntries(Object.entries(PARSER_LIMITS).map(([name, cap]) => {
    const configured = Number(process.env[name]);
    return [name, String(configured > 0 ? Math.min(configured, cap) : cap)];
  }));
  const forkProcess = options?.forkProcess ?? fork;
  const timeoutMs = options?.timeoutMs ?? PREVIEW_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let result: PreviewResult | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const settle = (outcome: { kind: "resolve"; value: DetailedPreview } | { kind: "reject"; error: Error }) => {
      if (settled) return;
      settled = true;
      if (timeout !== undefined) clearTimeout(timeout);
      if (outcome.kind === "reject") reject(outcome.error);
      else resolve(outcome.value);
    };
    let child: ReturnType<typeof fork>;
    try {
      child = forkProcess(join(__dirname, "import-preview.worker.js"), [], {
        execArgv: ["--max-old-space-size=128"],
        env,
        stdio: ["ignore", "ignore", "ignore", "ipc"]
      });
    } catch {
      settle({ kind: "resolve", value: { previewUnavailable: true } });
      return;
    }
    const failUnavailable = () => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore kill errors when the child never spawned or already exited.
      }
      settle({ kind: "resolve", value: { previewUnavailable: true } });
    };
    timeout = setTimeout(() => {
      timedOut = true;
      failUnavailable();
    }, timeoutMs);
    child.once("message", (message: PreviewResult) => { result = message; });
    child.on("error", () => failUnavailable());
    child.once("close", (code) => {
      if (timedOut || code !== 0 || !result) {
        // A parser failure must not prevent a confirmed import.
        settle({ kind: "resolve", value: { previewUnavailable: true } });
      } else if ("error" in result) {
        settle({ kind: "reject", error: new BadRequestException(result.error) });
      } else {
        settle({ kind: "resolve", value: result.preview });
      }
    });
    try {
      child.send(input, (error) => { if (error) failUnavailable(); });
    } catch {
      failUnavailable();
    }
  });
}
