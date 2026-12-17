"use client";

import { type ImportHub, formatImportReceipt, ImportStatus } from "@geostats/shared";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AppShell } from "../../components/app-shell";
import { GsakImportPanel } from "../../components/gsak-import-panel";
import { apiFetch } from "../../lib/api";
import {
  hasActiveImports,
  type ImportListItem,
  type ImportsResponse,
} from "../../lib/imports";

const sourceLabels: Record<string, string> = {
  MY_FINDS_GPX: "My Finds GPX",
  MY_HIDES_GPX: "My Hides GPX",
  POCKET_QUERY: "Pocket Query",
  MANUAL_GPX: "Manual GPX",
  GEOCACHING_API: "Geocaching JSON",
  GSAK: "GSAK",
  GEOSTATS_EXPORT: "Geostats transfer",
};

export default function ImportsPage() {
  const [hub, setHub] = useState<ImportHub>();
  const [automatic, setAutomatic] = useState<string | null>(null);
  const [helper, setHelper] = useState<string | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const detect = () => {
      setHelper(root.getAttribute("data-geostats-helper-version"));
      setAutomatic(root.getAttribute("data-geostats-helper-auto-update"));
    };
    detect();
    const observer = new MutationObserver(detect);
    observer.observe(root, { attributes: true, attributeFilter: ["data-geostats-helper-version", "data-geostats-helper-auto-update"] });
    return () => observer.disconnect();
  }, []);
  const [hubError, setHubError] = useState(false);
  const [imports, setImports] = useState<ImportListItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await apiFetch<ImportsResponse>("/imports");
      setImports(data.imports);
      setError("");
      return data.imports;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load import history.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const reload = () => { void refresh(); };
    reload();
    window.addEventListener("geostats:imports-updated", reload);
    return () => window.removeEventListener("geostats:imports-updated", reload);
  }, [refresh]);

  useEffect(() => {
    if (loading || hasActiveImports(imports)) return;
    const controller = new AbortController();
    void apiFetch<ImportHub>("/imports/hub", { signal: controller.signal }).then(data => {
      if (!Array.isArray(data?.sources) || !Array.isArray(data?.issues)) throw new Error("Missing import status");
      if (!controller.signal.aborted) { setHub(data); setHubError(false); }
    }).catch(() => { if (!controller.signal.aborted) setHubError(true); });
    return () => controller.abort();
  }, [loading, imports]);

  useEffect(() => {
    if (!hasActiveImports(imports)) {
      return;
    }

    const interval = window.setInterval(() => {
      void refresh();
    }, 3000);

    return () => window.clearInterval(interval);
  }, [imports, refresh]);

  async function retry(id: string) {
    if (retrying) return;
    setRetrying(id);
    try {
      const data = await apiFetch<{ import?: { id?: string; status?: string } }>(`/imports/${encodeURIComponent(id)}/retry`, { method: "POST" });
      window.dispatchEvent(new CustomEvent("geostats:imports-updated", { detail: data?.import ?? { id } }));
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not retry the import.");
    } finally {
      setRetrying(null);
    }
  }

  return (
    <AppShell>
      <header className="page-header">
        <div>
          <p className="eyebrow">Data imports</p>
          <h1>Data hub</h1><Link href="/outings?tab=Data%20quality">Review logbook data quality</Link>
        </div>
      </header>
      <section className="panel">
        <h2>Data sources</h2>
        <div className="logbook-header-actions">
          <Link className="primary-button" href="/upload">Import files or owner logs</Link>
          <Link className="secondary-button" href="/mysteries">Capture a listing</Link>
          <Link className="secondary-button" href="/trackables">Trackable journeys</Link>
          <button type="button" className="secondary-button" onClick={() => window.dispatchEvent(new Event("geostats:imports-updated"))}>Refresh status</button>
        </div>
        <p>Browser helper · {helper ? `Version ${helper}` : "Not detected"}{helper && automatic === "true" && " · Automatic updates enabled"}{helper && automatic === "false" && " · Automatic updates off. Enable checks in Tampermonkey or reinstall a locally edited copy."} · <a href="/mysteries/tampermonkey.user.js" target="_blank" rel="noreferrer">Install or update</a></p>
        <p className="muted">On a Geocaching listing, press Alt+Shift+G with helper 2.14 or later to review it in Mysteries.</p>
        {hubError && <p className="error">Could not check data sources. Refresh status to retry.</p>}
        {hub?.sources.map(({ source, lastSync }) => <p key={source}>{sourceLabels[source] ?? source} · Last successful import {new Date(lastSync).toLocaleString()}</p>)}
        {hub && <details>
          <summary>Missing information · {hub.total} caches</summary>
          <p className="muted">Import a fresh GPX or open a listing and use the browser helper for puzzle text. Some caches have no hint.</p>
          {hub.total > hub.issues.length && <p>Showing the first {hub.issues.length} by number of missing fields.</p>}
          {hub.issues.map(({ code, missing }) => <p key={code}><a href={`https://coord.info/${encodeURIComponent(code)}`} target="_blank" rel="noreferrer">{code}</a> · {missing.join(", ")}</p>)}
        </details>}
      </section>
      <GsakImportPanel />
      <section className="panel">
        <h2>Import history</h2>
        {error ? <p className="error" role="alert">{error} <button type="button" onClick={() => void refresh()}>Reload</button></p> : null}
        {loading ? <p role="status">Loading import history…</p> : null}
        <div className="table-list">
          {imports.map((item) => (
            <div key={item.id} className="table-row import-row">
              <span>
                <strong>{item.fileName}</strong>
                <small>
                  {new Date(item.createdAt).toLocaleString("sv-SE")}
                </small>
                {item.status === ImportStatus.COMPLETED && item.receipt ? <small>{formatImportReceipt(item.receipt)}</small> : null}
                {item.errorMessage ? (
                  <small className="error">{item.errorMessage}</small>
                ) : null}
              </span>
              <span>{sourceLabels[item.source] ?? item.source}</span>
              <div>
                <strong>{item.status}</strong>
                {item.retryable ? <button className="secondary-button" type="button" disabled={retrying !== null} onClick={() => void retry(item.id)}>
                  {retrying === item.id ? "Retrying…" : "Retry"}
                </button> : null}
              </div>
            </div>
          ))}
          {!loading && !error && imports.length === 0 ? (
            <p className="muted">No import history yet.</p>
          ) : null}
        </div>
      </section>
    </AppShell>
  );
}
