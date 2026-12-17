import { lockCheckerOwner, enforceCheckerQuota } from "./checker-quota";
import { parseCheckerData } from "./project-gc-data";
import { GEOCACHE_ATTRIBUTE_LABELS } from "./geocache-attribute-catalog";
import { BadRequestException, ConflictException, Injectable, NotFoundException, PayloadTooLargeException } from "@nestjs/common";
import { countableFindWhere, personalCacheMetadata, Prisma } from "@geostats/db";
import { randomBytes } from "node:crypto";
import timezoneAt from "tz-lookup";
import { PrismaService } from "../common/prisma.service";
import { attributesFromRaw, ChallengeRule, evaluateChallenge, ProjectGcFindFilter, proofText, sameCountry, coordinateNumber, sameLocationText } from "./challenge-checker.evaluator";
import { cacheTypeIdentity, cacheTypeOptions } from "./cache-type-catalog";
import { BoundaryGeometry, GeographicBoundariesService, pointInBoundary } from "./geographic-boundaries";
import { runScript, scriptRule, scriptSource } from "./project-gc-runtime";
import { maskLua, importProjectGcCountryScript, isProjectGcCountryScript, importProjectGcAlphabetScript, importProjectGcBirthdayScript, importProjectGcCalendarScript, importProjectGcMatrixScript, importProjectGcMonthlyScript, importProjectGcNumberScript, isProjectGcAlphabetScript, isProjectGcBirthdayScript, isProjectGcCalendarScript, isProjectGcMatrixScript, isProjectGcMonthlyScript, projectGcFilterLabel } from "./project-gc-importer";

type CheckerInput = { expectedUpdatedAt?: unknown; name?: unknown; gcCode?: unknown; description?: unknown; rules?: unknown };

const MAX_PUBLIC_FIND_HISTORY = 10_000;
const MAX_FILTER_CHOICES = 256;
const MAX_CHECKER_FILTER_CHOICES = 1_024;
const MAX_CHECKER_FILTERS = 100;
const MAX_EVALUATION_WORK = 1_000_000;

// Count the list comparisons performed for each find, including imported rules.
function ruleWork(rules: ChallengeRule[]) {
  let filters = 0;
  let choices = 0;
  let monthlyScans = 0;
  for (const rule of rules) {
    if ("filters" in rule) {
      filters += rule.filters.length;
      for (const filter of rule.filters) {
        for (const value of Object.values(filter)) if (Array.isArray(value)) choices += value.length;
      }
    }
    if ("excludedGcCodes" in rule) choices += rule.excludedGcCodes.length;
    if (rule.type === "MONTHLY_ATTRIBUTE") monthlyScans += rule.months.length;
  }
  if (filters > MAX_CHECKER_FILTERS || choices > MAX_CHECKER_FILTER_CHOICES) {
    throw new BadRequestException("Challenge filters exceed the total checker complexity limit");
  }
  return rules.length + filters + choices + monthlyScans;
}

export function resolveDisplayTimeZone(profile: { homeLatitude?: unknown; homeLongitude?: unknown; timeZone?: string | null } | null) {
  const fallback = profile?.timeZone ?? "Europe/Stockholm";
  if (profile?.homeLatitude == null || profile.homeLongitude == null) return fallback;
  const latitude = Number(profile.homeLatitude);
  const longitude = Number(profile.homeLongitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return fallback;
  try { return timezoneAt(latitude, longitude); } catch { return fallback; }
}

function cleanOptionalText(value: unknown, label: string, maximum: number) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > maximum) {
    throw new BadRequestException(`${label} must be at most ${maximum} characters`);
  }
  return value.trim();
}

