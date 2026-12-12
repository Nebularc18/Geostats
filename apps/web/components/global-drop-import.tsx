"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { UploadCloud, X } from "lucide-react";
import { CacheImportReview, useCacheImportReview } from "./cache-import-review";
import { Modal } from "./ui/modal";

export function GlobalDropImport({ onOpen }: { onOpen?: () => void } = {}) {
  const [dragging, setDragging] = useState(false);
  const state = useCacheImportReview();
  const { review, selectFiles, close, uploadInProgress } = state;
  const [toast, setToast] = useState<{ text: string; isError: boolean } | null>(null);
  const dragDepthRef = useRef(0);
  const onOpenRef = useRef(onOpen);

  useEffect(() => {
    onOpenRef.current = onOpen;
  }, [onOpen]);

  useEffect(() => {
    const hasFiles = (event: DragEvent) =>
      Array.from(event.dataTransfer?.types ?? []).includes("Files");

    const isLocalDrop = (event: DragEvent) => event.defaultPrevented ||
      (event.target instanceof Element && Boolean(event.target.closest('input[type="file"]')));

    const resetDrag = () => {
      dragDepthRef.current = 0;
      setDragging(false);
    };

    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event) || uploadInProgress.current) return;
      if (isLocalDrop(event)) { resetDrag(); return; }
      event.preventDefault();
      dragDepthRef.current += 1;
      setDragging(true);
    };

    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      if (isLocalDrop(event)) { resetDrag(); return; }
      event.preventDefault();
    };

    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      if (isLocalDrop(event)) { resetDrag(); return; }
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setDragging(false);
      }
    };

    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      resetDrag();
      if (isLocalDrop(event)) return;
      event.preventDefault();
      if (uploadInProgress.current) {
        setToast({ text: "Wait for the current upload to finish before dropping another file.", isError: true });
        return;
      }
      const files = Array.from(event.dataTransfer?.files ?? []).filter((candidate) =>
        /\.(gpx|zip)$/i.test(candidate.name)
      );
      if (!files.length) {
        setToast({ text: "Drop a .gpx or .zip file to import into Geostats.", isError: true });
        return;
      }
      onOpenRef.current?.();
      setToast(null);
      selectFiles(files);
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [selectFiles, uploadInProgress]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <>
      {dragging ? (
        <div className="ds-drop-overlay" aria-hidden="true">
          <div className="ds-drop-box">
            <UploadCloud size={44} />
            <strong>Drop GPX or Pocket Query ZIP to import</strong>
            <span>Review each file before importing</span>
          </div>
        </div>
      ) : null}

      {review ? (
        <Modal className="ds-cmdk-backdrop" label="Review GPX or ZIP" onClose={close}>
          <div className="ds-cmdk-dialog ds-drop-dialog">
            <div className="ds-drop-dialog-header"><h2>Review GPX or ZIP</h2></div>
            <CacheImportReview state={state} onComplete={setToast} focusMode />
          </div>
        </Modal>
      ) : null}

      {toast ? (
        <div className={`ds-drop-toast${toast.isError ? " error" : ""}`} role={toast.isError ? "alert" : "status"}>
          <span>{toast.text}</span>
          <Link href="/imports">View imports →</Link>
          <button type="button" className="row-delete" aria-label="Dismiss" onClick={() => setToast(null)}>
            <X size={14} />
          </button>
        </div>
      ) : null}
    </>
  );
}
