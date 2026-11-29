"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Database, Download } from "lucide-react";
import { apiFetch } from "../lib/api";

type GsakImportStatus = {
  connected: boolean;
  lastImportedAt: string | null;
  scriptVersion: string | null;
  latestScriptVersion: string;
  updateAvailable: boolean;
};

type GsakImportPanelProps = {
  onImportActivity?: () => void | Promise<unknown>;
};

export function GsakImportPanel({ onImportActivity }: GsakImportPanelProps) {
  const [status, setStatus] = useState<GsakImportStatus | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lastImportedAtRef = useRef<string | null | undefined>(undefined);
  const statusRequestInFlightRef = useRef(false);
  const statusGenerationRef = useRef(0);

  const refreshStatus = useCallback(async () => {
    if (statusRequestInFlightRef.current) return;
    statusRequestInFlightRef.current = true;
    const generation = statusGenerationRef.current;
    try {
      const nextStatus = await apiFetch<GsakImportStatus>(
        "/collector/gsak/status",
      );
      if (generation !== statusGenerationRef.current) return;
      const previousLastImportedAt = lastImportedAtRef.current;
      lastImportedAtRef.current = nextStatus.lastImportedAt;
      setStatus(nextStatus);
      if (
        previousLastImportedAt !== undefined &&
        nextStatus.lastImportedAt !== previousLastImportedAt
      ) {
        void onImportActivity?.();
      }
    } catch {
      // Keep the most recent status when a poll fails temporarily.
    } finally {
      statusRequestInFlightRef.current = false;
    }
  }, [onImportActivity]);

  useEffect(() => {
    const poll = () => {
      if (document.visibilityState === "visible") void refreshStatus();
    };
    poll();
    const interval = window.setInterval(poll, 3000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [refreshStatus]);

  async function downloadConnector() {
    setBusy(true);
    setMessage(null);
    try {
      const data = await apiFetch<{ fileName: string; macro: string; scriptVersion: string }>(
        "/collector/gsak/setup",
        { method: "POST" },
      );
      const url = URL.createObjectURL(
        new Blob([data.macro], { type: "text/plain;charset=utf-8" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = data.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      // Setup committed this version. Ignore any poll started before the download.
      statusGenerationRef.current += 1;
      lastImportedAtRef.current = null;
      setStatus({
        connected: true,
        lastImportedAt: null,
        scriptVersion: data.scriptVersion,
        latestScriptVersion: data.scriptVersion,
        updateAvailable: false,
      });
      setMessage(
        "Connector downloaded. Open GeostatsImport.gsk and let GSAK install it, then run the macro from GSAK.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not prepare the GSAK connector",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="upload-zone">
      <Database size={42} />
      <div className="form">
        <div>
          <h2>Import from GSAK</h2>
          <p className="muted">
            The connector starts with a full sync. Later runs default to Quick
            sync for recent finds. Choose Full sync in GSAK to pick up older
            edits or backdated finds. Both modes include your owned caches and
            missing trackable journey caches. If GSAK cannot fetch a cache,
            export it as GPX or ZIP and upload it on the Upload page.
          </p>
        </div>
        {status?.updateAvailable ? (
          <div className="gsak-update-banner" role="status">
            <strong>GSAK import script update available</strong>
            <p>
              {status.scriptVersion
                ? `Version ${status.latestScriptVersion} is available. Your last download was version ${status.scriptVersion}.`
                : "Download the latest script to bring your GSAK connector up to date."}{" "}
              Open GeostatsImport.gsk to install it in GSAK and replace your
              existing macro before your next import.
            </p>
          </div>
        ) : null}
        <button
          className="secondary-button"
          type="button"
          disabled={busy}
          onClick={() => void downloadConnector()}
        >
          <Download size={18} />
          {busy
            ? "Preparing connector…"
            : status?.updateAvailable
              ? "Download updated script"
              : status?.connected
                ? "Download a new connector"
                : "Set up GSAK import"}
        </button>
        {status?.lastImportedAt ? (
          <p className="muted">
            Last GSAK import:{" "}
            {new Date(status.lastImportedAt).toLocaleString("sv-SE")}
          </p>
        ) : null}
        {message ? <p className="muted">{message}</p> : null}
      </div>
    </section>
  );
}
