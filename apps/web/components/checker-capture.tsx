"use client";

import { useEffect, useState } from "react";
import type { CaptureRows, CaptureTarget } from "../lib/checker-helper";

type Session = CaptureTarget & { token: string };

export function checkerRequest(session: Session, action: string) {
  const root = document.documentElement;
  root.setAttribute("data-checker-action", action);
  root.setAttribute("data-checker-token", session.token);
  root.setAttribute("data-checker-kind", session.kind);
  root.setAttribute("data-checker-value", session.value);
  document.dispatchEvent(new Event("geostats-checker"));
  const answer = root.getAttribute("data-checker-answer");
  for (const name of ["action", "token", "kind", "value", "answer"])
    root.removeAttribute("data-checker-" + name);
  return answer;
}

export function CheckerCapture({
  data,
  onChange,
  disabled,
  source,
}: {
  data: string;
  onChange: (data: string) => void;
  disabled: boolean;
  source: string;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [progress, setProgress] = useState({ message: "", ready: false });
  const [rows, setRows] = useState<CaptureRows>({});
  const [code, setCode] = useState("");
  const [country, setCountry] = useState("");
  const [error, setError] = useState("");
  const list = (code || source.match(/\bBM[A-Z0-9]{2,38}\b/)?.[0] || "")
    .trim()
    .toUpperCase();

  useEffect(() => {
    if (!session) return;
    const poll = window.setInterval(() => {
      const result = checkerRequest(session, "progress");
      if (!result || result === "overflow") {
        setError(
          result
            ? "Collection exceeded the size limit."
            : "Collection expired or another session started.",
        );
        setSession(null);
      } else {
        const update = JSON.parse(result);
        setRows(update.rows);
        setProgress({
          message:
            update.message ||
            "Waiting for the source tab. Sign in if prompted.",
          ready: !!update.ready,
        });
      }
    }, 1500);
    return () => {
      window.clearInterval(poll);
      checkerRequest(session, "stop");
    };
  }, [session]);

  function start(kind: Session["kind"], value = "") {
    const next = { kind, value, token: crypto.randomUUID() };
    if (checkerRequest(next, "start") !== "auto-ready") {
      setError(
        "Install or update the browser helper to 2.19.0 or later, then reload this page.",
      );
      return;
    }
    setError("");
    setRows({});
    setProgress({ message: "Opening the source tab…", ready: false });
    setSession(next);
    window.open(
      (kind === "bookmarks"
        ? "https://www.geocaching.com/plan/lists/" + value
        : kind === "extremes"
          ? "https://project-gc.com/Tools/MapNESW"
          : "https://www.geocaching.com/my/souvenirs.aspx") +
        (kind === "extremes" ? "" : "#geostats-collect=" + next.token),
      "_blank",
      "noopener,noreferrer",
    );
  }

  const items = Object.values(rows);
  function attach() {
    if (!session || !items.length) return;
    try {
      const draft = JSON.parse(data.trim() || "{}");
      if (!draft || Array.isArray(draft) || typeof draft !== "object")
        throw new Error();
      if (session.kind === "bookmarks")
        draft.bookmarks = {
          ...draft.bookmarks,
          [session.value]: items.map((row) => row.gccode),
        };
      if (session.kind === "souvenirs") draft.souvenirs = items;
      if (session.kind === "extremes")
        draft.extremes = { country: session.value, ...rows };
      const next = JSON.stringify(draft);
      if (next.length > 750000) {
        setError("Combined data exceeds 750,000 characters.");
        return;
      }
      onChange(next);
      setSession(null);
      setError("");
    } catch {
      setError("Fix the existing checker data JSON before attaching.");
    }
  }

  return (
    <div>
      <p>
        <a href="/mysteries/tampermonkey.user.js">
          Install or update browser helper
        </a>{" "}
        · Collection lasts 15 minutes. Keep the source tab open and sign in if
        prompted. The helper loads bookmark and souvenir pages automatically.
        Review the total before attaching.
      </p>
      {!session ? (
        <div className="challenge-actions">
          <button
            className="ghost-button"
            type="button"
            disabled={disabled}
            onClick={() => start("souvenirs")}
          >
            Collect souvenirs
          </button>
          <label>
            Bookmark list code
            <input
              value={code}
              placeholder={list || "BM…"}
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
          <button
            className="ghost-button"
            type="button"
            disabled={disabled || !/^BM[A-Z0-9]{1,38}$/.test(list)}
            onClick={() => start("bookmarks", list)}
          >
            Collect list
          </button>
          <label>
            Country on Project-GC
            <input
              value={country}
              maxLength={120}
              onChange={(event) => setCountry(event.target.value)}
            />
          </label>
          <button
            className="ghost-button"
            type="button"
            disabled={disabled || !country.trim()}
            onClick={() => start("extremes", country.trim())}
          >
            Collect highest and lowest
          </button>
        </div>
      ) : (
        <>
          <p role="status">
            {items.length} captured ·{" "}
            {session.kind === "extremes"
              ? "Select " +
                session.value +
                " without extra filters. Only first-place extremes are supported."
              : progress.message}
          </p>
          <div style={{ maxHeight: 180, overflow: "auto" }}>
            {items.map((row, i) => (
              <div key={i}>
                {row.title || row.gccode}{" "}
                {row.date_discovered ??
                  (row.elevation != null ? row.elevation + " m" : "")}
              </div>
            ))}
          </div>
          <div className="challenge-actions">
            <button
              type="button"
              className="ghost-button"
              disabled={disabled || !items.length || !progress.ready}
              onClick={attach}
            >
              Confirm and attach
            </button>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                setSession(null);
                setError("");
              }}
            >
              Cancel
            </button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
