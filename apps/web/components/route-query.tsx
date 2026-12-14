"use client";
import { useMemo, useState } from "react";
import type { TravelSearchResult } from "../app/travel/page";
import { routeKml, routeLegs, type QueryDraft } from "../lib/route-query";

const routesUrl = "https://www.geocaching.com/my/userroutes.aspx";

export type TrackQuery = (id: string, name: string) => boolean;
export function RouteQuery({
  result,
  track,
}: {
  result: TravelSearchResult;
  track: TrackQuery;
}) {
  const legs = useMemo(
    () => routeLegs(result.line ?? [], result.route?.distanceMeters ?? 0),
    [result],
  );
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const line = legs[index] ?? legs[0];
  if (!result.destination || !result.radiusKm) return null;
  if (!line)
    return (
      <p>
        There are too few route points to prepare a Pocket Query. Add a via
        point or use a shorter route.
      </p>
    );
  const short = (label: string) => label.split(",")[0]!.trim().slice(0, 25);
  const name =
    short(result.origin.label) +
    " to " +
    short(result.destination.label) +
    (legs.length > 1 ? " (" + (index + 1) + "/" + legs.length + ")" : "");
  const draft: QueryDraft = {
    name,
    kml: routeKml(name, line),
    radiusKm: result.radiusKm,
    includeFound: !!result.queryFilters?.includeFound,
    cacheType: result.queryFilters?.preferredType ?? "",
  };

  function prepare() {
    const root = document.documentElement;
    const token = Array.from(
      crypto.getRandomValues(new Uint8Array(18)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const id = Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const queryName = "GS-" + id.slice(0, 8) + " " + name.slice(0, 38);
    root.setAttribute(
      "data-geostats-route",
      JSON.stringify({ token, draft: { ...draft, name: queryName } }),
    );
    document.dispatchEvent(new Event("geostats-route"));
    root.removeAttribute("data-geostats-route");
    const ready = root.getAttribute("data-geostats-route-ready") === token;
    root.removeAttribute("data-geostats-route-ready");
    if (!ready) {
      setError(
        "Install or update the browser helper and reload Travel, or download the KML and upload it on the routes page.",
      );
      return;
    }
    try {
      setError(
        track(id, queryName)
          ? ""
          : "Update the helper to 2.17.0 for one-click import. You can still choose the downloaded file in Pending Pocket Queries.",
      );
    } catch {
      setError(
        "Browser storage unavailable. Download the result manually and import it as a cache list.",
      );
    }
    window.open(
      routesUrl + "#geostats-route=" + token,
      "_blank",
      "noopener,noreferrer",
    );
  }

  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([draft.kml], { type: "application/vnd.google-earth.kml+xml" }),
    );
    link.download = name.replace(/[/\\]/g, "-") + ".kml";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  return (
    <section className="route-discovery">
      <h2>Get caches along this drive</h2>
      <p>
        Premium members can use the{" "}
        <a
          href="/mysteries/tampermonkey.user.js"
          target="_blank"
          rel="noreferrer"
        >
          browser helper
        </a>{" "}
        to prepare a route upload and Pocket Query on Geocaching.com.
      </p>
      <div className="outing-row">
        {legs.length > 1 && (
          <label>
            Route leg (800 km limit)
            <select
              value={index}
              onChange={(event) => setIndex(Number(event.target.value))}
            >
              {legs.map((_, i) => (
                <option key={i} value={i}>
                  Leg {i + 1} of {legs.length}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" className="primary-button" onClick={prepare}>
          Create Pocket Query
        </button>
        <button type="button" className="secondary-button" onClick={download}>
          Download route KML
        </button>
        <a target="_blank" rel="noreferrer" href={routesUrl}>
          Routes page ↗
        </a>
      </div>
      {error && <p role="status">{error}</p>}
      <p>
        Choose <strong>Upload a Route</strong>, preview and save it privately,
        then choose <strong>Create Pocket Query of Route</strong>. In the same
        tab, choose <strong>Fill query settings</strong>, keep the generated
        query name, review and submit. When the result is ready, open Pocket
        Queries Ready for Download and choose{" "}
        <strong>Import into Geostats</strong>.
      </p>
    </section>
  );
}
