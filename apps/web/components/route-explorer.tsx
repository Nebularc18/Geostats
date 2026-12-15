"use client";
import { useState } from "react";
import { RouteQuery, type TrackQuery } from "./route-query";
import dynamic from "next/dynamic";
import Link from "next/link";
import { PlaceAutocomplete } from "./place-autocomplete";
import type { TravelSearchResult } from "../app/travel/page";
import { usePreference } from "../lib/preferences";
const CacheMap = dynamic(() => import("./cache-map").then((m) => m.CacheMap), {
  ssr: false,
});
type Place = { label: string; latitude: number; longitude: number };
export type Settings = { via: Place[]; avoid: Place[]; exclude: string[] };
export type Coverage = {
  matches: number;
  unfound: number;
  dt: number;
  jasmer: number;
  counties: number;
  solved: number;
  score: number;
  sections: Array<{
    start: number;
    end: number;
    latitude: number;
    longitude: number;
    radius: number;
    matches: number;
    recent: number;
  }>;
};
type Props = { settings: Settings; edit: (v: Settings) => void };
export function RouteControls({ settings, edit }: Props) {
  const [query, type] = useState(""),
    [action, choose] = useState("Via");
  const [saved, save, ready] = usePreference<Settings[]>(
    "route-preferences",
    [],
  );
  const key = action === "Avoid stops" ? "avoid" : "via";
  return (
    <details className="outing route-options">
      <summary>Via towns, overnight stops and road preferences</summary>
      <p>
        Start, finish and via coordinates go to OSRM. Add scenic places in
        driving order. Avoid stops excludes caches within 5 km of a place and
        leaves the road unchanged.
      </p>
      <div className="outing-row">
        <label>
          Action
          <select value={action} onChange={(e) => choose(e.target.value)}>
            {["Via", "Overnight", "Scenic", "Avoid stops"].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <PlaceAutocomplete
          label="Add a place"
          selected={null}
          value={query}
          kind="destination"
          placeholder="Choose a suggestion"
          onChange={type}
          onSelect={(place) => {
            if (!place || settings[key].length >= 12) return;
            const { latitude, longitude, label } = place;
            edit({
              ...settings,
              [key]: [
                ...settings[key],
                {
                  latitude,
                  longitude,
                  label: (action + " · " + label).slice(0, 300),
                },
              ],
            });
            type("");
          }}
        />
        {["motorway", "ferry"].map((t) => (
          <label key={t}>
            <span>
              <input
                type="checkbox"
                checked={settings.exclude.includes(t)}
                onChange={(e) =>
                  edit({
                    ...settings,
                    exclude: e.target.checked
                      ? [...settings.exclude, t]
                      : settings.exclude.filter((x) => x !== t),
                  })
                }
              />{" "}
              {t === "ferry" ? "Avoid ferries" : "Avoid motorways"}
            </span>
          </label>
        ))}
      </div>
      {(["via", "avoid"] as const).map((k) =>
        settings[k].map((p, i) => (
          <div className="outing-row" key={k + i}>
            {i + 1}. {p.label}
            {k === "via" && i > 0 && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  const via = [...settings.via];
                  via.splice(i, 1);
                  via.splice(i - 1, 0, p);
                  edit({ ...settings, via });
                }}
              >
                Move up
              </button>
            )}
            <button
              type="button"
              className="text-button"
              onClick={() =>
                edit({
                  ...settings,
                  [k]: settings[k].filter((_, j) => j !== i),
                })
              }
            >
              Remove
            </button>
          </div>
        )),
      )}
      <div className="outing-row">
        <button
          type="button"
          disabled={!ready}
          className="secondary-button"
          onClick={() => save([settings])}
        >
          Remember preferences on this device
        </button>
        {saved[0] && (
          <button
            type="button"
            className="text-button"
            onClick={() => edit(saved[0]!)}
          >
            Restore preferences
          </button>
        )}
        <button
          type="button"
          className="text-button"
          onClick={() => {
            edit({ via: [], avoid: [], exclude: [] });
            save([]);
          }}
        >
          Clear preferences
        </button>
      </div>
    </details>
  );
}
export function RouteExplorer({
  settings,
  edit,
  options,
  result,
  select,
  locks,
  unlock,
  track,
}: Props & {
  options: TravelSearchResult[];
  result: TravelSearchResult;
  select: (r: TravelSearchResult) => void;
  locks: string[];
  unlock: (s: string) => void;
  track: TrackQuery;
}) {
  const [done, mark, ready] = usePreference<string[]>("route-sections", []);
  const [adding, add] = useState(false);
  const coverage = result.coverage;
  if (!coverage) return null;
  const fastest = Math.min(...options.map((o) => o.route!.durationSeconds)),
    high = Math.max(...options.map((o) => o.coverage!.score));
  function move(i: number, longitude: number, latitude: number) {
    const via = settings.via.slice();
    via[i] = {
      label: "Map point · " + latitude.toFixed(4) + ", " + longitude.toFixed(4),
      longitude,
      latitude,
    };
    edit({ ...settings, via });
    add(false);
  }
  const areas = coverage.sections.map((s, i) => {
    const coords = s.latitude.toFixed(5) + ", " + s.longitude.toFixed(5);
    const id = coords + "/" + s.radius;
    return {
      ...s,
      coords,
      mapUrl: `https://www.geocaching.com/play/map?lat=${s.latitude}&lng=${s.longitude}&zoom=10`,
      id,
      name: "Trip " + (i + 1) + " · " + s.start + "–" + s.end + " km",
    };
  });
  const pending = areas.filter(area => !done.includes(area.id));
  const suggested = pending.find(area => !area.matches)
    ?? pending.find(area => !area.recent)
    ?? pending[0];
  return (
    <section className="outing route-explorer">
      <RouteQuery key={options.indexOf(result) + ":" + result.scope + ":" + result.route?.distanceMeters} result={result} track={track} />
      {areas.length > 0 && (
        <div className="route-discovery" id="route-discovery">
          <h2>Browse individual sections</h2>
          {suggested ? (
            <>
              <p>{suggested.name} · {suggested.matches} matches in your library and solved mysteries</p>
              <div className="outing-row">
                <a className="secondary-button" target="_blank" rel="noreferrer" href={suggested.mapUrl}>
                  Open section on Geocaching.com ↗
                </a>
                <button type="button" className="secondary-button" disabled={!ready}
                  onClick={() => mark([...done, suggested.id])}>
                  Mark reviewed and continue
                </button>
              </div>
              <p>While signed in, use the <a href="/mysteries/tampermonkey.user.js" target="_blank" rel="noreferrer">browser helper</a> to <strong>Review visible caches</strong>. If coordinates are missing, open the listing and choose <strong>Add to cache library</strong>. Confirm your additions and this drive updates automatically.</p>
            </>
          ) : <p>All sections reviewed. Revisit any section in Route coverage below.</p>}
        </div>
      )}
      <h2>Compare drives</h2>
      <div className="outing-grid">
        {options.map((r, i) => {
          const c = r.coverage!,
            route = r.route!,
            minutes = Math.round(route.durationSeconds / 60);
          return (
            <article key={i} className={result === r ? "chosen-drive" : ""}>
              <p className="eyebrow">
                Route {i + 1}{" "}
                {route.durationSeconds === fastest ? "· Fastest" : ""}{" "}
                {c.score && c.score === high ? "· Best score" : ""}
              </p>
              <h3>
                {Math.round(route.distanceMeters / 1000)} km ·{" "}
                {Math.floor(minutes / 60)} h {minutes % 60} min
              </h3>
              <p>
                {r.settings?.via
                  .map((p) => p.label.split(",")[0])
                  .join(" → ") || "No via points"}{" "}
                {r.settings?.exclude.map((t) => " · No " + t)}
              </p>
              <p>
                {c.unfound} unfound · {c.solved} solved mysteries
              </p>
              <p>
                {c.dt} D/T gaps · {c.jasmer} Jasmer months · {c.counties} new
                counties
              </p>
              <button
                type="button"
                className="secondary-button"
                aria-pressed={r === result}
                onClick={() => select(r)}
              >
                {r === result ? "Selected" : "Choose route"} · {c.score} points
              </button>
            </article>
          );
        })}
      </div>
      <p className="muted">
        Each unfound match scores 1, each distinct gap adds 5 and each solved
        unfound mystery adds 2. Add or change a via point and search again to
        compare up to six routes for the same search. Earlier routes keep their
        previous counts.
      </p>
      {result.line && (
        <>
          <CacheMap
            points={result.recommendations}
            overlay={result.line}
            via={settings.via}
            moveVia={move}
            pick={
              adding
                ? ([lng, lat]) => move(settings.via.length, lng, lat)
                : undefined
            }
          />
          <div className="outing-row">
            <button
              type="button"
              className="secondary-button"
              disabled={settings.via.length >= 12}
              onClick={() => add(!adding)}
            >
              {adding ? "Cancel map pick" : "Add via point on map"}
            </button>
            <span>
              {adding
                ? "Click the map."
                : "Drag an orange marker to move a via point."}
            </span>
            <button
              type="submit"
              form="travel-search"
              className="primary-button"
            >
              Recalculate
            </button>
          </div>
          {settings !== result.settings && (
            <p role="status">
              Route preferences changed. Recalculate to update the line and
              stops.
            </p>
          )}
        </>
      )}
      {locks.map((code) => (
        <div key={code}>
          {code} ·{" "}
          {result.recommendations.some((c) => c.gcCode === code)
            ? "Locked"
            : "Outside this shortlist or filtered out"}{" "}
          <button
            type="button"
            className="text-button"
            onClick={() => unlock(code)}
          >
            Unlock
          </button>
        </div>
      ))}
      <details>
        <summary>
          Route coverage · {areas.filter((s) => s.matches).length} of{" "}
          {areas.length} sections with matches ·{" "}
          {areas.filter((s) => done.includes(s.id)).length} reviewed
        </summary>
        <p>
          Counts include all {coverage.matches} matching records within{" "}
          {result.radiusKm} km of the road. Recent means updated within 30 days.
          Empty sections may still have caches. Overlapping imports share a GC
          code.
        </p>
        <p>
          Use each suggested name, centre and radius for a{" "}
          <a
            target="_blank"
            rel="noreferrer"
            href="https://www.geocaching.com/pocket/"
          >
            Pocket Query
          </a>{" "}
          if available. Split crowded areas into smaller searches. Review marks
          stay on this device.
        </p>
        <div className="outing-row">
          <Link
            className="secondary-button"
            href="/upload?purpose=travel#travel-cache-import"
            target="_blank"
          >
            Import multiple GPX or ZIP files
          </Link>
          <Link href="/library" target="_blank">
            Library and browser helper
          </Link>
        </div>
        <div className="outing-grid">
          {areas.map((a, i) => (
            <article key={i}>
              <strong>{a.name}</strong>
              <p>
                {a.matches} matches · {a.recent} recent
              </p>
              <p>
                {a.coords} · {a.radius} km radius
              </p>
              <div className="outing-row">
                <a
                  href={a.mapUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Browse area ↗
                </a>
                <label>
                  <span>
                    <input
                      type="checkbox"
                      disabled={!ready}
                      checked={done.includes(a.id)}
                      onChange={(e) =>
                        mark(
                          e.target.checked
                            ? [...done, a.id]
                            : done.filter((id) => id !== a.id),
                        )
                      }
                    />{" "}
                    Reviewed
                  </span>
                </label>
              </div>
            </article>
          ))}
        </div>
      </details>
    </section>
  );
}
