function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}
function list(value: unknown) {
  return (Array.isArray(value) ? value : [value]).map(record);
}
function yes(value: unknown) {
  return /^(true|1|yes)$/i.test(String(value));
}

export function libraryData(raw: unknown) {
  const root = record(raw),
    ext = record(root.extensions);
  const cache = record(
    root["groundspeak:cache"] ??
      root.cache ??
      ext["groundspeak:cache"] ??
      ext.cache,
  );
  const gsak = record(
    root["gsak:wptExtension"] ??
      ext["gsak:wptExtension"] ??
      record(root.gsak).wptExtension ??
      record(ext.gsak).wptExtension,
  );
  const userFound = gsak["gsak:UserFound"] ?? gsak.UserFound;
  const status = String(gsak["gsak:Status"] ?? "")
    .trim()
    .toLowerCase();
  const available = cache.available ?? cache["@_available"];
  const state = /^(x|archived)$/.test(status)
    ? "Archived"
    : /^(t|d|disabled|temporarily unavailable)$/.test(status)
      ? "Disabled"
      : /^(a|y|available|active)$/.test(status)
        ? "Active"
        : yes(cache.archived ?? cache["@_archived"])
          ? "Archived"
          : /^(false|0|no)$/i.test(String(available))
            ? "Disabled"
            : yes(available)
              ? "Active"
              : "Unknown";
  const logs = record(cache["groundspeak:logs"] ?? cache.logs);
  const attributes = record(
    cache["groundspeak:attributes"] ?? cache.attributes,
  );
  const favorites = Number(
    cache["groundspeak:favorite_points"] ?? cache.favorite_points,
  );
  return {
    state,
    ownedInGsak: yes(gsak["gsak:IsOwner"]),
    foundInGsak: /^\d{4}-\d\d-\d\d/.test(String(userFound)) || yes(userFound),
    favorites: Number.isFinite(favorites) ? favorites : null,
    attributes: list(
      attributes["groundspeak:attribute"] ?? attributes.attribute,
    ).flatMap((a) => {
      const label = a.text || a["#text"] || (a.id ? "Attribute " + a.id : "");
      return label ? [(String(a.inc) === "0" ? "No " : "") + label] : [];
    }),
    logs: list(logs["groundspeak:log"] ?? logs.log)
      .flatMap((l) => {
        const date = String(l["groundspeak:date"] ?? l.date).slice(0, 10),
          type = l["groundspeak:type"] ?? l.type;
        return typeof type === "string" && /^\d{4}-\d\d-\d\d$/.test(date)
          ? [date + " · " + type]
          : [];
      })
      .sort()
      .reverse()
      .slice(0, 3),
  };
}
