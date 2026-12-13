import {
  compareTravelCandidates,
  prepareTravelRoute,
  rankTravelCandidates,
  roundTravelCandidate,
  type Coordinate,
  type RankedTravelCandidate,
  type TravelCandidate,
} from "./travel-recommendations";

function sectionsFor(
  geometry: ReturnType<typeof prepareTravelRoute>,
  radius: number,
) {
  const { route, segmentLengths, routeLength, offsets } = geometry;
  const count = Math.max(1, Math.ceil(routeLength / 40)),
    length = routeLength / count;
  let i = 0;
  return Array.from({ length: count }, (_, index) => {
    const mid = (index + 0.5) * length;
    while (i + 1 < offsets.length && offsets[i + 1]! < mid) i++;
    const a = route[i]!,
      b = route[i + 1]!,
      fraction = (mid - offsets[i]!) / (segmentLengths[i] || 1);
    return {
      start: Math.round(index * length),
      end: Math.round((index + 1) * length),
      latitude: a.latitude + (b.latitude - a.latitude) * fraction,
      longitude: a.longitude + (b.longitude - a.longitude) * fraction,
      radius: Math.ceil(length / 2 + radius),
      matches: 0,
      recent: 0,
    };
  });
}
export function routeScan(
  origin: Coordinate,
  radius: number,
  includeFound: boolean,
  limit: number,
  coordinates?: Coordinate[],
  locks: string[] = [],
) {
  const geometry = coordinates && prepareTravelRoute(coordinates);
  const sections = geometry ? sectionsFor(geometry, radius) : [];
  const buckets: RankedTravelCandidate[][] = Array.from(
    { length: sections.length || 1 },
    () => [],
  );
  const gaps = new Set<string>(),
    locked = new Set(locks);
  const cutoff = Date.now() - 30 * 86400000;
  let matches = 0,
    unfound = 0,
    solved = 0;
  function priority(a: RankedTravelCandidate, b: RankedTravelCandidate) {
    return (
      Number(b.found === false) - Number(a.found === false) ||
      (b.fillsGaps?.length ?? 0) - (a.fillsGaps?.length ?? 0) ||
      a.distanceKm - b.distanceKm ||
      compareTravelCandidates(a, b)
    );
  }
  const pins: RankedTravelCandidate[] = [];
  function add(page: TravelCandidate[]) {
    const changed = new Set<number>();
    for (const c of rankTravelCandidates(
      page,
      origin,
      radius,
      includeFound,
      geometry,
    )) {
      matches++;
      if (!c.found) {
        unfound++;
        if (c.source === "mystery") solved++;
      }
      c.fillsGaps?.forEach((g) => gaps.add(g.toLowerCase()));
      const index = geometry
        ? Math.min(
            sections.length - 1,
            Math.floor((c.routeProgress ?? 0) * sections.length),
          )
        : 0;
      const section = sections[index];
      if (section) {
        section.matches++;
        if (c.updatedAt && Date.parse(c.updatedAt) >= cutoff) section.recent++;
      }
      if (locked.has(c.gcCode)) pins.push(c);
      else {
        buckets[index]!.push(c);
        changed.add(index);
      }
    }
    for (const i of changed)
      buckets[i] = buckets[i]!.sort(
        geometry ? priority : compareTravelCandidates,
      ).slice(0, limit);
  }
  function finish() {
    const best = [...pins];
    // Balance the shortlist along the whole trip, even when the start is densely populated.
    const options = buckets.flatMap((bucket) =>
      bucket.map((candidate, rank) => ({ candidate, rank })),
    );
    options.sort(
      (a, b) => a.rank - b.rank || priority(a.candidate, b.candidate),
    );
    best.push(...options.slice(0, limit - best.length).map((o) => o.candidate));
    const count = (prefix: string) =>
      [...gaps].filter((g) => g.startsWith(prefix)).length;
    return {
      recommendations: best
        .sort(compareTravelCandidates)
        .map(roundTravelCandidate),
      resultsTruncated: matches > limit,
      ...(geometry && {
        coverage: {
          sections,
          matches,
          unfound,
          solved,
          dt: count("missing d/t"),
          jasmer: count("missing jasmer"),
          counties: count("new county"),
          score: unfound + 5 * gaps.size + 2 * solved,
        },
      }),
    };
  }
  return { add, finish };
}
