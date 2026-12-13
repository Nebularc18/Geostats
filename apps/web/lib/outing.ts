type Place = { latitude: number; longitude: number };
type Stop = Place & {
  id: string;
  found: boolean;
  source: string;
  cacheType: string | null;
  distanceKm: number;
  fillsGaps?: string[];
};
type Trip = { origin: Place; destination?: Place; route?: { distanceMeters: number; durationSeconds: number } };
export type Budget = { km: number; minutes: number; walk: number; search: number; type: string };
export function distance(a: Place, b: Place) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.latitude - b.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((a.longitude - b.longitude) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function estimate(trip: Trip, stops: Stop[], budget: Budget) {
  let km = 0,
    previous = trip.origin;
  for (const s of stops) {
    km += trip.route ? s.distanceKm * 2 : distance(previous, s);
    previous = s;
  }
  if (!trip.route) km += distance(previous, trip.destination ?? trip.origin);
  km *= 1.3;
  return {
    km: km + (trip.route?.distanceMeters ?? 0) / 1000,
    minutes: Math.ceil(
      (km * 60) / 45 + (trip.route?.durationSeconds ?? 0) / 60 + stops.length * (budget.walk + budget.search),
    ),
    gaps: new Set(stops.flatMap((s) => (s.found ? [] : (s.fillsGaps ?? [])))),
  };
}
// Greedy marginal cost. Keep road corridor order and use nearest neighbours on local trips.
export function suggest<T extends Stop>(trip: Trip, choices: T[], budget: Budget, locked: T[] = []) {
  const remaining = new Set(choices.filter((s) => !locked.includes(s) && !s.found && (!budget.type || budget.type === s.cacheType)));
  const selected: T[] = [...locked];
  let current = estimate(trip, selected, budget);
  while (remaining.size) {
    let best: T | undefined,
      score = Infinity;
    for (const s of remaining) {
      const next = estimate(trip, [...selected, s], budget);
      if (next.km > budget.km || next.minutes > budget.minutes) continue;
      const cost =
        (1 + next.minutes - current.minutes + distance(selected.at(-1) ?? trip.origin, s) * 0.1) /
        (1 + 2 * (next.gaps.size - current.gaps.size));
      if (cost < score) {
        best = s;
        score = cost;
      }
    }
    if (!best) break;
    remaining.delete(best);
    selected.push(best);
    current = estimate(trip, selected, budget);
  }
  return trip.route ? choices.filter((s) => selected.includes(s)) : selected;
}
export type Vertex = [number, number];
export function inside(p: Place, polygon: Vertex[]) {
  let hit = false;
  for (let i = 0; i < polygon.length; i++) {
    const [x, y] = polygon[i]!,
      [a, b] = polygon[(i + 1) % polygon.length]!;
    if (y > p.latitude !== b > p.latitude && p.longitude < ((a - x) * (p.latitude - y)) / (b - y) + x) hit = !hit;
  }
  return hit;
}