export function parseRules(value: unknown, { enforceComplexityLimits = true }: { enforceComplexityLimits?: boolean } = {}): ChallengeRule[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) {
    throw new BadRequestException("rules must contain between 1 and 10 rules");
  }
  const rules: ChallengeRule[] = value.map((candidate) => {
    if (!candidate || typeof candidate !== "object") throw new BadRequestException("Each rule must be an object");
    const rule = candidate as Record<string, unknown>;
    if (rule.type === "PROJECT_GC_SCRIPT") {
      if (value.length !== 1) throw new BadRequestException("Custom scripts must be the only rule.");
      return scriptRule(rule.script, rule.config, rule.data);
    }
    const usesMinimum = rule.type !== "MONTHLY_ATTRIBUTE" && rule.type !== "BIRTHDAY" && rule.type !== "ALPHABET";
    const minimum = Number(rule.minimum);
    if (usesMinimum && (!Number.isInteger(minimum) || minimum < 1 || minimum > 1_000_000)) {
      throw new BadRequestException("Each rule minimum must be a positive integer");
    }
    if (rule.type === "TOTAL_FINDS") return { type: rule.type, minimum };
    if (rule.type === "CACHE_TYPE") {
      const cacheTypeValue = cleanOptionalText(rule.cacheTypeId, "cacheTypeId", 120) ?? cleanOptionalText(rule.cacheType, "cacheType", 80);
      if (!cacheTypeValue) throw new BadRequestException("cacheTypeId is required");
      const identity = cacheTypeIdentity(cacheTypeValue);
      const label = cleanOptionalText(rule.cacheTypeLabel, "cacheTypeLabel", 100) ?? identity.label;
      return { type: rule.type, cacheTypeId: identity.id, cacheTypeLabel: label, minimum };
    }
    if (rule.type === "LOCATION") {
      if (!(["country", "region", "county"] as unknown[]).includes(rule.field)) {
        throw new BadRequestException("Location field must be country, region, or county");
      }
      const locationValue = cleanOptionalText(rule.value, "location value", 120);
      if (!locationValue) throw new BadRequestException("Location value is required");
      const field = rule.field as "country" | "region" | "county";
      const country = cleanOptionalText(rule.country, "country", 120) ?? (field === "country" ? locationValue : null);
      const region = cleanOptionalText(rule.region, "region", 120) ?? (field === "region" ? locationValue : null);
      return { type: rule.type, field, value: locationValue, country: country ?? undefined, region: region ?? undefined, minimum };
    }
    if (rule.type === "CALENDAR_DAYS") {
      if (minimum > 366) throw new BadRequestException("Calendar-day minimum cannot exceed 366");
      return { type: rule.type, minimum };
    }
    if (rule.type === "DIFFICULTY_TERRAIN") {
      if (minimum > 81) throw new BadRequestException("Difficulty/terrain minimum cannot exceed 81");
      return { type: rule.type, minimum };
    }
    if (rule.type === "CACHE_SIZE") {
      const size = cleanOptionalText(rule.size, "size", 80);
      if (!size) throw new BadRequestException("size is required");
      return { type: rule.type, size, minimum };
    }
    if (rule.type === "FIND_STREAK") {
      if (minimum > 365) throw new BadRequestException("Find-streak minimum cannot exceed 365");
      return { type: rule.type, minimum };
    }
    if (rule.type === "PLACED_MONTHS") return { type: rule.type, minimum };
    if (rule.type === "MONTH_OF_YEAR") {
      const month = Number(rule.month);
      if (!Number.isInteger(month) || month < 1 || month > 12) throw new BadRequestException("month must be between 1 and 12");
      return { type: rule.type, month, minimum };
    }
    if (rule.type === "WEEKDAY") {
      const weekday = Number(rule.weekday);
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new BadRequestException("weekday must be between 0 and 6");
      return { type: rule.type, weekday, minimum };
    }
    if (rule.type === "DIFFICULTY_RATING" || rule.type === "TERRAIN_RATING") {
      const rating = Number(rule.rating);
      if (!Number.isFinite(rating) || rating < 1 || rating > 5 || rating * 2 !== Math.round(rating * 2)) {
        throw new BadRequestException("rating must be between 1 and 5 in half-point steps");
      }
      if (rule.type === "DIFFICULTY_RATING") return { type: "DIFFICULTY_RATING", rating, minimum };
      return { type: "TERRAIN_RATING", rating, minimum };
    }
    if (rule.type === "FAVORITE_POINTS") {
      const minimumFavoritePoints = Number(rule.minimumFavoritePoints);
      if (!Number.isInteger(minimumFavoritePoints) || minimumFavoritePoints < 1 || minimumFavoritePoints > 1_000_000) {
        throw new BadRequestException("minimumFavoritePoints must be a positive integer");
      }
      return { type: rule.type, minimumFavoritePoints, minimum };
    }
    if (rule.type === "ATTRIBUTE") {
      const attributeId = cleanOptionalText(rule.attributeId, "attributeId", 40);
      const attributeLabel = cleanOptionalText(rule.attributeLabel, "attributeLabel", 120);
      if (!attributeId || !attributeLabel) throw new BadRequestException("attributeId and attributeLabel are required");
      return { type: rule.type, attributeId, attributeLabel, minimum };
    }
    if (rule.type === "PROJECT_GC_NUMBER") {
      if (!Array.isArray(rule.filters) || rule.filters.length < 1 || rule.filters.length > 50) throw new BadRequestException("Imported Project-GC rule must contain filters");
      const filters = rule.filters.map((filter) => validateStoredProjectGcFilter(filter, enforceComplexityLimits));
      return { type: rule.type, minimum, filters, filterLabel: projectGcFilterLabel(filters) };
    }
    if (rule.type === "CALENDAR_FILL") {
      if (minimum > 366) throw new BadRequestException("Calendar-day minimum cannot exceed 366");
      const perDay = Number(rule.perDay);
      if (!Number.isInteger(perDay) || perDay < 1 || perDay > 1_000_000) {
        throw new BadRequestException("Calendar rule per-day minimum must be a positive integer");
      }
      if (typeof rule.allowLeapDaySkip !== "boolean") throw new BadRequestException("Calendar rule allowLeapDaySkip must be a boolean");
      if (!Array.isArray(rule.filters) || rule.filters.length !== 1) throw new BadRequestException("Imported calendar rule must contain exactly one filter");
      const filters = rule.filters.map((filter) => validateStoredProjectGcFilter(filter, enforceComplexityLimits));
      const filterLabel = cleanOptionalText(rule.filterLabel, "filterLabel", 200) ?? projectGcFilterLabel(filters);
      return { type: rule.type, minimum, perDay, allowLeapDaySkip: rule.allowLeapDaySkip, filters, filterLabel };
    }
    if (rule.type === "COUNTRIES") {
      const findsPerCountry = Number(rule.findsPerCountry);
      const findsTotal = Number(rule.findsTotal);
      if (![findsPerCountry, findsTotal].every((value) => Number.isInteger(value) && value >= 1 && value <= 1_000_000)) throw new BadRequestException("Country find requirements must be positive integers");
      if (!Array.isArray(rule.filters) || rule.filters.length !== 1) throw new BadRequestException("Country rule must contain exactly one filter");
      const filters = rule.filters.map((filter) => validateStoredProjectGcFilter(filter, enforceComplexityLimits));
      if (!Array.isArray(rule.excludedGcCodes) || rule.excludedGcCodes.length > MAX_FILTER_CHOICES || rule.excludedGcCodes.some((code) => typeof code !== "string" || !/^GC[A-Z0-9]{1,38}$/i.test(code))) throw new BadRequestException("Invalid excluded GC codes");
      if (rule.excludeSelf !== true) throw new BadRequestException("Country rules must exclude the challenge cache");
      if (typeof rule.bookmarkExclusionsUnavailable !== "boolean") throw new BadRequestException("Country rule must specify bookmark exclusion availability");
      const bookmarkCodes = rule.bookmarkCodes;
      if (bookmarkCodes !== undefined && (!Array.isArray(bookmarkCodes) || bookmarkCodes.length > 20000 ||
        bookmarkCodes.some(code => typeof code !== "string" || !/^GC[A-Z0-9]{1,38}$/.test(code)))) {
        throw new BadRequestException("Invalid country bookmark snapshot.");
      }
      return { type: rule.type, ...(bookmarkCodes ? { bookmarkCodes } : {}), minimum, findsPerCountry, findsTotal, filters, filterLabel: projectGcFilterLabel(filters), excludedGcCodes: rule.excludedGcCodes, excludeSelf: true, bookmarkExclusionsUnavailable: rule.bookmarkExclusionsUnavailable };
    }
    if (rule.type === "DISTINCT_TYPES") {
      if (minimum < 1 || minimum > 100) throw new BadRequestException("Distinct-types minimum must be between 1 and 100");
      if (!Array.isArray(rule.filters) || rule.filters.length !== 1) throw new BadRequestException("Imported distinct-types rule must contain exactly one filter");
      const filters = rule.filters.map((filter) => validateStoredProjectGcFilter(filter, enforceComplexityLimits));
      const filterLabel = cleanOptionalText(rule.filterLabel, "filterLabel", 200) ?? projectGcFilterLabel(filters);
      return { type: rule.type, minimum, filters, filterLabel };
    }
    if (rule.type === "MONTHLY_ATTRIBUTE") {
      if (!Array.isArray(rule.months) || rule.months.length < 1 || rule.months.length > 12) {
        throw new BadRequestException("Monthly rule must list between 1 and 12 months");
      }
      const seenMonths = new Set<number>();
      const months = rule.months.map((entry) => {
        if (!entry || typeof entry !== "object") throw new BadRequestException("Each monthly entry must be an object");
        const month = Number((entry as Record<string, unknown>).month);
        const entryMinimum = Number((entry as Record<string, unknown>).minimum);
        if (!Number.isInteger(month) || month < 1 || month > 12) throw new BadRequestException("Monthly rule months must be between 1 and 12");
        if (!Number.isInteger(entryMinimum) || entryMinimum < 1 || entryMinimum > 1_000_000) throw new BadRequestException("Monthly entry minimum must be a positive integer");
        if (seenMonths.has(month)) throw new BadRequestException("Monthly rule months must be unique");
        seenMonths.add(month);
        return { month, minimum: entryMinimum };
      });
      const overallMinimum = Number(rule.overallMinimum);
      if (!Number.isInteger(overallMinimum) || overallMinimum < 1 || overallMinimum > 12 || (enforceComplexityLimits && overallMinimum > months.length)) {
        throw new BadRequestException("Monthly overall minimum must be between 1 and the number of configured months");
      }
      const attributeId = cleanOptionalText(rule.attributeId, "attributeId", 40);
      const attributeLabel = cleanOptionalText(rule.attributeLabel, "attributeLabel", 120);
      if (!attributeId || !attributeLabel) throw new BadRequestException("attributeId and attributeLabel are required");
      if (!Array.isArray(rule.filters) || rule.filters.length !== 1) throw new BadRequestException("Imported monthly rule must contain exactly one filter");
      const filters = rule.filters.map((filter) => validateStoredProjectGcFilter(filter, enforceComplexityLimits));
      const filterLabel = cleanOptionalText(rule.filterLabel, "filterLabel", 200) ?? projectGcFilterLabel(filters);
      const excludedGcCodes = Array.isArray(rule.excludedGcCodes) ? rule.excludedGcCodes : [];
      if (enforceComplexityLimits && excludedGcCodes.length > MAX_FILTER_CHOICES) throw new BadRequestException("Too many excluded GC codes");
      for (const code of excludedGcCodes) {
        if (typeof code !== "string" || code.length > 40 || !/^GC[A-Z0-9]+$/i.test(code.trim())) throw new BadRequestException("Excluded GC codes must be valid");
      }
      if (typeof rule.excludeSelf !== "boolean") throw new BadRequestException("Monthly rule excludeSelf must be a boolean");
      return { type: rule.type, months, overallMinimum, attributeId, attributeLabel, filters, filterLabel, excludedGcCodes, excludeSelf: rule.excludeSelf };
    }
    if (rule.type === "BIRTHDAY") {
      const minimumCaches = Number(rule.minimumCaches);
      const minAge = Number(rule.minAge);
      const maxAge = Number(rule.maxAge);
      const minimumTotalAge = Number(rule.minimumTotalAge ?? 0);
      const minimumDifferentAges = Number(rule.minimumDifferentAges ?? 0);
      if (!Number.isInteger(minimumCaches) || minimumCaches < 1 || minimumCaches > 1_000_000) {
        throw new BadRequestException("Birthday rule minimumCaches must be between 1 and 1000000");
      }
      if (!Number.isInteger(minAge) || minAge < 0 || !Number.isInteger(maxAge) || maxAge < minAge || maxAge > 999) {
        throw new BadRequestException("Birthday rule age bounds are invalid");
      }
      if (!Number.isInteger(minimumTotalAge) || minimumTotalAge < 0 || minimumTotalAge > 1_000_000_000 || !Number.isInteger(minimumDifferentAges) || minimumDifferentAges < 0 || minimumDifferentAges > 366) {
        throw new BadRequestException("Birthday rule age requirements are out of range");
      }
      if (typeof rule.uniqueDates !== "boolean") throw new BadRequestException("Birthday rule uniqueDates must be a boolean");
      if (!Array.isArray(rule.filters) || rule.filters.length !== 1) throw new BadRequestException("Imported birthday rule must contain exactly one filter");
      const filters = rule.filters.map((filter) => validateStoredProjectGcFilter(filter, enforceComplexityLimits));
      const filterLabel = cleanOptionalText(rule.filterLabel, "filterLabel", 200) ?? projectGcFilterLabel(filters);
      return { type: rule.type, minimumCaches, minAge, maxAge, minimumTotalAge, minimumDifferentAges, uniqueDates: rule.uniqueDates, filters, filterLabel };
    }
    if (rule.type === "ALPHABET") {
      if (!Array.isArray(rule.letters) || rule.letters.length < 1 || rule.letters.length > 100) {
        throw new BadRequestException("Alphabet rule must list between 1 and 100 letters");
      }
      const letters = rule.letters.map((letter) => {
        if (typeof letter !== "string" || letter.length < 1 || letter.length > 4) {
          throw new BadRequestException("Alphabet rule letters must be short strings");
        }
        return letter;
      });
      if (rule.field !== "cache_name" && rule.field !== "county") {
        throw new BadRequestException("Alphabet rule field must be cache_name or county");
      }
      if (!Array.isArray(rule.filters) || rule.filters.length !== 1) throw new BadRequestException("Imported alphabet rule must contain exactly one filter");
      const filters = rule.filters.map((filter) => validateStoredProjectGcFilter(filter, enforceComplexityLimits));
      const filterLabel = cleanOptionalText(rule.filterLabel, "filterLabel", 200) ?? projectGcFilterLabel(filters);
      return { type: rule.type, letters, field: rule.field, filters, filterLabel };
    }
    throw new BadRequestException("Unsupported challenge rule type");
  });
  if (enforceComplexityLimits) ruleWork(rules);
  return rules;
}

