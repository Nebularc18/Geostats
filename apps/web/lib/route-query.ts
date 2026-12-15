export type QueryDraft = {
  name: string;
  kml: string;
  radiusKm: number;
  includeFound: boolean;
  cacheType: string;
};

// Split at road vertices, keeping each boundary in both files. Use routed
// distance for the leg budget and cumulative arc length to place the cuts.
export function routeLegs(line: number[][], meters: number) {
  if (
    line.length < 2 ||
    !Number.isFinite(meters) ||
    meters <= 0 ||
    line.some(
      ([x, y]) =>
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        Math.abs(x!) > 180 ||
        Math.abs(y!) > 90,
    )
  )
    return [];
  const rad = Math.PI / 180;
  const lengths = [0];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!,
      b = line[i]!;
    const h =
      Math.sin(((b[1]! - a[1]!) * rad) / 2) ** 2 +
      Math.cos(a[1]! * rad) *
        Math.cos(b[1]! * rad) *
        Math.sin(((b[0]! - a[0]!) * rad) / 2) ** 2;
    lengths.push(
      lengths[i - 1]! + 12742000 * Math.asin(Math.sqrt(Math.min(1, h))),
    );
  }
  const total = lengths.at(-1)!;
  if (!total) return [];
  const limit = (800000 * total) / Math.max(total, meters);
  const legs: number[][][] = [];
  let start = 0;
  for (let i = 1; i < line.length; i++) {
    if (lengths[i]! - lengths[start]! <= limit) continue;
    if (i === start + 1 || lengths[i]! - lengths[i - 1]! > limit) return [];
    legs.push(line.slice(start, i));
    start = i - 1;
  }
  legs.push(line.slice(start));
  return legs;
}

export function routeKml(name: string, line: number[][]) {
  const title = name
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const coordinates = line.map(([lng, lat]) => [lng, lat].join(",")).join(" ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${title}</name>
<Placemark><name>${title}</name><LineString><tessellate>1</tessellate>
<coordinates>${coordinates}</coordinates></LineString></Placemark></Document></kml>`;
}
