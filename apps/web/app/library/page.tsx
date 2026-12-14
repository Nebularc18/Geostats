"use client";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { notifyLibraryUpdate } from "../../lib/library-updates";
import Link from "next/link";
import { AppShell } from "../../components/app-shell";
import { GsakImportPanel } from "../../components/gsak-import-panel";
import {
  ApiError,
  apiFetch,
  subscribeAccount,
  currentAccount,
} from "../../lib/api";

type Capture = {
  gcCode: string;
  name: string;
  latitude?: number | null;
  longitude?: number | null;
};
type Listing = Capture & {
  country: string | null;
  county: string | null;
  cacheType: string | null;
  state: string;
  found: boolean;
  owned: boolean;
  corrected: boolean;
  updatedAt: string;
  favorites: number | null;
  attributes: string[];
  logs: string[];
  difficulty: string | null;
  terrain: string | null;
};
function hasPoint(row: Capture) {
  return (
    typeof row.latitude === "number" &&
    Math.abs(row.latitude) <= 90 &&
    typeof row.longitude === "number" &&
    Math.abs(row.longitude) <= 180
  );
}
function listing(row: Capture) {
  return (
    <a
      target="_blank"
      rel="noreferrer"
      href={
        "https://www.geocaching.com/geocache/" + encodeURIComponent(row.gcCode)
      }
    >
      {row.gcCode}{row.name !== row.gcCode && " · " + row.name}
    </a>
  );
}
function Library({ account }: { account: string }) {
  const [rows, setRows] = useState<Listing[]>([]),
    [revision, reload] = useState(0),
    [loading, busy] = useState(true);
  const [message, tell] = useState(""),
    [capture, review] = useState<Capture[]>([]),
    [saving, save] = useState(false);
  const [q, query] = useState(""),
    [country, region] = useState(""),
    [filter, choose] = useState("All caches"),
    [limit, show] = useState(50);
  useEffect(() => {
    function read() {
      if (!location.hash.startsWith("#capture=")) return;
      const hash = location.hash.slice(9);
      history.replaceState(null, "", location.pathname + location.search);
      try {
        const input = JSON.parse(decodeURIComponent(hash));
        if (!Array.isArray(input) || input.length > 100) throw Error();
        review(
          input.map(({ gcCode, name, latitude, longitude }) => {
            if (
              typeof gcCode !== "string" ||
              !/^GC[A-Z0-9]{1,15}$/.test(gcCode) ||
              typeof name !== "string"
            )
              throw Error();
            return { gcCode, name: name.slice(0, 200), latitude, longitude };
          }),
        );
      } catch {
        tell("Could not read the capture. Try again from the listing.");
      }
    }
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    busy(true);
    void (async () => {
      const all: Listing[] = [];
      let after: string | null = null;
      do {
        const page: { caches: Listing[]; after: string | null } =
          await apiFetch<{ caches: Listing[]; after: string | null }>(
            "/library?after=" + encodeURIComponent(after ?? ""),
            {
              signal: controller.signal,
              headers: { "X-Geostats-Account-Id": account },
              cache: "no-store",
            },
          ).catch(async (error) => {
            if (!(error instanceof ApiError) || error.status !== 429)
              throw error;
            tell("Large library. Resuming automatically in one minute…");
            await new Promise((resolve) => setTimeout(resolve, 61000));
            controller.signal.throwIfAborted();
            tell("");
            return apiFetch<{ caches: Listing[]; after: string | null }>(
              "/library?after=" + encodeURIComponent(after ?? ""),
              {
                signal: controller.signal,
                headers: { "X-Geostats-Account-Id": account },
                cache: "no-store",
              },
            );
          });
        all.push(...page.caches);
        after = page.after;
        if (controller.signal.aborted) return;
        if (!after || all.length === 500 || all.length % 10000 === 0)
          setRows([...all]);
      } while (after);
    })()
      .catch((e) => {
        if (!controller.signal.aborted) tell(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) busy(false);
      });
    return () => controller.abort();
  }, [revision, account]);
  const countries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of rows) {
      const key = c.country || "Unknown";
      counts.set(key, 1 + (counts.get(key) ?? 0));
    }
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const matches = useMemo(
    () =>
      rows
        .filter((c) => {
          if (country && (c.country || "Unknown") !== country) return false;
          if (
            q &&
            ![c.gcCode, c.name, c.county, c.cacheType, ...c.attributes]
              .join(" ")
              .toLowerCase()
              .includes(q.trim().toLowerCase())
          )
            return false;
          switch (filter) {
            case "All caches":
              return true;
            case "Unfound":
              return !c.found && !c.owned;
            case "Found":
              return c.found;
            case "Corrected":
              return c.corrected;
            case "Older than 30 days":
              return Date.parse(c.updatedAt) < Date.now() - 30 * 86400000;
            case "Favorites":
              return !!c.favorites;
            default:
              return c.state === filter;
          }
        })
        .sort((a, b) =>
          filter === "Favorites"
            ? (b.favorites ?? 0) - (a.favorites ?? 0)
            : b.updatedAt.localeCompare(a.updatedAt),
        ),
    [rows, country, q, filter],
  );
  const ready = capture.filter(hasPoint);
  async function add() {
    save(true);
    try {
      const result = await apiFetch<{ added: number; existing: number }>(
        "/library/capture",
        {
          method: "POST",
          headers: { "X-Geostats-Account-Id": account },
          body: JSON.stringify({ caches: ready }),
        },
      );
      if (result.added > 0) notifyLibraryUpdate(account);
      tell(result.added + " added · " + result.existing + " already saved");
      review(capture.filter((r) => !hasPoint(r)));
      reload((n) => n + 1);
    } catch (e) {
      tell(e instanceof Error ? e.message : "Import failed");
    } finally {
      save(false);
    }
  }
  return (
    <div className="outing">
      <section className="panel outing">
        <p className="eyebrow">Field tools</p>
        <h1>Cache library</h1>
        <p>
          Keep unfound caches for future trips. Imports share one entry per GC
          code. Dates show when your record changed.
        </p>
        <div className="outing-row">
          <Link
            className="primary-button"
            href="/upload?purpose=travel#travel-cache-import"
          >
            Import GPX or Pocket Queries
          </Link>
          <Link className="secondary-button" href="/travel">
            Plan a trip
          </Link>
          <button
            className="text-button"
            disabled={loading}
            onClick={() => reload((n) => n + 1)}
          >
            Refresh
          </button>
        </div>
        {message && <p role="status">{message}</p>}
        {capture.length > 0 && (
          <div className="outing">
            <h2>Review browser capture</h2>
            <p>
              Only caches with visible coordinates can be added. Existing
              entries stay unchanged.
            </p>
            {capture.map((r, i) => (
              <div className="outing-row" key={i}>
                {listing(r)}{" "}
                {hasPoint(r)
                  ? r.latitude + ", " + r.longitude
                  : "Open the listing and capture its coordinates or import GPX."}
                <button
                  className="text-button"
                  disabled={saving}
                  onClick={() => review(capture.filter((c) => c !== r))}
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              className="primary-button"
              disabled={saving || !ready.length}
              onClick={add}
            >
              Add {ready.length} to library
            </button>
          </div>
        )}
        <details>
          <summary>Browser helper and GSAK imports</summary>
          <p>
            <a href="/mysteries/tampermonkey.user.js">
              Install or update the Tampermonkey helper
            </a>
            . On Geocaching, choose Review visible caches on the map or search
            page, or Add to cache library with the coordinates in view on a
            listing. Review up to 100 at a time here.
          </p>
          <GsakImportPanel onImportActivity={() => reload((n) => n + 1)} />
        </details>
      </section>
      <section className="panel outing">
        <h2>
          {matches.length.toLocaleString()} of {rows.length.toLocaleString()}{" "}
          caches {loading ? "· Loading…" : ""}
        </h2>
        <div className="outing-row" onChange={() => show(50)}>
          <label>
            Search
            <input
              placeholder="Code, name, type, attribute"
              value={q}
              onChange={(e) => query(e.target.value)}
            />
          </label>
          <label>
            Country
            <select value={country} onChange={(e) => region(e.target.value)}>
              <option value="">All countries</option>
              {countries.map(([name, total]) => (
                <option key={name} value={name}>
                  {name} ({total})
                </option>
              ))}
            </select>
          </label>
          <label>
            Show
            <select value={filter} onChange={(e) => choose(e.target.value)}>
              {[
                "All caches",
                "Unfound",
                "Found",
                "Active",
                "Archived",
                "Disabled",
                "Unknown",
                "Corrected",
                "Older than 30 days",
                "Favorites",
              ].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        </div>
        {!loading && !matches.length && (
          <p>
            {rows.length
              ? "No matching caches. Try clearing filters."
              : "Import a cache list to get started."}
          </p>
        )}
        {matches.slice(0, limit).map((c) => (
          <details key={c.gcCode}>
            <summary>
              <strong>{c.name}</strong>{c.name !== c.gcCode && " · " + c.gcCode} ·{" "}
              {c.owned ? "Owned" : c.found ? "Found" : "Unfound"} · {c.state} ·{" "}
              {c.updatedAt.slice(0, 10)}
            </summary>
            <p>
              {listing(c)} · {c.cacheType ?? "Type unknown"} · D{" "}
              {c.difficulty ?? "–"} / T {c.terrain ?? "–"} · ♥{" "}
              {c.favorites ?? "–"}
            </p>
            <p>
              {[c.county, c.country].filter(Boolean).join(", ")}{" "}
              {c.corrected ? "Corrected" : ""}{" "}
              {!hasPoint(c)
                ? "Coordinates unavailable"
                : c.latitude + ", " + c.longitude}
            </p>
            <p>{c.attributes.join(" · ") || "No attributes imported"}</p>
            {c.logs.map((l, i) => (
              <p key={i}>{l}</p>
            ))}
          </details>
        ))}
        {matches.length > limit && (
          <button
            className="secondary-button"
            onClick={() => show((n) => n + 50)}
          >
            Show more
          </button>
        )}
      </section>
    </div>
  );
}
export default function Page() {
  const account = useSyncExternalStore(
    subscribeAccount,
    currentAccount,
    () => null,
  );
  return (
    <AppShell>
      {account ? (
        <Library account={account} key={account} />
      ) : (
        <p>Loading your account…</p>
      )}
    </AppShell>
  );
}