function validateStoredProjectGcFilter(value: unknown, enforceComplexityLimits: boolean): ProjectGcFindFilter {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException("Invalid imported Project-GC filter");
  const filter = value as Record<string, unknown>;
  const allowed = new Set(["countries", "regions", "counties", "cacheTypeIds", "excludedCacheTypeIds", "sizes", "difficulties", "terrains", "minVisitDate", "maxVisitDate", "minHiddenDate", "maxHiddenDate", "minLatitude", "maxLatitude", "minLongitude", "maxLongitude"]);
  if (Object.keys(filter).some((key) => !allowed.has(key))) throw new BadRequestException("Invalid imported Project-GC filter field");
  const textArrays = ["countries", "regions", "counties", "cacheTypeIds", "excludedCacheTypeIds", "sizes"];
  const numberArrays = ["difficulties", "terrains"];
  for (const key of textArrays) if (filter[key] !== undefined && (!Array.isArray(filter[key]) || (enforceComplexityLimits && (filter[key] as unknown[]).length > MAX_FILTER_CHOICES) || !(filter[key] as unknown[]).every((item) => typeof item === "string" && item.length <= 120))) throw new BadRequestException(`Invalid ${key} filter`);
  for (const key of numberArrays) if (filter[key] !== undefined && (!Array.isArray(filter[key]) || (enforceComplexityLimits && (filter[key] as unknown[]).length > MAX_FILTER_CHOICES) || !(filter[key] as unknown[]).every((item) => typeof item === "number" && Number.isFinite(item)))) throw new BadRequestException(`Invalid ${key} filter`);
  for (const key of ["minVisitDate", "maxVisitDate", "minHiddenDate", "maxHiddenDate"]) if (filter[key] !== undefined && (typeof filter[key] !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(filter[key] as string))) throw new BadRequestException(`Invalid ${key} filter`);
  for (const key of ["minLatitude", "maxLatitude", "minLongitude", "maxLongitude"]) if (filter[key] !== undefined && (typeof filter[key] !== "number" || !Number.isFinite(filter[key]))) throw new BadRequestException(`Invalid ${key} filter`);
  return filter as ProjectGcFindFilter;
}

