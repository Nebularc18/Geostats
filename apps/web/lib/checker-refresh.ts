import type { CaptureRows, CaptureTarget } from "./checker-helper.ts";

type SourceRule = { type: string; data?: string; bookmarkCodes?: string[] };
type Souvenir = {
  title: string;
  date_discovered: string;
  souvenir_guid?: string;
  pgc_group?: string;
};
type Snapshot = {
  souvenirs?: Souvenir[];
  bookmarks?: Record<string, string[]>;
  extremes?: { country: string };
  ranking?: unknown;
};
export type Batch = { rows: CaptureRows; verified?: boolean };
export const daily = 24 * 60 * 60 * 1000;

function snapshot(rule: SourceRule): Snapshot {
  if (rule.type === "COUNTRIES" && rule.bookmarkCodes)
    return { bookmarks: { BMAFMJR: rule.bookmarkCodes } };
  return rule.type === "PROJECT_GC_SCRIPT" && rule.data
    ? JSON.parse(rule.data)
    : {};
}

export function sources(rule: SourceRule) {
  const data = snapshot(rule);
  const targets: CaptureTarget[] = [];
  if (data.souvenirs) targets.push({ kind: "souvenirs", value: "" });
  for (const value of Object.keys(data.bookmarks ?? {}))
    targets.push({ kind: "bookmarks", value });
  if (data.extremes && !data.ranking)
    targets.push({ kind: "extremes", value: data.extremes.country });
  return targets;
}

export async function refreshRules<T extends SourceRule>(
  rules: T[],
  read: (target: CaptureTarget) => Promise<Batch>,
): Promise<T[]> {
  const updated: T[] = [];
  for (const rule of rules) {
    const data = snapshot(rule);
    const targets = sources(rule);
    if (!targets.length) {
      updated.push(rule);
      continue;
    }
    for (const target of targets) {
      const { rows, verified } = await read(target);
      const entries = Object.values(rows);
      if (!entries.length && !(target.kind === "bookmarks" && verified))
        throw new Error("Empty capture");
      if (target.kind === "bookmarks") {
        const codes = entries.map((row) => String(row.gccode));
        const seen = new Set(codes);
        if (
          !verified &&
          data.bookmarks![target.value].some((code) => !seen.has(code))
        )
          throw new Error("List entries missing without a verified total");
        data.bookmarks![target.value] = codes;
      } else if (target.kind === "souvenirs") {
        const previous = new Map(
          data.souvenirs!.map((item) => [
            (item.souvenir_guid || item.title).toLowerCase(),
            item,
          ]),
        );
        // A title-only capture can inherit a saved GUID only when the date
        // and title identify exactly one record, regardless of capture order.
        const byDateAndTitle = new Map<string, string | null>();
        for (const [key, item] of previous) {
          const identity =
            item.date_discovered + ":" + item.title.toLowerCase();
          byDateAndTitle.set(
            identity,
            byDateAndTitle.has(identity) ? null : key,
          );
        }
        const merged = entries.map((row) => {
          const title = String(row.title);
          const guid = String(row.souvenir_guid || "").toLowerCase();
          const titleKey = title.toLowerCase();
          // Older captures may have only a title. Upgrade them on first GUID capture.
          let key = guid && previous.has(guid) ? guid : titleKey;
          if (!guid) {
            const match = byDateAndTitle.get(
              row.date_discovered + ":" + titleKey,
            );
            if (match === null) throw new Error("Ambiguous souvenir history");
            key = match ?? titleKey;
          }
          const old = previous.get(key);
          if (
            old &&
            (old.date_discovered !== row.date_discovered ||
              (old.souvenir_guid &&
                row.souvenir_guid &&
                old.souvenir_guid.toLowerCase() !== guid))
          )
            throw new Error("Souvenir history differs");
          previous.delete(key);
          return {
            ...old,
            ...row,
            title,
            date_discovered: String(row.date_discovered),
          };
        });
        if (previous.size || merged.length < data.souvenirs!.length)
          throw new Error("Souvenir history incomplete");
        data.souvenirs = merged;
      } else {
        if (
          !rows.highest ||
          !rows.lowest ||
          [rows.highest, rows.lowest].some(
            (row) =>
              String(row.country).toLowerCase() !== target.value.toLowerCase(),
          )
        )
          throw new Error("Missing country extremes");
        data.extremes = { ...rows, country: String(rows.highest.country) };
      }
    }
    updated.push(
      rule.type === "COUNTRIES"
        ? { ...rule, bookmarkCodes: data.bookmarks!.BMAFMJR }
        : { ...rule, data: JSON.stringify(data) },
    );
  }
  return updated;
}

export const refreshPrefix = "geostats:checker-refresh:";
export const storageKey = (id: string) => refreshPrefix + id;
export const retryKey = (id: string) => "geostats:checker-retry:" + id;

export function nextRefresh(storage: Storage) {
  let next = Infinity;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(refreshPrefix)) continue;
    const saved = Number(storage.getItem(key));
    const retry = Number(
      storage.getItem(retryKey(key.slice(refreshPrefix.length))),
    );
    if (Number.isFinite(saved) && Number.isFinite(retry))
      next = Math.min(next, Math.max(saved === 0 ? 0 : saved + daily, retry));
  }
  return next;
}
