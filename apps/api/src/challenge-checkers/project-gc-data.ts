import { BadRequestException } from "@nestjs/common";
import { MAX_ELEVATION_METERS, MIN_ELEVATION_METERS } from "../common/elevation";

function requireData(ok: unknown, message: string): asserts ok {
  if (!ok) throw new BadRequestException(message);
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function code(value: unknown): value is string {
  return typeof value === "string" && /^GC[A-Z0-9]{1,38}$/.test(value);
}

export function elevation(raw: unknown) {
  const ele = record(raw) ? raw.ele : undefined;
  const value = record(ele) ? ele.text : ele;
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return undefined;
  const meters = Number(value);
  return meters >= MIN_ELEVATION_METERS && meters <= MAX_ELEVATION_METERS ? meters : undefined;
}

// Data stays in the owner's checker. Never use their find history as the
// comparison population for a regional or global ranking.
export function parseCheckerData(text: unknown) {
  if (text === undefined || text === "") return undefined;
  requireData(typeof text === "string" && text.length <= 750000, "Checker data must be JSON up to 750,000 characters.");
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new BadRequestException("Invalid checker data JSON."); }
  requireData(record(data) && Object.keys(data).every(key => ["souvenirs", "bookmarks", "ranking", "extremes"].includes(key)), "Use souvenirs, bookmarks, extremes or ranking in checker data.");
  if (data.souvenirs !== undefined) {
    requireData(Array.isArray(data.souvenirs), "Expected a souvenirs array.");
    const seen = new Set<string>();
    for (const row of data.souvenirs) {
      requireData(record(row) && typeof row.title === "string" && row.title.trim() &&
        typeof row.date_discovered === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.date_discovered) &&
        Number.isFinite(Date.parse(row.date_discovered)) && new Date(row.date_discovered).toISOString().startsWith(row.date_discovered) &&
        Object.entries(row).every(([key,v]) => ["title","date_discovered","souvenir_guid","pgc_group","image_path","thumb_path"].includes(key) && typeof v === "string"),
        "Souvenirs need a title and valid YYYY-MM-DD date_discovered.");
      const key = String(row.souvenir_guid || row.title).toLowerCase();
      requireData(!seen.has(key), "Duplicate souvenir. Include unique souvenir_guid values for repeated titles.");
      seen.add(key);
    }
  }
  if (data.bookmarks !== undefined) {
    requireData(record(data.bookmarks), "Expected bookmarks keyed by list code.");
    for (const [id, codes] of Object.entries(data.bookmarks)) {
      requireData(/^BM[A-Z0-9]{1,38}$/.test(id) && Array.isArray(codes) && codes.every(code) && new Set(codes).size === codes.length,
        "Each BM list needs unique uppercase GC codes.");
    }
  }
  if (data.extremes !== undefined) {
    const extremes = data.extremes;
    requireData(record(extremes) && typeof extremes.country === "string" && extremes.country.trim() &&
      Object.keys(extremes).every(k => ["country","highest","lowest"].includes(k)) &&
      (extremes.highest || extremes.lowest), "Expected country and highest or lowest cache.");
    for (const row of [extremes.highest, extremes.lowest]) {
      if (row === undefined) continue;
      requireData(record(row) && code(row.gccode) && row.country === extremes.country &&
        Object.keys(row).every(k => ["country","gccode","elevation"].includes(k)) &&
        typeof row.elevation === "number" && elevation({ ele: row.elevation }) !== undefined,
        "An extreme must include country, gccode and elevation in meters.");
    }
  }
  if (data.ranking !== undefined) {
    const rank = data.ranking;
    requireData(record(rank) && rank.complete === true && typeof rank.country === "string" && rank.country.trim() &&
      Object.keys(rank).every(k => ["complete","country","caches"].includes(k)) && Array.isArray(rank.caches) && rank.caches.length,
      "Provide a complete ranking country, caches and complete=true. Use * for a worldwide catalog.");
    const seen = new Set<string>();
    for (const row of rank.caches) {
      requireData(record(row) && code(row.gccode) && !seen.has(row.gccode) && typeof row.elevation === "number" &&
        elevation({ ele: row.elevation }) !== undefined && typeof row.country === "string" && row.country.trim() &&
        (rank.country === "*" || row.country === rank.country) && typeof row.archived === "boolean" && typeof row.disabled === "boolean" &&
        Object.values(row).every(v => typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))),
        "Ranking rows need unique gccode, country, elevation in meters, archived and disabled flags.");
      seen.add(row.gccode);
    }
  }
  return data;
}
