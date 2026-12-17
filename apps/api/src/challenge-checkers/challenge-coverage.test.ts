import { quotaMock } from "./checker-quota.fixture";
import assert from "node:assert/strict";
import test from "node:test";
import type { ChallengeRule } from "./challenge-checker.evaluator";
import { ChallengeCheckersService } from "./challenge-checkers.service";

const filtered = { filters: [{ countries: ["Turkey"] }], filterLabel: "country Turkey" };
const attribute = { attributeId: "1", attributeLabel: "Dogs" };
const exclusions = { excludedGcCodes: [], excludeSelf: true };

// Adding a new rule requires a matching service-level qualification case here.
const cases: { [K in ChallengeRule["type"]]: Omit<Extract<ChallengeRule, { type: K }>, "type"> } = {
  PROJECT_GC_SCRIPT: { script: "local p=...; return {ok=#PGC.GetFinds(p.profileId)>0}", config: '{"marker":"private-tag"}', data: '{"bookmarks":{"BMABC":["GCSECRET"]}}' },
  TOTAL_FINDS: { minimum: 1 },
  CACHE_TYPE: { minimum: 1, cacheTypeId: "2", cacheTypeLabel: "Traditional Cache" },
  LOCATION: { minimum: 1, field: "country", value: "Turkey" },
  CALENDAR_DAYS: { minimum: 1 },
  DIFFICULTY_TERRAIN: { minimum: 1 },
  CACHE_SIZE: { minimum: 1, size: "Small" },
  FIND_STREAK: { minimum: 1 },
  PLACED_MONTHS: { minimum: 1 },
  MONTH_OF_YEAR: { minimum: 1, month: 1 },
  WEEKDAY: { minimum: 1, weekday: 3 },
  DIFFICULTY_RATING: { minimum: 1, rating: 1.5 },
  TERRAIN_RATING: { minimum: 1, rating: 2 },
  FAVORITE_POINTS: { minimum: 1, minimumFavoritePoints: 10 },
  ATTRIBUTE: { minimum: 1, ...attribute },
  PROJECT_GC_NUMBER: { minimum: 1, ...filtered },
  CALENDAR_FILL: { minimum: 1, perDay: 1, allowLeapDaySkip: false, ...filtered },
  DISTINCT_TYPES: { minimum: 1, ...filtered },
  COUNTRIES: { minimum: 1, findsPerCountry: 1, findsTotal: 1, bookmarkExclusionsUnavailable: false, ...exclusions, ...filtered },
  MONTHLY_ATTRIBUTE: { months: [{ month: 1, minimum: 1 }], overallMinimum: 1, ...attribute, ...exclusions, ...filtered },
  BIRTHDAY: { minimumCaches: 1, minAge: 2, maxAge: 2, minimumTotalAge: 2, minimumDifferentAges: 1, uniqueDates: true, ...filtered },
  ALPHABET: { letters: ["A"], field: "cache_name", ...filtered }
};

const find = {
  foundAt: new Date("2024-12-31T23:00:00Z"), foundDate: new Date("2025-01-01"),
  cache: {
    gcCode: "GCFIND", name: "Ankara", cacheType: "Traditional Cache", size: "Small",
    difficulty: 1.5, terrain: 2, country: "Türkiye", hiddenDate: new Date("2023-01-01"),
    userData: [{ raw: { "groundspeak:cache": {
      "groundspeak:favorite_points": "10", "groundspeak:attributes": { "groundspeak:attribute": { id: "1", inc: "1" } }
    } } }]
  }
};

for (const [type, config] of Object.entries(cases)) {
  test(`${type} survives save, edit, owned run and public run`, async () => {
    let saved: Record<string, unknown> = {};
    let history = [find];
    const service = new ChallengeCheckersService({
      ...quotaMock,
      challengeChecker: {
        create: async ({ data }: any) => saved = JSON.parse(JSON.stringify({ id: "id", ...data })),
        update: async ({ data }: any) => saved = JSON.parse(JSON.stringify({ ...saved, ...data })),
        findFirst: async () => saved,
        findMany: async () => [saved]
      },
      user: { findUnique: async () => ({ username: "tester" }) },
      find: { findMany: async () => history },
      geocachingProfile: { findUnique: async () => null },
      import: { findFirst: async () => null }
    } as never, {} as never);
    await service.create("owner", { name: type, gcCode: "GCSELF", rules: [{ type, ...config }] });
    const [listed] = (await service.list("owner")).checkers;
    assert.equal(listed!.rules[0]!.type, type);
    await service.update("owner", "id", { rules: listed!.rules });
    const owned = await service.runOwned("owner", "id");
    assert.equal(owned.passed, true);
    assert.deepEqual(owned.rules[0]!.evidence, type === "PROJECT_GC_SCRIPT" ? [] : [{ gcCode: "GCFIND", name: "Ankara", date: "2025-01-01" }]);
    const published = await service.runPublic("slug");
    assert.deepEqual(published.rules, owned.rules);
    if (type === "PROJECT_GC_SCRIPT") {
      assert.doesNotMatch(JSON.stringify(published), /PGC.GetFinds|private-tag|GCSECRET/);
    }
    history = [];
    const empty = await service.runOwned("owner", "id");
    assert.equal(empty.passed, false);
    assert.deepEqual(empty.rules[0]!.evidence, []);
    assert.match(empty.proofText, /does not yet qualify/);
  });
}
