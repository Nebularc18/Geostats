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

export function runImportPreview(input: PreviewInput): Promise<DetailedPreview> {
  const env = Object.fromEntries(Object.entries(PARSER_LIMITS).map(([name, cap]) => {
    const configured = Number(process.env[name]);
    return [name, String(configured > 0 ? Math.min(configured, cap) : cap)];
  }));
  return new Promise((resolve, reject) => {
    const child = fork(join(__dirname, "import-preview.worker.js"), [], {
      execArgv: ["--max-old-space-size=128"],
      env,
      stdio: ["ignore", "ignore", "ignore", "ipc"]
    });
    let result: PreviewResult | undefined;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, PREVIEW_TIMEOUT_MS);
    child.once("message", (message: PreviewResult) => { result = message; });
    child.on("error", () => child.kill("SIGKILL"));
    child.once("close", (code) => {
      clearTimeout(timeout);
      if (timedOut || code !== 0 || !result) {
        // A parser failure must not prevent a confirmed import.
        resolve({ previewUnavailable: true });
      } else if ("error" in result) {
        reject(new BadRequestException(result.error));
      } else {
        resolve(result.preview);
      }
    });
    child.send(input, (error) => { if (error) child.kill("SIGKILL"); });
  });
}
