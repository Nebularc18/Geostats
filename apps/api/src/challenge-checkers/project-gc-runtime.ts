import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { elevation, parseCheckerData } from "./project-gc-data";
import { Worker } from "node:worker_threads";
import { join } from "node:path";
import { canonicalCacheTypeName } from "./cache-type-catalog";
import { CheckerFind, coordinateNumber, importedFavoritePoints, attributesFromRaw } from "./challenge-checker.evaluator";

export type ScriptRule = { type: "PROJECT_GC_SCRIPT"; script: string; config: string; data?: string };

export const scriptSource = /\bPGC\s*\.\s*Get(?:Finds|Souvenirs|Bookmarklist|HighestCaches|LowestCaches)\b/;

export function scriptRule(script: unknown, config: unknown, data?: unknown): ScriptRule {
  if (typeof script !== "string" || script.length > 250000 || script.includes("\0") || !scriptSource.test(script)) {
    throw new BadRequestException("Paste a complete Project-GC checker using finds, souvenirs, bookmark lists or rankings (up to 250,000 characters).");
  }
  if (typeof config !== "string" || config.length > 25000) throw new BadRequestException("Invalid tag config.");
  try {
    const value = JSON.parse(config);
    if (!value || Array.isArray(value) || typeof value !== "object") throw new Error();
    function check(item: unknown, depth: number) {
      if (depth > 16 || (typeof item === "number" && !Number.isFinite(item))) throw new Error();
      if (item && typeof item === "object") for (const child of Object.values(item)) check(child, depth + 1);
    }
    check(value, 0);
  } catch {
    throw new BadRequestException("Paste a valid tag config JSON object.");
  }
  return { type: "PROJECT_GC_SCRIPT", script, config, ...(parseCheckerData(data) ? { data: data as string } : {}) };
}

function attributeMasks(raw: unknown) {
  const masks: Record<string, number> = {
    attributes_set_1: 0, attributes_set_2: 0, attributes_set_3: 0,
    attributes_unset_1: 0, attributes_unset_2: 0, attributes_unset_3: 0,
  };
  for (const positive of [true, false]) {
    for (const { id } of attributesFromRaw(raw, positive)) {
      const index = Number(id) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= 96) continue;
      const key = `attributes_${positive ? "set" : "unset"}_${Math.floor(index / 32) + 1}`;
      masks[key] = ((masks[key] ?? 0) | (1 << (index % 32))) >>> 0;
    }
  }
  return masks;
}

const active = new Set<string>();
export async function runScript(ownerId: string, rule: ScriptRule, finds?: CheckerFind[], username?: string, gcCode?: string | null) {
  if (active.has(ownerId) || active.size >= 2) throw new ServiceUnavailableException("Checker runners busy. Try again shortly.");
  if (finds && finds.length > 20000) throw new BadRequestException("Custom scripts support up to 20,000 finds.");
  const history = finds?.map((find) => {
    const cache = find.cache;
    const number = (v: unknown) => Number.isFinite(coordinateNumber(v)) ? Number(v) : null;
    return {
      gccode: cache.gcCode, cache_name: cache.name, type: cache.cacheType && canonicalCacheTypeName(cache.cacheType),
      country: cache.country, region: cache.region, county: cache.county, size: cache.size,
      hidden: cache.hiddenDate?.toISOString().slice(0, 10), visitdate: find.foundDate.toISOString().slice(0, 10),
      difficulty: number(cache.difficulty), terrain: number(cache.terrain),
      latitude: number(cache.latitude), longitude: number(cache.longitude), favorite_points: importedFavoritePoints(find),
      elevation: elevation(cache.raw), ...attributeMasks(cache.raw)
    };
  });
  const worker = new Worker(join(__dirname, "project-gc.worker.js"), {
    env: {}, resourceLimits: { maxOldGenerationSizeMb: 80, stackSizeMb: 4 },
    workerData: { snapshot: parseCheckerData(rule.data) ?? {}, source: rule.script, validateOnly: !finds, history: history ?? [],
      params: { config: JSON.parse(rule.config), profileName: username, profileId: "self", gccode: gcCode } }
  });
  active.add(ownerId);
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const fail = (message: string) => reject(new BadRequestException(message));
      timer = setTimeout(() => fail("Checker exceeded its time limit."), 4000);
      worker.once("error", () => fail("Checker runner failed."));
      worker.once("exit", () => fail("Checker runner stopped."));
      worker.once("message", (value) => typeof value === "boolean" ? resolve(value) : fail(value));
    });
  } finally {
    clearTimeout(timer);
    try { await worker.terminate(); } finally { active.delete(ownerId); }
  }
}
