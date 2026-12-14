"use client";

import Link from "next/link";
import { ImportStatus, formatImportReceipt } from "@geostats/shared";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { Database, Download, FileUp, Shield, UploadCloud } from "lucide-react";
import { AppShell } from "../../components/app-shell";
import { CacheImportReview, useCacheImportReview } from "../../components/cache-import-review";
import { apiFetch } from "../../lib/api";
import { hasActiveImports, type ImportListItem, type ImportsResponse } from "../../lib/imports";

export default function UploadPage() {
  const review = useCacheImportReview();
  const [result, setResult] = useState<{ text: string; isError: boolean } | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [csvMessage, setCsvMessage] = useState<string | null>(null);
  const [imports, setImports] = useState<ImportListItem[]>([]);
  const [gsakStatus, setGsakStatus] = useState<{ connected: boolean; lastImportedAt: string | null } | null>(null);
  const [gsakMessage, setGsakMessage] = useState<string | null>(null);
  const [gsakBusy, setGsakBusy] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminGsakBusy, setAdminGsakBusy] = useState(false);
  const [adminGsakMessage, setAdminGsakMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const data = await apiFetch<ImportsResponse>("/imports");
    setImports(data.imports);
    setHistoryError(false);
    return data.imports;
  }, []);

  useEffect(() => {
    const loadImports = () => void refresh().catch(() => setHistoryError(true));
    loadImports();
    window.addEventListener("geostats:imports-updated", loadImports);
    return () => window.removeEventListener("geostats:imports-updated", loadImports);
  }, [refresh]);

  useEffect(() => {
    void apiFetch<{ connected: boolean; lastImportedAt: string | null }>("/collector/gsak/status").then(setGsakStatus).catch(() => undefined);
    void apiFetch<{ isAdmin: boolean }>("/admin/access")
      .then((data) => setIsAdmin(Boolean(data.isAdmin)))
      .catch(() => setIsAdmin(false));
  }, []);

  useEffect(() => {
    if (!hasActiveImports(imports)) return;
    const interval = window.setInterval(() => {
      void refresh().catch(() => setHistoryError(true));
    }, 3000);
    return () => window.clearInterval(interval);
  }, [imports, refresh]);

  async function submitOwnerLogsCsv(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setCsvMessage("Importing owner logs...");
    try {
      const result = await apiFetch<{ added: number; changedCaches: number }>("/collector/received-logs/csv", {
        method: "POST",
        body: form
      });
      setCsvMessage(`Imported ${result.added} owner logs across ${result.changedCaches} hides.`);
      formElement.reset();
    } catch (error) {
      setCsvMessage(error instanceof Error ? error.message : "Owner log CSV import failed");
    }
  }

  async function downloadGsakConnector() {
    setGsakBusy(true);
    setGsakMessage(null);
    try {
      const data = await apiFetch<{ fileName: string; macro: string }>("/collector/gsak/setup", { method: "POST" });
      const url = URL.createObjectURL(new Blob([data.macro], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = data.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setGsakStatus((previous) => ({
        connected: true,
        lastImportedAt: previous?.lastImportedAt ?? null,
      }));
      setGsakMessage(`Connector downloaded. Open ${data.fileName} to install it, then run the macro in GSAK.`);
    } catch (error) {
      setGsakMessage(error instanceof Error ? error.message : "Could not prepare the GSAK connector");
    } finally {
      setGsakBusy(false);
    }
  }

  async function downloadAdminGsakConnector() {
    setAdminGsakBusy(true);
    setAdminGsakMessage(null);
    try {
      const data = await apiFetch<{ fileName: string; macro: string }>("/collector/gsak/admin-setup", { method: "POST" });
      const url = URL.createObjectURL(new Blob([data.macro], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = data.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setAdminGsakMessage(`Admin connector downloaded. Install ${data.fileName} in GSAK and run it whenever caches are missing across the instance.`);
    } catch (error) {
      setAdminGsakMessage(error instanceof Error ? error.message : "Could not prepare the admin GSAK connector");
    } finally {
      setAdminGsakBusy(false);
    }
  }

  return (
    <AppShell>
      <header className="page-header">
        <div>
          <p className="eyebrow">Data imports</p>
          <h1>Upload cache data</h1>
        </div>
      </header>
      <section className="upload-zone upload-purpose-zone" id="travel-cache-import">
        <UploadCloud size={42} />
        <div className="upload-zone-copy">
          <h2>Import a GPX or ZIP</h2>
          <p className="muted">Drop files here or choose several below. Review your finds, hides or travel caches before importing.</p>
        </div>
        <label className="form">
          GPX or ZIP file
          <input type="file" multiple accept=".gpx,.zip,application/gpx+xml,application/zip" disabled={review.uploading} onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (!files.length) return;
            setResult(null);
            const url = new URL(window.location.href);
            const fromTravel = url.hash === "#travel-cache-import" || url.searchParams.get("purpose") === "travel";
            void review.selectFiles(files, fromTravel ? "cache-list" : undefined);
          }} />
        </label>
        <CacheImportReview state={review} onComplete={setResult} />
        {result ? <p className={result.isError ? "error" : "muted"} role={result.isError ? "alert" : "status"}>{result.text}</p> : null}
      </section>
      <section className="upload-zone">
        <Database size={42} />
        <div className="form">
          <div>
            <h2>Import from GSAK</h2>
          <p className="muted">
            Optional. Install the connector once. Each run refreshes found and
            owned cache data in GSAK before sending it to Geostats, and loads
            cache codes that are missing from your trackable journeys. If GSAK
            cannot fetch a cache, export it as GPX or ZIP and upload that file
            above.
          </p>
          </div>
          <button className="secondary-button" type="button" disabled={gsakBusy} onClick={() => void downloadGsakConnector()}>
            <Download size={18} />
            {gsakBusy ? "Preparing connector…" : gsakStatus?.connected ? "Download a new connector" : "Set up GSAK import"}
          </button>
          {gsakStatus?.lastImportedAt ? (
            <p className="muted">Last GSAK import: {new Date(gsakStatus.lastImportedAt).toLocaleString("sv-SE")}</p>
          ) : null}
          {gsakMessage ? <p className="muted">{gsakMessage}</p> : null}
        </div>
      </section>
      {isAdmin ? (
        <section className="upload-zone">
          <Shield size={42} />
          <div className="form">
            <div>
              <h2>Admin: Missing caches GSAK script</h2>
              <p className="muted">
                Run this admin-only macro in GSAK to fetch unresolved GC codes across all users and import their shared cache details.
              </p>
            </div>
            <div className="logbook-header-actions" style={{ justifyContent: "center" }}>
              <button className="primary-button" type="button" disabled={adminGsakBusy} onClick={() => void downloadAdminGsakConnector()}>
                <Download size={18} />
                {adminGsakBusy ? "Preparing admin script…" : "Download admin GSAK script"}
              </button>
              <Link className="secondary-button" href="/admin">
                Open Admin console
              </Link>
            </div>
            {adminGsakMessage ? <p className="muted" role="status">{adminGsakMessage}</p> : null}
          </div>
        </section>
      ) : null}
      <section className="upload-zone">
        <FileUp size={42} />
        <form onSubmit={submitOwnerLogsCsv} className="form">
          <label>
            Owner log CSV
            <input name="file" type="file" accept=".csv,text/csv" required />
          </label>
          <button className="primary-button" type="submit">
            Import owner logs
          </button>
        </form>
        <p className="muted">Use the CSV command from Profile. Existing My Hides data must be imported first so the logs can be attached to those hides.</p>
        {csvMessage ? <p className="muted">{csvMessage}</p> : null}
      </section>
      <section className="panel">
        <h2>Latest imports</h2>
        <Link href="/imports">View import history</Link>
        {historyError ? <p className="error" role="alert">Could not load recent imports.</p> : null}
        <div className="table-list">
          {imports.map((item) => (
            <div key={item.id} className="table-row">
              <span>{item.fileName}{item.status === ImportStatus.COMPLETED && item.receipt ? <small>{formatImportReceipt(item.receipt)}</small> : null}</span>
              <strong>{item.status}</strong>
            </div>
          ))}
        </div>
      </section>
    </AppShell>
  );
}
