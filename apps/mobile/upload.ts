import type { CacheImportMode, CacheImportPreviewResult } from "@geostats/shared";

export type UploadKind = "cache" | "csv" | "trackable";

export type UploadAsset = {
  name: string;
  uri: string;
  mimeType?: string;
};

type PickResult =
  | { canceled: true; assets?: null }
  | { canceled: false; assets: UploadAsset[] };

type UploadDependencies = {
  pick: (options: { type: string[]; copyToCacheDirectory: true }) => Promise<PickResult>;
  createFile: (uri: string) => Blob;
  request: (path: string, body: FormData) => Promise<unknown>;
  refresh: () => Promise<unknown>;
  onMessage: (message: string) => void;
  mode?: CacheImportMode;
};

const uploadSpecs: Record<UploadKind, { types: string[]; path: string; uploading: string; complete: string }> = {
  cache: {
    types: ["application/gpx+xml", "application/zip", "text/xml", "*/*"],
    path: "/imports/upload",
    uploading: "Uploading import...",
    complete: "Import queued."
  },
  csv: {
    types: ["text/csv", "text/plain", "*/*"],
    path: "/collector/received-logs/csv",
    uploading: "Uploading owner logs...",
    complete: "Owner logs imported."
  },
  trackable: {
    types: ["application/gpx+xml", "application/zip", "text/csv", "application/json", "application/vnd.google-earth.kml+xml", "text/xml", "*/*"],
    path: "/trackables/import",
    uploading: "Uploading trackable history...",
    complete: "Trackable history imported."
  }
};

const acceptedCsvMimeTypes = new Set(["text/csv", "application/csv", "text/plain"]);

const cacheImportPickerOptions = { type: uploadSpecs.cache.types, copyToCacheDirectory: true } as const;

function cacheImportForm(asset: Pick<UploadAsset, "name">, file: Blob, mode?: CacheImportMode) {
  const form = new FormData();
  if (mode) form.append("purpose", mode);
  form.append("file", file, asset.name);
  return form;
}

export type CacheImportState = {
  review: { asset: UploadAsset; preview: CacheImportPreviewResult; mode: CacheImportMode | null } | null;
  busy: "picking" | "reading" | "uploading" | null;
  message: { text: string; isError?: boolean } | null;
};

type CacheImportRequest = <T>(path: string, body: FormData, signal?: AbortSignal) => Promise<T>;

export function createCacheImportFlow(
  { pick, createFile }: Pick<UploadDependencies, "pick" | "createFile">,
  onChange: (state: CacheImportState) => void,
  onQueued?: (id: string) => void
) {
  let state: CacheImportState = { review: null, busy: null, message: null };
  let operation: AbortController | null = null;

  function update(changes: Partial<CacheImportState>) {
    state = { ...state, ...changes };
    onChange(state);
  }

  function finish(request: AbortController) {
    if (operation !== request) return;
    operation = null;
    update({ busy: null });
  }

  function stop() {
    operation?.abort();
    operation = null;
  }

  let staged: { id: string; request: CacheImportRequest } | undefined;
  function discard() {
    if (staged) void staged.request("/imports/" + encodeURIComponent(staged.id) + "/discard", new FormData()).catch(() => undefined);
    staged = undefined;
  }

  return {
    async choose(request: CacheImportRequest, selected?: UploadAsset) {
      if (operation) return;
      const current = new AbortController();
      operation = current;
      update({ busy: "picking" });
      try {
        const picked = selected ? { canceled: false, assets: [selected] } : await pick(cacheImportPickerOptions);
        if (picked.canceled || current.signal.aborted) return;
        discard();
        const asset = picked.assets[0];
        update({ review: null, message: null });
        if (!asset || !/\.(gpx|zip)$/i.test(asset.name)) throw new Error("Choose a GPX or ZIP file.");
        update({ busy: "reading" });
        const body = cacheImportForm(asset, createFile(asset.uri));
        body.append("stage", "1");
        const preview = await request<CacheImportPreviewResult>("/imports/preview", body, current.signal);
        if (!current.signal.aborted) {
          if (preview.previewId) staged = { id: preview.previewId, request };
          const mode = "previewUnavailable" in preview ? null : preview.suggestedMode;
          update({ review: { asset, preview, mode } });
        }
      } catch (error) {
        if (!current.signal.aborted) update({ message: { text: error instanceof Error ? error.message : "Could not read this file.", isError: true } });
      } finally {
        finish(current);
      }
    },
    setMode(mode: CacheImportMode | null) {
      if (operation || !state.review) return;
      update({ review: { ...state.review, mode } });
    },
    cancel() {
      if (state.busy === "uploading") return;
      stop();
      discard();
      update({ review: null, busy: null, message: null });
    },
    async confirm(request: CacheImportRequest) {
      const review = state.review;
      if (!review?.mode || operation) return false;
      const current = new AbortController();
      operation = current;
      update({ busy: "uploading", message: null });
      try {
        const id = review.preview.previewId;
        const body = id ? new FormData() : cacheImportForm(review.asset, createFile(review.asset.uri), review.mode);
        if (id) body.append("purpose", review.mode);
        const { import: job } = await request<{ import: { id: string; status: string } }>(id ? "/imports/" + encodeURIComponent(id) + "/confirm" : "/imports/upload", body);
        staged = undefined;
        if (current.signal.aborted) return false;
        if (job.id) onQueued?.(job.id);
        update({
          review: null,
          message: job.status === "FAILED"
            ? { text: "The import could not queue. Retry it from history.", isError: true }
            : { text: "Import queued." }
        });
        return true;
      } catch (error) {
        if (!current.signal.aborted) update({ message: { text: error instanceof Error ? error.message : "Upload failed.", isError: true } });
        return false;
      } finally {
        finish(current);
      }
    },
    dispose() { stop(); if (state.busy !== "uploading") discard(); }
  };
}

