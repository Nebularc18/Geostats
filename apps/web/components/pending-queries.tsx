"use client";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../lib/api";
import {
  pendingPrefix,
  pendingQueries,
  queryFile,
  updatePending,
  type PendingQuery,
} from "../lib/pending-queries";
import type { TravelSession } from "../lib/travel-storage";
import { notifyLibraryUpdate } from "../lib/library-updates";

export function PendingQueries({
  session,
  restore,
}: {
  session: TravelSession;
  restore: (q: PendingQuery) => void;
}) {
  const [items, setItems] = useState<PendingQuery[]>([]);
  const [message, tell] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const onRestore = useRef(restore);
  onRestore.current = restore;
  async function run(id: string, blob?: Blob) {
    if (active.current || !session.isCurrent()) return;
    active.current = true;
    setBusy(true);
    async function importQuery() {
      const item = pendingQueries(session).find((q) => q.id === id);
      if (!item)
        throw new Error(
          "No matching pending query for this account. Open Travel with the account and browser that created it.",
        );
      const options = {
        signal: session.signal,
        headers: { "X-Geostats-Account-Id": session.userId },
      };
      if (!item.job) {
        if (!blob) throw new Error("Choose a ready file for this route.");
        tell("Importing " + item.name + "…");
        const body = new FormData();
        body.append("file", await queryFile(blob));
        body.append("purpose", "cache-list");
        const response = await apiFetch<{ import: { id: string } }>(
          "/imports/upload",
          { ...options, method: "POST", body },
        );
        item.job = response.import.id;
        updatePending(session, item, "job");
        window.dispatchEvent(
          new CustomEvent("geostats:imports-updated", {
            detail: response.import,
          }),
        );
      }
      tell("Waiting for Geostats to finish importing " + item.name + "…");
      for (let attempt = 0; attempt < 60; attempt++) {
        if (!session.isCurrent()) return;
        const { import: job } = await apiFetch<{ import: { status: string } }>(
          "/imports/" + encodeURIComponent(item.job),
          { ...options, cache: "no-store" },
        );
        if (!session.isCurrent()) return;
        if (job.status === "COMPLETED") {
          updatePending(session, item, "remove");
          notifyLibraryUpdate(session.userId);
          tell("Imported " + item.name + " into your cache library.");
          onRestore.current(item);
          return;
        }
        if (job.status === "FAILED") {
          delete item.job;
          updatePending(session, item, "job");
          throw new Error("Import failed. Check the file and try again.");
        }
        await new Promise((resolve) => window.setTimeout(resolve, 3000));
      }
      tell("This import is still running. Choose Check import to resume.");
    }
    try {
      if (navigator.locks)
        await navigator.locks.request(
          "pq:" + id,
          { ifAvailable: true },
          async (lock) => {
            if (!lock)
              throw new Error("Another Travel tab is importing this query.");
            await importQuery();
          },
        );
      else await importQuery();
    } catch (error) {
      if (session.isCurrent())
        tell(
          error instanceof Error
            ? error.message
            : "Could not import the query.",
        );
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    const refresh = () => setItems(pendingQueries(session));
    const sync = (e: StorageEvent) => {
      if (e.key?.startsWith(pendingPrefix(session))) refresh();
    };
    refresh();
    window.addEventListener("storage", sync);
    window.addEventListener("geostats-pending-changed", refresh);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("geostats-pending-changed", refresh);
    };
  }, [session]);
  useEffect(() => {
    if (location.hash !== "#query-import") return;
    if (!window.opener) {
      tell(
        "The browser blocked the transfer. Download the file and choose it below.",
      );
      return;
    }
    const source = window.opener;
    const origin = "https://www.geocaching.com";
    tell("Waiting for the Pocket Query download…");
    const receive = (e: MessageEvent) => {
      if (
        e.origin !== origin ||
        e.source !== source ||
        e.data?.type !== "geostats-pq"
      )
        return;
      cleanup();
      window.opener = null;
      history.replaceState(history.state, "", location.pathname);
      if (e.data.error)
        tell(
          "Download unavailable. Download the file on Geocaching.com and choose it below.",
        );
      else void run(e.data.id, e.data.blob);
    };
    const cleanup = () => {
      window.removeEventListener("message", receive);
      window.clearTimeout(timer);
    };
    const timer = window.setTimeout(() => {
      cleanup();
      tell(
        "Transfer timed out. Retry from Geocaching.com or choose the file below.",
      );
    }, 100000);
    window.addEventListener("message", receive);
    source.postMessage("geostats-pq-ready", origin);
    return cleanup;
  }, [session]);
  if (!items.length && !message) return null;
  return (
    <section className="panel outing" aria-label="Pocket Query imports">
      {message && <p role="status">{message}</p>}
      {!!items.length && (
        <>
          <h2>Pending Pocket Queries</h2>
          <p>
            Open{" "}
            <a
              href="https://www.geocaching.com/pocket/"
              target="_blank"
              rel="noreferrer"
            >
              Pocket Queries Ready for Download
            </a>{" "}
            and choose <strong>Import into Geostats</strong> on the matching
            row. You can also import the downloaded file here. Routes stay in
            this browser for 14 days.
          </p>
          {items.map((item) => (
            <div className="outing-row" key={item.id}>
              <strong>{item.name}</strong>
              {item.job ? (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => void run(item.id)}
                >
                  Check import
                </button>
              ) : (
                <label>
                  Import GPX or ZIP
                  <input
                    type="file"
                    accept=".gpx,.zip"
                    disabled={busy}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void run(item.id, file);
                    }}
                  />
                </label>
              )}
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => updatePending(session, item, "remove")}
              >
                Forget
              </button>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
