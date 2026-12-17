"use client";
import { useEffect, useState } from "react";
import { checkerRequest } from "./checker-capture";
import {
  daily,
  storageKey,
  retryKey,
  nextRefresh,
  refreshPrefix,
  refreshRules,
  sources,
  type Batch,
} from "../lib/checker-refresh";
import type { CaptureTarget } from "../lib/checker-helper";
import { apiFetch, getApiSessionEpoch } from "../lib/api";

async function capture(
  target: CaptureTarget,
  signal: AbortSignal,
): Promise<Batch> {
  const session = { ...target, token: crypto.randomUUID() };
  const response = checkerRequest(session, "refresh");
  if (response !== "auto-ready")
    throw new Error(
      response === "busy"
        ? "Another collection is active"
        : "Install browser helper 2.21.0 and reload",
    );
  const stop = () => checkerRequest(session, "stop");
  signal.addEventListener("abort", stop, { once: true });
  try {
    const started = Date.now();
    while (Date.now() - started < 15 * 60000) {
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
      signal.throwIfAborted();
      const raw = checkerRequest(session, "progress");
      if (!raw || raw === "overflow")
        throw new Error("Capture stopped or exceeded the size limit");
      const batch = JSON.parse(raw);
      if (batch.paused) throw new Error("Incomplete capture");
      if (batch.finished && batch.ready) return batch;
      if (!batch.message && Date.now() - started > 60000)
        throw new Error("Check your sign-in and source page");
    }
    throw new Error("Capture timed out");
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}

type Saved = {
  id: string;
  updatedAt: string;
  rules: { type: string; data?: string; bookmarkCodes?: string[] }[];
};
const changeEvent = "geostats-refresh-change";
const updateEvent = "geostats-checker-updated";
const progressEvent = "geostats-checker-progress";
const notify = () => window.dispatchEvent(new Event(changeEvent));
let suspended = false;

export function clearCheckerSchedule(id: string) {
  try {
    localStorage.removeItem(storageKey(id));
    localStorage.removeItem(retryKey(id));
    notify();
  } catch {
    /* Storage unavailable. */
  }
}

async function update(checker: Saved, signal: AbortSignal) {
  const { id } = checker;
  const key = storageKey(id);
  const last = localStorage.getItem(key);
  if (
    last === null ||
    Date.now() - Number(last) < daily ||
    Number(localStorage.getItem(retryKey(id))) > Date.now() ||
    !checker.rules.some((r) => sources(r).length)
  )
    return;
  const report = (message: string) =>
    window.dispatchEvent(
      new CustomEvent(progressEvent, { detail: { id, message } }),
    );
  const epoch = getApiSessionEpoch();
  const valid = () =>
    !signal.aborted &&
    !suspended &&
    epoch === getApiSessionEpoch() &&
    localStorage.getItem(key) === last;
  try {
    const rules = await refreshRules(checker.rules, (target) => {
      if (!valid()) throw new Error("Refresh cancelled");
      report("Refreshing " + (target.value || target.kind) + "…");
      return capture(target, signal);
    });
    if (!valid()) return;
    const saved =
      JSON.stringify(checker.rules) !== JSON.stringify(rules)
        ? await apiFetch<{ checker: Saved }>("/challenge-checkers/" + id, {
            method: "PATCH",
            body: JSON.stringify({
              rules,
              expectedUpdatedAt: checker.updatedAt,
            }),
            signal,
          })
        : null;
    if (!valid()) return;
    localStorage.removeItem(retryKey(id));
    localStorage.setItem(key, String(Date.now()));
    report("");
    if (saved) {
      const result = await apiFetch("/challenge-checkers/" + id + "/run", {
        method: "POST",
        signal,
      }).catch(() => null);
      if (!signal.aborted && getApiSessionEpoch() === epoch)
        window.dispatchEvent(
          new CustomEvent(updateEvent, {
            detail: { checker: saved.checker, result },
          }),
        );
    }
  } catch (error) {
    if (!valid()) return;
    localStorage.setItem(retryKey(id), String(Date.now() + 3600000));
    report(
      (error instanceof Error ? error.message : "Refresh failed") +
        ". Keeping the saved snapshot. Retrying later.",
    );
  }
}

// Mounted once inside the session gate so navigation does not cancel collection.
// The browser lock prevents two tabs from driving the same userscript session.
export function CheckerRefreshScheduler() {
  useEffect(() => {
    let controller: AbortController | undefined;
    let nextAttempt = 0;
    function schedule() {
      try {
        const due = nextRefresh(localStorage);
        const wake = Number.isFinite(due)
          ? String(due <= Date.now() ? Date.now() + 3600000 : due)
          : "off";
        document.documentElement.setAttribute(
          "data-geostats-next-refresh",
          wake,
        );
      } catch {
        /* Storage is disabled. */
      }
    }
    async function check() {
      if (controller || suspended) return;
      const run = new AbortController();
      controller = run;
      document.documentElement.setAttribute(
        "data-geostats-refresh-running",
        "true",
      );
      try {
        const work = async () => {
          if (
            nextRefresh(localStorage) > Date.now() ||
            Date.now() < nextAttempt
          )
            return;
          const { checkers } = await apiFetch<{ checkers: Saved[] }>(
            "/challenge-checkers",
            { signal: run.signal },
          );
          for (const checker of checkers) {
            if (run.signal.aborted || suspended) break;
            await update(checker, run.signal);
          }
          // Back off only for unresolved schedules, e.g. another account's checker.
          if (!run.signal.aborted)
            nextAttempt =
              nextRefresh(localStorage) <= Date.now()
                ? Date.now() + 3600000
                : 0;
        };
        if (navigator.locks)
          await navigator.locks.request(
            "geostats-checker-refresh",
            { ifAvailable: true },
            (lock) => (lock ? work() : undefined),
          );
        else await work();
      } catch {
        // Signed-out sessions, offline browsers and disabled storage leave data unchanged.
        nextAttempt = Date.now() + 3600000;
      } finally {
        controller = undefined;
        if (mounted)
          document.documentElement.removeAttribute(
            "data-geostats-refresh-running",
          );
        if (!run.signal.aborted) {
          schedule();
          window.dispatchEvent(new Event("geostats-refresh-settled"));
          if (location.pathname === "/checker-refresh")
            document.documentElement.setAttribute(
              "data-refresh-settled",
              "true",
            );
        }
      }
    }
    const change = () => {
      schedule();
      if (suspended) controller?.abort();
      nextAttempt = 0;
      window.setTimeout(start, 0);
    };
    let mounted = true;
    const start = () => {
      if (mounted) void check();
    };
    const storage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith(refreshPrefix)) change();
    };
    window.addEventListener(changeEvent, change);
    window.addEventListener("storage", storage);
    schedule();
    const first = window.setTimeout(start, 1000);
    const timer = window.setInterval(start, 60000);
    return () => {
      mounted = false;
      document.documentElement.removeAttribute("data-geostats-refresh-running");
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener(changeEvent, change);
      window.removeEventListener("storage", storage);
      controller?.abort();
    };
  }, []);
  return null;
}