function trackableImportMessage(response: unknown): string | null {
  if (!response || typeof response !== "object") return null;
  const summary = (response as { import?: { unresolvedCaches?: unknown; estimatedLogs?: unknown; inferredTrackables?: unknown } }).import;
  if (!summary || typeof summary !== "object") return null;
  const missing = Array.isArray(summary.unresolvedCaches) ? summary.unresolvedCaches.filter((code): code is string => typeof code === "string") : [];
  if (missing.length > 0) {
    const preview = missing.slice(0, 5).join(", ");
    return `Trackable history imported, but ${missing.length} cache record${missing.length === 1 ? " is" : "s are"} missing from your archive. Export those caches from GSAK as GPX/ZIP and import them, then retry this journey.${preview ? ` Missing: ${preview}${missing.length > 5 ? "…" : ""}` : ""}`;
  }
  if (typeof summary.estimatedLogs === "number" && summary.estimatedLogs > 0) {
    return "Trackable history imported. Dates were not supplied, so the file order was used.";
  }
  if (typeof summary.inferredTrackables === "number" && summary.inferredTrackables > 0) {
    return "Trackable history imported. The export had no TB code, so a temporary KML identifier was generated.";
  }
  return null;
}

function fileForUpload(kind: UploadKind, asset: UploadAsset, file: Blob) {
  if (kind !== "csv") return file;

  const pickerMimeType = asset.mimeType?.toLowerCase();
  const mimeType = pickerMimeType && acceptedCsvMimeTypes.has(pickerMimeType) ? pickerMimeType : "text/csv";
  return file.type === mimeType ? file : file.slice(0, file.size, mimeType);
}

export async function pickAndUploadDocument(kind: UploadKind, dependencies: UploadDependencies) {
  const spec = uploadSpecs[kind];
  try {
    const result = await dependencies.pick({ type: spec.types, copyToCacheDirectory: true });
    if (result.canceled) return "canceled" as const;

    const asset = result.assets[0];
    if (!asset) throw new Error("The selected file could not be opened");

    const file = dependencies.createFile(asset.uri);
    const form = kind === "cache" ? cacheImportForm(asset, file, dependencies.mode) : new FormData();
    if (kind !== "cache") form.append("file", fileForUpload(kind, asset, file), asset.name);
    dependencies.onMessage(spec.uploading);
    const response = await dependencies.request(spec.path, form);
    const job = response as { import?: { status?: string } } | null;
    dependencies.onMessage(
      kind === "trackable" ? trackableImportMessage(response) ?? spec.complete
        : kind === "cache" && job?.import?.status === "FAILED" ? "The import could not queue. Retry it from history."
          : spec.complete
    );
    await dependencies.refresh();
    return "uploaded" as const;
  } catch (error) {
    dependencies.onMessage(error instanceof Error ? error.message : "Upload failed");
    return "failed" as const;
  }
}
