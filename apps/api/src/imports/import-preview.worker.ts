import { readFile } from "node:fs/promises";
import { ImportParseLimitError, previewCacheImport } from "@geostats/gpx-parser";
import type { PreviewInput, PreviewResult } from "./import-preview-process";

process.once("message", async ({ path, fileName, gcUsername }: PreviewInput) => {
  let result: PreviewResult;
  try {
    const content = await readFile(path);
    result = { preview: await previewCacheImport(fileName, content, gcUsername) };
  } catch (error) {
    result = error instanceof ImportParseLimitError
      ? { preview: { previewUnavailable: true } }
      : { error: error instanceof Error ? error.message : "Could not read this GPX or ZIP file" };
  }

  process.send!(result, (error: Error | null) => {
    process.exitCode = error ? 1 : 0;
    if (process.connected) process.disconnect();
  });
});