@Injectable()
export class ChallengeCheckersService {
  constructor(private readonly prisma: PrismaService, private readonly boundaries: GeographicBoundariesService) {}

  async list(userId: string) {
    const [checkers, user] = await Promise.all([
      this.prisma.challengeChecker.findMany({ where: { userId }, orderBy: { updatedAt: "desc" } }),
      this.prisma.user.findUnique({ where: { id: userId }, select: { username: true } })
    ]);
    // Legacy checkers remain readable/editable; saves and runs enforce current limits.
    return { checkers: checkers.map((checker) => ({ ...checker, rules: parseRules(checker.rules, { enforceComplexityLimits: false }) })), username: user?.username ?? "user" };
  }

  async locationsForUser(userId: string) {
    const profile = await this.prisma.geocachingProfile.findUnique({ where: { userId }, select: { gcUsername: true } });
    const finds = await this.prisma.find.findMany({
      where: countableFindWhere(userId, profile?.gcUsername?.trim().toLowerCase() ?? null),
      select: { cache: { select: { country: true, region: true, county: true, metadataTrusted: true, userData: { where: { userId }, take: 1, select: { raw: true } } } } }
    });
    const countries = new Map<string, Map<string, Set<string>>>();
    const usable = (value: string | null | undefined) => {
      const cleaned = value?.trim();
      return cleaned && !["none", "unknown", "n/a", "null"].includes(cleaned.toLocaleLowerCase()) ? cleaned : null;
    };
    for (const find of finds) {
      const cache = { ...find.cache, ...personalCacheMetadata(find.cache, find.cache.userData?.[0]?.raw) };
      const country = usable(cache.country);
      if (!country) continue;
      let regions = countries.get(country);
      if (!regions) { regions = new Map(); countries.set(country, regions); }
      const region = usable(cache.region);
      if (!region) continue;
      let counties = regions.get(region);
      if (!counties) { counties = new Set(); regions.set(region, counties); }
      const county = usable(cache.county);
      if (county) counties.add(county);
    }
    const compare = (left: string, right: string) => left.localeCompare(right, undefined, { sensitivity: "base" });
    return [...countries.entries()].sort(([left], [right]) => compare(left, right)).map(([name, regions]) => ({
      name,
      regions: [...regions.entries()].sort(([left], [right]) => compare(left, right)).map(([regionName, counties]) => ({
        name: regionName,
        counties: [...counties].sort(compare)
      }))
    }));
  }