export function useCheckerRefresh<T extends Saved, R>(
  checkers: T[],
  pause: boolean,
  onUpdated: (checker: T, result: R | null) => void,
) {
  const [preferences, setPreferences] = useState<Record<string, number>>({});
  const [status, setStatus] = useState<Record<string, string>>({});
  useEffect(() => {
    suspended = pause;
    notify();
    return () => {
      suspended = false;
      notify();
    };
  }, [pause]);
  useEffect(() => {
    function read() {
      const enabled: Record<string, number> = {};
      try {
        for (const checker of checkers) {
          const saved = localStorage.getItem(storageKey(checker.id));
          if (saved !== null) enabled[checker.id] = Number(saved);
        }
      } catch {
        return;
      }
      setPreferences(enabled);
    }
    const progress = (event: Event) => {
      const { id, message } = (event as CustomEvent).detail;
      setStatus((old) => ({ ...old, [id]: message }));
    };
    const updated = (event: Event) => {
      const { checker, result } = (event as CustomEvent).detail;
      onUpdated(checker, result);
    };
    read();
    window.addEventListener(progressEvent, progress);
    window.addEventListener(updateEvent, updated);
    window.addEventListener("geostats-refresh-settled", read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(progressEvent, progress);
      window.removeEventListener(updateEvent, updated);
      window.removeEventListener("geostats-refresh-settled", read);
      window.removeEventListener("storage", read);
    };
  }, [checkers, onUpdated]);

  return (checker: T) => {
    if (!checker.rules.some((r) => sources(r).length)) return null;
    const { id } = checker;
    const enabled = id in preferences;
    return (
      <div>
        <label>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => {
              const next = { ...preferences };
              try {
                if (event.target.checked) {
                  localStorage.setItem(storageKey(id), "0");
                  next[id] = 0;
                } else {
                  localStorage.removeItem(storageKey(id));
                  delete next[id];
                }
              } catch {
                setStatus((old) => ({
                  ...old,
                  [id]: "Allow browser storage to change this setting.",
                }));
                return;
              }
              localStorage.removeItem(retryKey(id));
              notify();
              setStatus((old) => ({ ...old, [id]: "" }));
              setPreferences(next);
            }}
          />{" "}
          Refresh daily on this browser
        </label>
        {!enabled && status[id] && <small role="alert">{status[id]}</small>}
        {enabled && (
          <small role="status">
            {status[id] ||
              (preferences[id]
                ? "Last checked " + new Date(preferences[id]).toLocaleString()
                : "Waiting to refresh")}{" "}
            · Opens signed-in background tabs when Geostats is open or the
            optional scheduler wakes it. Saves refreshed data to this checker.
          </small>
        )}
      </div>
    );
  };
}

export function SchedulerDownload() {
  return (
    <details>
      <summary>Refresh when Geostats is closed</summary>
      <p>
        Enable daily refresh on a saved checker. Browser helper 2.21.0 or later
        runs updates from any Geostats page.
      </p>
      <p>
        To refresh with all Geostats tabs closed, download and unzip the
        optional Chrome or Edge extension. In Manage extensions, enable
        Developer mode, choose Load unpacked and select the extracted folder.
        Reload Geostats once to register the schedule.
      </p>
      <button
        className="ghost-button"
        type="button"
        onClick={async () => {
          const { downloadScheduler } =
            await import("../lib/checker-extension");
          downloadScheduler();
        }}
      >
        Download scheduler
      </button>
      <p>
        The browser must be running with the same profile signed in. The
        scheduler opens a temporary background tab when updates are due. Disable
        daily refresh on each checker to stop scheduling.
      </p>
    </details>
  );
}
