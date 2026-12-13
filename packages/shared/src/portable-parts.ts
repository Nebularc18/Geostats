// Keep referenced cache rows in the main archive. Standalone listings can
// then be restored independently without splitting relationships.
export function portableParts(archive: { format: string; version: number; data: Record<string, any> }, limit: number) {
  const size = (text: string) => new TextEncoder().encode(text).length;
  const { data } = archive;
  const references = new Set<string>();
  for (const key of ["finds", "hides", "correctedCoordinates", "trackableLogs"]) {
    for (const row of data[key] ?? []) if (row.gcCode) references.add(row.gcCode.toUpperCase());
  }
  const main: { gcCode: string }[] = [], library: { gcCode: string }[] = [];
  for (const cache of data.caches) {
    (references.has(cache.gcCode.toUpperCase()) ? main : library).push(cache);
  }
  const core = JSON.stringify({ ...archive, data: { ...data, caches: main } });
  if (size(core) >= limit) throw new Error("The backup exceeds the upload limit even without standalone listings.");
  const parts = [core];
  const prefix = JSON.stringify({
    format: archive.format, version: archive.version, libraryPart: true,
    data: { profile: null, finds: [], hides: [], correctedCoordinates: [], ownerFinderCountryStats: [],
      statSnapshots: [], mysteryWorkspaces: [], challengeCheckers: [], travelPlans: [], caches: [] }
  }).slice(0, -3);
  const suffix = "]}}";
  const overhead = size(prefix + suffix);
  let rows: string[] = [], bytes = overhead;
  function flush() {
    if (rows.length) parts.push(prefix + rows.join(",") + suffix);
    rows = [];
    bytes = overhead;
  }
  for (const cache of library) {
    const json = JSON.stringify(cache);
    const length = size(json);
    if (length + overhead >= limit) throw new Error("A single library listing exceeds the upload limit.");
    if (bytes + length + 1 >= limit || rows.length >= 1000) flush();
    rows.push(json);
    bytes += length + 1;
  }
  flush();
  return parts;
}