  async catalogForUser(userId: string) {
    const profile = await this.prisma.geocachingProfile.findUnique({ where: { userId }, select: { gcUsername: true } });
    const finds = await this.prisma.find.findMany({
      where: countableFindWhere(userId, profile?.gcUsername?.trim().toLowerCase() ?? null),
      select: {
        cache: {
          select: {
            cacheType: true,
            size: true,
            metadataTrusted: true,
            userData: { where: { userId }, take: 1, select: { raw: true } }
          }
        }
      }
    });
    const compare = (left: string, right: string) => left.localeCompare(right, undefined, { sensitivity: "base", numeric: true });
    const sizes = [...new Set([
      "Micro", "Small", "Regular", "Large", "Other", "Virtual",
      ...finds.map((find) => ({ ...find.cache, ...personalCacheMetadata(find.cache, find.cache.userData?.[0]?.raw) }).size?.trim()).filter((value): value is string => Boolean(value))
    ])].sort(compare);
    const attributeMap = new Map(Object.entries(GEOCACHE_ATTRIBUTE_LABELS));
    for (const find of finds) {
      for (const attribute of attributesFromRaw(find.cache.userData[0]?.raw)) attributeMap.set(attribute.id, attribute.label);
    }
    const attributes = [...attributeMap].map(([id, label]) => ({ id, label })).sort((left, right) => compare(left.label, right.label));
    return { cacheTypes: cacheTypeOptions(finds.map((find) => ({ ...find.cache, ...personalCacheMetadata(find.cache, find.cache.userData?.[0]?.raw) }).cacheType)), sizes, attributes };
  }

