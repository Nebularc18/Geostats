import type { CacheMapPoint } from "../components/cache-map";
import { day } from "./history.ts";
export const thresholds = {
  geocacher: [500, 1000, 2000, 3000, 5000, 8000, 12000, 18000],
  matrix: [25, 35, 50, 60, 70, 78, 80, 81],
  jasmer: [36, 72, 144, 216, 283, 298, 308, 313],
  calendar: [90, 150, 220, 280, 330, 350, 365, 366],
};
export type Progress = { total: number; dt: number; months: number; days: number };
export function earnedBadgeLevels(before: Progress, after: Progress) {
  const badges = [
    { name: "Geocacher", description: "Total finds", tiers: thresholds.geocacher, metric: "total" },
    { name: "Matrix", description: "Distinct difficulty and terrain combinations", tiers: thresholds.matrix, metric: "dt" },
    { name: "Jasmer", description: "Distinct months and years caches were placed", tiers: thresholds.jasmer, metric: "months" },
    { name: "Calendar", description: "Days of the year with a find", tiers: thresholds.calendar, metric: "days" },
  ] as const;
  return badges.map(({ name, description, tiers, metric }) => ({
    name, description,
    levels: tiers.filter(n => n > before[metric] && n <= after[metric]),
  })).filter(badge => badge.levels.length > 0);
}

export function awards(before: Progress, after: Progress) {
  return earnedBadgeLevels(before, after).flatMap(({ name, levels }) => levels.map(n => name + " · " + n));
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
