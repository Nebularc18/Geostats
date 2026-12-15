import type { TravelPlace } from "@geostats/shared";
import type { Settings } from "../components/route-explorer";
import type { TravelSession } from "./travel-storage";

export type PendingQuery = {
  id: string;
  name: string;
  expires: number;
  job?: string;
  origin: TravelPlace;
  destination: TravelPlace;
  settings: Settings;
  line: number[][];
  radiusKm: number;
  includeFound: boolean;
  preferredType: string;
  target: string;
  gapFilters: ("missing_dt" | "missing_jasmer" | "missing_county")[];
  locks: string[];
  planName: string;
  previous: string[];
  selected: string[];
};

export const pendingPrefix = (session: TravelSession) =>
  "geostats-pending-pq:" + session.keys.namespace + ":";

export function pendingQueries(session: TravelSession): PendingQuery[] {
  const prefix = pendingPrefix(session);
  const items: PendingQuery[] = [];
  if (!session.isCurrent()) return items;
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      try {
        const item = JSON.parse(localStorage.getItem(key) || "null");
        if (
          !item ||
          key !== prefix + item.id ||
          !/^[a-f0-9]{36}$/.test(item.id) ||
          !Array.isArray(item.line)
        )
          continue;
        if (item.expires <= Date.now()) localStorage.removeItem(key);
        else items.push(item);
      } catch {
        /* Skip unreadable entries. */
      }
    }
  } catch {
    /* Browser storage is disabled. */
  }
  return items.sort((a, b) => b.expires - a.expires);
}

export function updatePending(
  session: TravelSession,
  item: PendingQuery,
  action: "track" | "job" | "remove",
) {
  if (!session.isCurrent())
    throw new Error("Sign in to the original Travel account.");
  const key = pendingPrefix(session) + item.id;
  if (action === "remove") localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(item));
  window.dispatchEvent(new Event("geostats-pending-changed"));
  if (action === "job") return;
  const root = document.documentElement;
  root.setAttribute(
    "data-geostats-pq",
    JSON.stringify({
      id: item.id,
      name: action === "track" ? item.name : undefined,
      expires: item.expires,
    }),
  );
  document.dispatchEvent(new Event("geostats-pq-track"));
  root.removeAttribute("data-geostats-pq");
  const ready = root.getAttribute("data-geostats-pq-ready") === item.id;
  root.removeAttribute("data-geostats-pq-ready");
  return ready;
}

function hasGpxRoot(xml: string) {
  let prefix = xml.trimStart();
  while (prefix.startsWith("<!--") || prefix.startsWith("<?")) {
    const terminator = prefix.startsWith("<!--") ? "-->" : "?>";
    const end = prefix.indexOf(terminator);
    if (end < 0) return false;
    prefix = prefix.slice(end + terminator.length).trimStart();
  }
  return /^<gpx[\s>]/i.test(prefix);
}

export async function queryFile(blob: Blob) {
  if (!(blob instanceof Blob) || !blob.size || blob.size > 25000000)
    throw new Error("Choose a GPX or ZIP up to 25 MB.");
  const header = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  const zip =
    header[0] === 80 && header[1] === 75 && header[2] === 3 && header[3] === 4;
  if (!zip && !hasGpxRoot(new TextDecoder().decode(header)))
    throw new Error(
      "The download was not a GPX or ZIP. Check your Geocaching sign-in and try again.",
    );
  return new File([blob], zip ? "route-query.zip" : "route-query.gpx", {
    type: zip ? "application/zip" : "application/gpx+xml",
  });
}