  importProjectGc(input: Record<string, unknown>) {
    if (typeof input.script !== "string" || input.script.length > 275100) throw new BadRequestException("Paste a complete Lua checker.");
    let script = input.script.trim();
    let config = typeof input.config === "string" ? input.config.trim() : "";
    // A separate label prevents a Lua table or an example in a comment being read as a tag.
    const marker = /^TAG CONFIG:[ \t]*/im.exec(script);
    if (marker) {
      if (config) throw new BadRequestException("Provide the tag config only once.");
      const bundled = script.slice(marker.index).match(/^TAG CONFIG:\s*(\{[\s\S]*\})$/i);
      if (!bundled) throw new BadRequestException("Expected a JSON object after TAG CONFIG:");
      config = bundled[1]!;
      script = script.slice(0, marker.index).trim();
    }
    if (script.length > 250000 || config.length > 25000) throw new BadRequestException("Script or tag config too large.");
    if (!config && /\.\s*config\b/.test(maskLua(script))) {
      throw new BadRequestException("This script reads a separate tag config. Paste its JSON below or append TAG CONFIG: and the JSON on a new line. Use {} only for an empty tag.");
    }
    config ||= "{}";
    if (input.data) {
      if (isProjectGcCountryScript(script)) {
        const imported = importProjectGcCountryScript(script, config);
        const snapshot = parseCheckerData(input.data);
        const codes = (snapshot?.bookmarks as Record<string, string[]> | undefined)?.BMAFMJR;
        const rule = imported.rules[0]!;
        if (!codes || !rule.bookmarkExclusionsUnavailable) throw new BadRequestException("Generic Country accepts a BMAFMJR snapshot only when bookmark exclusions are enabled.");
        rule.bookmarkCodes = codes;
        rule.bookmarkExclusionsUnavailable = false;
        parseRules(imported.rules);
        return { rules: imported.rules, summary: imported.summary.split(" Project-GC's")[0] + " Using the supplied BMAFMJR snapshot." };
      }
      return { rules: [scriptRule(script, config, input.data)], summary: "Custom Lua checker with a private data snapshot." };
    }
    try {
      return this.translateProjectGc({ script, config });
    } catch (error) {
      if (!(error instanceof BadRequestException) || isProjectGcCountryScript(script) || !scriptSource.test(script)) throw error;
      return { rules: [scriptRule(script, config, input.data)], summary: "Custom Lua checker using imported data." };
    }
  }

  private translateProjectGc(input: Record<string, unknown>) {
    if (typeof input.script === "string" && isProjectGcCountryScript(input.script)) {
      return importProjectGcCountryScript(input.script, input.config);
    }
    if (typeof input.script === "string" && isProjectGcCalendarScript(input.script)) {
      return importProjectGcCalendarScript(input.script, input.config);
    }
    if (typeof input.script === "string" && isProjectGcMatrixScript(input.script)) {
      return importProjectGcMatrixScript(input.script, input.config);
    }
    if (typeof input.script === "string" && isProjectGcMonthlyScript(input.script)) {
      return importProjectGcMonthlyScript(input.script, input.config);
    }
    if (typeof input.script === "string" && isProjectGcBirthdayScript(input.script)) {
      return importProjectGcBirthdayScript(input.script, input.config);
    }
    if (typeof input.script === "string" && isProjectGcAlphabetScript(input.script)) {
      return importProjectGcAlphabetScript(input.script, input.config);
    }
    return importProjectGcNumberScript(input.script, input.config);
  }

  async locationCatalogForUser(userId: string, countryValue: unknown, regionValue: unknown) {
    const country = cleanOptionalText(countryValue, "country", 120);
    if (!country) throw new BadRequestException("country is required");
    const available = await this.locationsForUser(userId);
    if (!available.some((item) => item.name === country)) throw new BadRequestException("Country is not present in imported finds");
    const importedCountry = available.find((item) => item.name === country)!;
    const region = cleanOptionalText(regionValue, "region", 120);
    const compare = (left: string, right: string) => left.localeCompare(right, undefined, { sensitivity: "base" });
    const unique = (values: string[]) => [...new Map(values.map((value) => [value.toLocaleLowerCase(), value])).values()].sort(compare);
    if (region) {
      const importedCounties = importedCountry.regions.find((item) => item.name === region)?.counties ?? [];
      let canonicalCounties: string[] = [];
      try { canonicalCounties = await this.boundaries.counties(country, region); } catch { /* Imported metadata remains usable offline. */ }
      return { regions: [], counties: unique(canonicalCounties.length ? canonicalCounties : importedCounties) };
    }
    let canonicalRegions: string[] = [];
    try { canonicalRegions = await this.boundaries.regions(country); } catch { /* Imported metadata remains usable offline. */ }
    return { regions: unique(canonicalRegions.length ? canonicalRegions : importedCountry.regions.map((item) => item.name)), counties: [] };
  }

