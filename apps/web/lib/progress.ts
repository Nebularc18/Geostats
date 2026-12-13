import type { CacheMapPoint } from "../components/cache-map";
import { day } from "./history.ts";
export const thresholds = {
  geocacher: [500, 1000, 2000, 3000, 5000, 8000, 12000, 18000],
  matrix: [25, 35, 50, 60, 70, 78, 80, 81],
  jasmer: [36, 72, 144, 216, 283, 298, 308, 313],
  calendar: [90, 150, 220, 280, 330, 350, 365, 366],
};
export type Progress = { total: number; dt: number; months: number; days: number };
export function awards(before: Progress, after: Progress) {
  const labels: string[] = [];
  function compare(name: string, tiers: number[], from: number, to: number) {
    for (const n of tiers) if (n > from && n <= to) labels.push(name + " · " + n);
  }
  compare("Geocacher", thresholds.geocacher, before.total, after.total);
  compare("Matrix", thresholds.matrix, before.dt, after.dt);
  compare("Jasmer", thresholds.jasmer, before.months, after.months);
  compare("Calendar", thresholds.calendar, before.days, after.days);
  return labels;
}
export function progress(rows: CacheMapPoint[]): Progress {
  return {
    total: rows.length,
    dt: new Set(rows.filter((p) => p.difficulty && p.terrain).map((p) => p.difficulty + "/" + p.terrain)).size,
    months: new Set(rows.filter((p) => p.hiddenDate).map((p) => p.hiddenDate!.slice(0, 7))).size,
    days: new Set(rows.map((p) => day(p).slice(5))).size,
  };
}
export function currentStreak(points: CacheMapPoint[], today: string) {
  const days = new Set(points.map(day));
  let cursor = Date.parse(today),
    count = 0;
  const key = () => new Date(cursor).toISOString().slice(0, 10);
  if (!days.has(key())) cursor -= 86400000;
  while (days.has(key())) {
    count++;
    cursor -= 86400000;
  }
  return count;
}
