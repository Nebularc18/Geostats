"use client";

import { CACHE_IMPORT_MODES, formatCacheImportPreview, ImportStatus, type CacheImportMode, type CacheImportPreviewResult } from "@geostats/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../lib/api";

type Review = {
  file: File;
  preview?: CacheImportPreviewResult;
  error?: string;
};

export function useCacheImportReview() {
  const [review, setReview] = useState<Review | null>(null);
  const [mode, setMode] = useState<CacheImportMode | "">("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const previewRequest = useRef<AbortController | null>(null);
  const uploadInProgress = useRef(false);

  const staged = useRef<string | undefined>(undefined);
  const [remaining, setRemaining] = useState<File[]>([]);
  const preferred = useRef<CacheImportMode | undefined>(undefined);
  const discard = useCallback(() => {
    previewRequest.current?.abort();
    const id = staged.current;
    staged.current = undefined;
    if (id) void apiFetch(`/imports/${encodeURIComponent(id)}/discard`, { method: "POST" }).catch(() => undefined);
  }, []);
  useEffect(() => discard, [discard]);

  const close = useCallback(() => {
    if (uploadInProgress.current) return;
    discard();
    setRemaining([]);
    setReview(null);
    setUploadError("");
    setMode("");
  }, [discard]);

  const selectFile = useCallback(async (file: File, preferredMode?: CacheImportMode) => {
    if (uploadInProgress.current) return;
    discard();
    const request = new AbortController();
    previewRequest.current = request;
    setReview({ file });
    setUploadError("");
    setMode("");
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("stage", "1");
      const preview = await apiFetch<CacheImportPreviewResult>("/imports/preview", { method: "POST", body, signal: request.signal });
      if (request.signal.aborted) return;
      staged.current = preview.previewId;
      setReview({ file, preview });
      setMode("previewUnavailable" in preview ? "" : preferredMode ?? preview.suggestedMode ?? "");
    } catch (error) {
      if (!request.signal.aborted) {
        setReview({ file, error: error instanceof Error ? error.message : "Could not read this file." });
      }
    }
  }, [discard]);

  const selectFiles = useCallback((files: File[], preferredMode?: CacheImportMode) => {
    if (!files.length || uploadInProgress.current) return;
    preferred.current = preferredMode;
    setRemaining(files.slice(1));
    void selectFile(files[0], preferredMode);
  }, [selectFile]);

  function advance() {
    if (remaining.length) selectFiles(remaining, preferred.current);
    else close();
  }

  async function confirm() {
    if (!review?.preview || !mode || uploadInProgress.current) return;
    uploadInProgress.current = true;
    setUploading(true);
    setUploadError("");
    try {
      const body = new FormData();
      const id = review.preview.previewId;
      if (!id) body.append("file", review.file);
      body.append("purpose", mode);
      const { import: job } = await apiFetch<{ import: { id: string; status: ImportStatus } }>(id ? `/imports/${encodeURIComponent(id)}/confirm` : "/imports/upload", { method: "POST", body });
      window.dispatchEvent(new CustomEvent("geostats:imports-updated", { detail: job }));
      staged.current = undefined;
      uploadInProgress.current = false;
      advance();
      return job.status === ImportStatus.FAILED
        ? { text: "The import could not queue. Retry it from history.", isError: true }
        : { text: "Import queued.", isError: false };
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Upload failed.");
    } finally {
      uploadInProgress.current = false;
      setUploading(false);
    }
  }

  return { review, mode, setMode, uploading, uploadError, selectFiles, advance, remaining, close, confirm, uploadInProgress };
}

export function CacheImportReview({ state, onComplete, focusMode }: {
  state: ReturnType<typeof useCacheImportReview>;
  onComplete: (result: { text: string; isError: boolean }) => void;
  focusMode?: boolean;
}) {
  const { review, mode, setMode, uploading, uploadError, close, confirm } = state;
  if (!review) return null;

  return (
    <form className="form" onSubmit={(event) => {
      event.preventDefault();
      void confirm().then((result) => { if (result) onComplete(result); });
    }}>
      <strong>{review.file.name}</strong>
      {state.remaining.length > 0 && <span>{state.remaining.length} more to review</span>}
      {review.preview?.previewId && <small>Confirm within 15 minutes. Unconfirmed files expire automatically.</small>}
      {review.error ? <p className="error" role="alert">{review.error}</p> : null}
      {!review.preview && !review.error ? <p className="muted" role="status">Reading file…</p> : null}
      {review.preview ? <>
        <p className="muted" role="status">{formatCacheImportPreview(review.preview)}</p>
        <label>
          What does the file contain?
          <select autoFocus={focusMode} value={mode} disabled={uploading} onChange={(event) => setMode(event.target.value as CacheImportMode | "")}>
            <option value="" disabled>Choose an import type</option>
            {CACHE_IMPORT_MODES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </> : null}
      {uploadError ? <p className="error" role="alert">{uploadError}</p> : null}
      <div className="logbook-header-actions" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="secondary-button" disabled={uploading} onClick={close}>Cancel</button>
        {state.remaining.length > 0 && <button type="button" className="secondary-button" disabled={uploading} onClick={state.advance}>Skip file</button>}
        {review.preview ? <button type="submit" className="primary-button" disabled={uploading || !mode}>
          {uploading ? "Uploading…" : "Queue import"}
        </button> : null}
      </div>
    </form>
  );
}
