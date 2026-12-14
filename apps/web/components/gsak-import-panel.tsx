"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Database, Download, ExternalLink } from "lucide-react";
import { apiFetch } from "../lib/api";

type GsakImportStatus = {
  connected: boolean;
  lastImportedAt: string | null;
  scriptVersion: string | null;
  latestScriptVersion: string;
  updateAvailable: boolean;
  launchUrl: string | null;
};

type GsakImportPanelProps = {
  onImportActivity?: () => void | Promise<unknown>;
};

export function GsakImportPanel({ onImportActivity }: GsakImportPanelProps) {
  const [status, setStatus] = useState<GsakImportStatus | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [launchRequested, setLaunchRequested] = useState(false);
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
        setLaunchRequested(false);
        window.dispatchEvent(new Event("geostats:imports-updated"));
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
    setLaunchRequested(false);
    try {
      const data = await apiFetch<{
        fileName: string;
        macro: string;
        scriptVersion: string;
        launchUrl: string;
      }>(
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
      setStatus({
        connected: true,
        lastImportedAt: lastImportedAtRef.current ?? null,
        scriptVersion: data.scriptVersion,
        latestScriptVersion: data.scriptVersion,
        updateAvailable: false,
        launchUrl: data.launchUrl,
      });
      setMessage(
        `Connector downloaded. Open ${data.fileName}, choose Install the macro in GSAK, then return here and click Import from GSAK.`,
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
          <p>Run the updated macro manually to add unfound caches, the current filter or the whole database. Refresh existing sends database batches and updates only codes already in your library. Library modes skip log sync and omit user notes.</p>
          <p className="muted">
            Install the connector once on your Windows PC. The import button
            opens GSAK and closes it after a successful sync. The first run
            does a full sync. Later runs sync recent finds, owned caches, and
            missing trackable journey caches. Run the macro from GSAK to choose
            Full sync for older edits or backdated finds. If GSAK cannot fetch
            a cache, upload it as GPX or ZIP on the Upload page.
          </p>
        </div>
        {status?.updateAvailable ? (
          <div className="gsak-update-banner" role="status">
            <strong>GSAK import script update available</strong>
            <p>
              {status.scriptVersion
                ? `Version ${status.latestScriptVersion} is available. Your last download was version ${status.scriptVersion}.`
                : "Download the latest script to bring your GSAK connector up to date."}{" "}
              Install the updated connector in GSAK to enable one-click import.
            </p>
          </div>
        ) : null}
        {status?.launchUrl && !busy ? (
          <a
            className="primary-button"
            href={status.launchUrl}
            onClick={() => {
              setMessage(null);
              setLaunchRequested(true);
            }}
          >
            <ExternalLink size={18} aria-hidden="true" />
            Import from GSAK
          </a>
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
        {message ? <p className="muted" role="status">{message}</p> : null}
        {launchRequested ? (
          <p className="muted" role="status">
            Allow your browser to open GSAK if prompted. If the import does not
            start, check that GSAK and the downloaded connector are installed on
            this PC.
          </p>
        ) : null}
      </div>
    </section>
  );
}
