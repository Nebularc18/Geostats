import type { CacheMapPoint as Point } from "../components/cache-map";
import { isValidMapPoint } from "./map-bounds.ts";
import { distance } from "./outing.ts";
export const day = (p: Point) => p.foundDate ?? p.foundAt?.slice(0, 10) ?? "";
export const calendarDays = Array.from({ length: 366 }, (_, i) =>
  new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(5, 10),
);
export function localDay(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export function issues(points: Point[], today: string) {
  const seen = new Set<string>();
  return points.flatMap((p) => {
    const flags: string[] = [];
    const key = p.gcCode + day(p);
    if (!isValidMapPoint(p)) flags.push("Missing coordinates");
    if (!p.cacheType || p.cacheType === "Unknown") flags.push("Unknown type");
    if (!p.hiddenDate) flags.push("Missing placement date");
    if (!p.county) flags.push("Missing county");
    if (p.hasLog === false) flags.push("Empty find log");
    if (seen.has(key)) flags.push("Repeat on same day");
    if (p.hiddenDate && p.hiddenDate.slice(0, 10) > day(p)) flags.push("Placed after find");
    if (day(p) > today) flags.push("Future find");
    seen.add(key);
    return flags.length ? [{ p, flags }] : [];
  });
}
export function summary(points: Point[], home?: { latitude: number; longitude: number }) {
  const dates = new Set(points.map(day));
  let streak = 0,
    longest = 0,
    previous = 0,
    km = 0,
    furthest = 0;
  const types = new Map<string, number>(),
    months = new Map<string, number>(),
    grid = new Map<string, number>();
  const add = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const d of [...dates].sort()) {
    const n = Date.parse(d);
    streak = n - previous === 86400000 ? streak + 1 : 1;
    longest = Math.max(longest, streak);
    previous = n;
  }
  points.forEach((p, i) => {
    if (p.cacheType) add(types, p.cacheType);
    add(months, day(p).slice(0, 7));
    if (p.difficulty && p.terrain) add(grid, p.difficulty + "/" + p.terrain);
    if (isValidMapPoint(p)) {
      if (home) furthest = Math.max(furthest, distance(home, p));
      if (i && isValidMapPoint(points[i - 1]!)) km += distance(points[i - 1]!, p);
    }
  });
  const top = (map: Map<string, number>, dir = 1) => [...map].sort((a, b) => dir * (b[1] - a[1]))[0]?.[0] ?? "—";
  return {
    days: dates.size,
    longest,
    km: Math.round(km),
    furthest: Math.round(furthest),
    type: top(types),
    month: top(months),
    rare: top(grid, -1),
    countries: new Set(points.map((p) => p.country).filter(Boolean)).size,
    counties: new Set(points.filter((p) => p.county).map((p) => [p.country, p.region, p.county].join("/"))).size,
  };
}
export function redeemed(points: Point[], title: string, date: string) {
  return points.find((p) => p.gcCode === title && day(p) >= date);
}