  async create(userId: string, input: CheckerInput) {
    const name = cleanOptionalText(input.name, "name", 120);
    if (!name) throw new BadRequestException("name is required");
    const gcCode = cleanOptionalText(input.gcCode, "gcCode", 20)?.toUpperCase();
    if (!gcCode) throw new BadRequestException("gcCode is required");
    if (!/^GC[A-Z0-9]+$/.test(gcCode)) throw new BadRequestException("gcCode must be a valid GC code");
    const description = cleanOptionalText(input.description, "description", 1000);
    const rules = parseRules(input.rules);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockCheckerOwner(tx, userId);
        const saved = await tx.challengeChecker.create({
          data: { userId, name, gcCode, description, rules: rules as unknown as Prisma.InputJsonValue }
        });
        await enforceCheckerQuota(tx, userId);
        return saved;
      });
    } catch (error) {
      this.rethrowDuplicateCache(error);
      throw error;
    }
  }

  async update(userId: string, id: string, input: CheckerInput) {
    const existing = await this.owned(userId, id);
    if (input.expectedUpdatedAt !== undefined && existing.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw new ConflictException("Checker changed during refresh. Reload before retrying.");
    }
    const data: Prisma.ChallengeCheckerUpdateInput = {};
    if (input.name !== undefined) {
      const name = cleanOptionalText(input.name, "name", 120);
      if (!name) throw new BadRequestException("name is required");
      data.name = name;
    }
    if (input.gcCode !== undefined) {
      const gcCode = cleanOptionalText(input.gcCode, "gcCode", 20)?.toUpperCase();
      if (!gcCode) throw new BadRequestException("gcCode is required");
      if (!/^GC[A-Z0-9]+$/.test(gcCode)) throw new BadRequestException("gcCode must be a valid GC code");
      data.gcCode = gcCode;
    }
    if (input.description !== undefined) data.description = cleanOptionalText(input.description, "description", 1000);
    if (input.rules !== undefined) data.rules = parseRules(input.rules) as unknown as Prisma.InputJsonValue;
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockCheckerOwner(tx, userId);
        const saved = await tx.challengeChecker.update({
          where: { id, userId, ...(input.expectedUpdatedAt !== undefined ? { updatedAt: existing.updatedAt } : {}) },
          data
        });
        await enforceCheckerQuota(tx, userId);
        return saved;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
        throw new ConflictException("Checker changed during refresh. Reload before retrying.");
      }
      this.rethrowDuplicateCache(error);
      throw error;
    }
  }

  async remove(userId: string, id: string) {
    await this.owned(userId, id);
    await this.prisma.challengeChecker.delete({ where: { id } });
    return { deleted: true };
  }

  async setPublished(userId: string, id: string, published: unknown) {
    if (typeof published !== "boolean") throw new BadRequestException("published must be a boolean");
    const checker = await this.owned(userId, id);
    return this.prisma.challengeChecker.update({
      where: { id },
      data: {
        publicSlug: published ? checker.publicSlug ?? randomBytes(16).toString("base64url") : checker.publicSlug,
        publishedAt: published ? new Date() : null
      }
    });
  }

  async runOwned(userId: string, id: string) {
    const checker = await this.owned(userId, id);
    return this.run(checker);
  }

  async runPublic(slug: string) {
    const checker = await this.prisma.challengeChecker.findFirst({
      where: { publicSlug: slug, publishedAt: { not: null } }
    });
    if (!checker) throw new NotFoundException("Published checker not found");
    return this.run(checker, MAX_PUBLIC_FIND_HISTORY);
  }

  async runPublicForCache(username: string, gcCodeValue: string) {
    const gcCode = gcCodeValue.trim().toUpperCase();
    const checker = await this.prisma.challengeChecker.findFirst({
      where: {
        gcCode,
        publishedAt: { not: null },
        user: { username }
      }
    });
    if (!checker) throw new NotFoundException("Published checker not found");
    return this.run(checker, MAX_PUBLIC_FIND_HISTORY);
  }

  private async owned(userId: string, id: string) {
    const checker = await this.prisma.challengeChecker.findFirst({ where: { id, userId } });
    if (!checker) throw new NotFoundException("Challenge checker not found");
    return checker;
  }

  private rethrowDuplicateCache(error: unknown): void {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ConflictException("You already have a challenge checker for this cache");
    }
  }

  private async run(checker: { id: string; userId: string; name: string; gcCode: string | null; description: string | null; rules: Prisma.JsonValue; publicSlug: string | null; publishedAt: Date | null; updatedAt: Date }, maximumFinds?: number) {
    // Revalidate stored rules before any history query: archives may contain old oversized rules.
    const rules = parseRules(checker.rules);
    const custom = rules[0]?.type === "PROJECT_GC_SCRIPT" ? rules[0] : undefined;
    const workPerFind = ruleWork(rules);
    const workMaximumFinds = Math.floor(MAX_EVALUATION_WORK / workPerFind);
    const queryMaximumFinds = Math.min(maximumFinds ?? workMaximumFinds, workMaximumFinds, custom ? 20000 : Infinity);
    const profile = await this.prisma.geocachingProfile.findUnique({ where: { userId: checker.userId } });
    const username = profile?.gcUsername ?? "Geocacher";
    const finds = await this.prisma.find.findMany({
      where: countableFindWhere(checker.userId, username.trim().toLowerCase()),
      include: { cache: { include: { userData: { where: { userId: checker.userId }, take: 1 } } } },
      orderBy: { foundAt: "asc" },
      // One extra row detects excess without materializing the rest of the history.
      take: queryMaximumFinds + 1
    });
    if (maximumFinds !== undefined && finds.length > maximumFinds) {
      throw new PayloadTooLargeException(`This public checker cannot evaluate more than ${maximumFinds.toLocaleString("en-US")} finds. Sign in and run the owned checker instead.`);
    }
    if (finds.length * workPerFind > MAX_EVALUATION_WORK) {
      throw new PayloadTooLargeException("Challenge evaluation exceeds the work limit. Reduce the number of filters or choices.");
    }
    if (custom && finds.length > queryMaximumFinds) throw new PayloadTooLargeException("Custom scripts support up to 20,000 finds.");
    const checkerFinds = finds.map((find) => ({ ...find, cache: { ...find.cache, ...personalCacheMetadata(find.cache, find.cache.userData?.[0]?.raw), raw: find.cache.userData?.[0]?.raw } }));
    // Imported country and monthly checkers exclude the challenge cache itself (and any
    // configured codes), mirroring the engine's default exclusion.
    const effectiveRules = rules.map((rule) => (rule.type === "MONTHLY_ATTRIBUTE" || rule.type === "COUNTRIES") && rule.excludeSelf && checker.gcCode
      ? { ...rule, excludedGcCodes: [...rule.excludedGcCodes, checker.gcCode.toUpperCase()] }
      : rule);
    const geometries = new Map<ChallengeRule, BoundaryGeometry>();
    await Promise.all(effectiveRules.map(async (rule) => {
      if (rule.type === "LOCATION" && rule.field !== "country" && rule.country) {
        try {
          const geometry = await this.boundaries.geometry(rule.country, rule.field, rule.value, rule.region);
          if (geometry) geometries.set(rule, geometry);
        } catch {
          // Remote boundary data is optional; evaluation can still use imported location metadata.
        }
      }
    }));
    const result = evaluateChallenge(effectiveRules, checkerFinds, {
      scriptPassed: custom ? await runScript(checker.userId, custom, checkerFinds, username, checker.gcCode) : undefined,
      locationMatch: (rule, find) => {
        const same = (left: unknown, right: string) => sameLocationText(typeof left === "string" ? left : left == null ? null : String(left), right);
        const fieldValue = find.cache[rule.field];
        // Imported Groundspeak metadata is authoritative and matches what
        // Project-GC filters on: when the find carries the rule's location
        // field, it decides. Boundary geometry only fills gaps for finds
        // missing that field — coarse (archipelago) polygons must never
        // exclude a find whose metadata already places it.
        if ((rule.field === "country" ? sameCountry(find.cache.country, rule.value) : same(fieldValue, rule.value)) &&
          (!rule.country || sameCountry(find.cache.country, rule.country)) &&
          (!rule.region || same(find.cache.region, rule.region))) {
          return true;
        }
        if (typeof fieldValue === "string" ? fieldValue.trim() : fieldValue != null) return false;
        if (rule.country && find.cache.country?.trim() && !sameCountry(find.cache.country, rule.country)) return false;
        if (rule.region && find.cache.region?.trim() && !sameLocationText(find.cache.region, rule.region)) return false;
        const geometry = geometries.get(rule);
        const latitude = coordinateNumber(find.cache.latitude);
        const longitude = coordinateNumber(find.cache.longitude);
        if (geometry && Number.isFinite(latitude) && Number.isFinite(longitude)) {
          return pointInBoundary([longitude, latitude], geometry);
        }
        return false;
      }
    });
    const latestImport = await this.prisma.import.findFirst({
      where: { userId: checker.userId, status: "COMPLETED" },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      select: { updatedAt: true }
    });
    return {
      checker: {
        id: checker.id,
        name: checker.name,
        gcCode: checker.gcCode,
        description: checker.description,
        rules: rules.map(rule => rule.type === "PROJECT_GC_SCRIPT" ? { type: rule.type } : rule.type === "COUNTRIES" ? { ...rule, bookmarkCodes: undefined } : rule),
        publicSlug: checker.publicSlug,
        publishedAt: checker.publishedAt,
        updatedAt: checker.updatedAt
      },
      username,
      timeZone: resolveDisplayTimeZone(profile),
      checkedAt: new Date().toISOString(),
      dataUpdatedAt: latestImport?.updatedAt.toISOString() ?? null,
      ...result,
      ...(maximumFinds===undefined?{found:Boolean(checker.gcCode&&finds.some(f=>f.cache.gcCode===checker.gcCode))}:{}),
      proofText: proofText(username, checker.name, result)
    };
  }
}
