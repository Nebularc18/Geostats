import assert from "node:assert/strict";
import test from "node:test";
import { UnauthorizedException } from "@nestjs/common";
import {
  buildWorldTravelerDeepLink,
  computeVisitedCountriesRevision,
  matchesRevision,
  WORLD_TRAVELER_FEED_FORMAT,
  WORLD_TRAVELER_FEED_VERSION,
  WORLD_TRAVELER_READ_SCOPE,
  WorldTravelerService,
} from "./world-traveler.service";
import { WorldTravelerController } from "./world-traveler.controller";

function createMockResponse() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let body: unknown = undefined;
  let ended = false;

  const response = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
    status(code: number) {
      statusCode = code;
      return response;
    },
    json(payload: unknown) {
      body = payload;
      ended = true;
      return response;
    },
    end() {
      ended = true;
      return response;
    },
  };

  return {
    response: response as any,
    headers,
    getStatus: () => statusCode,
    getBody: () => body,
    isEnded: () => ended,
  };
}

test("WorldTravelerService resolves, deduplicates, and sorts visited countries with a stable revision", async () => {
  const prisma = {
    $queryRaw: async () => [
      { country: "Sweden" },
      { country: "Türkiye" },
      { country: "Turkey" },
      { country: "Vatican City State" },
      { country: "Unknown" },
      { country: "   " },
      { country: null },
      { country: "Norway" },
    ],
  } as any;

  const service = new WorldTravelerService(prisma);
  const result = await service.getVisitedCountries("user-1");

  assert.deepEqual(result.countries, ["NO", "SE", "TR", "VA"]);
  assert.equal(result.revision, computeVisitedCountriesRevision(["NO", "SE", "TR", "VA"]));

  // Additional finds in the same countries keep the exact same revision.
  const sameRevision = computeVisitedCountriesRevision(["NO", "SE", "TR", "VA"]);
  const nextRevision = computeVisitedCountriesRevision(["DE", "NO", "SE", "TR", "VA"]);
  assert.equal(result.revision, sameRevision);
  assert.notEqual(result.revision, nextRevision);
});

test("dated feeds merge aliases and revise only for new non-home find days", async () => {
  const finds = [
    { country: "Sweden", dates: ["2025-01-05"] },
    { country: "Türkiye", dates: ["2024-12-05", "2024-12-06"] },
    { country: "Turkey", dates: ["2024-12-05", "2025-03-01"] },
  ];
  const service = new WorldTravelerService({ $queryRaw: async () => finds } as any);
  const controller = new WorldTravelerController(service, { userId: async () => "user-1" } as any);
  const options = { includeVisitDates: true, excludeVisitDatesFor: "SE" };
  const initial = await service.getVisitedCountriesFeed("user-1", options);

  assert.deepEqual(initial.countries, ["SE", "TR"]);
  assert.deepEqual(initial.visitDates, { TR: ["2024-12-05", "2024-12-06", "2025-03-01"] });

  finds[0].dates.push("2025-05-01");
  const cached = createMockResponse();
  await controller.visitedCountries("Bearer token", initial.revision, undefined, cached.response, "SE", "1");
  assert.equal(cached.getStatus(), 304);

  finds[1].dates.push("2025-05-01");
  const updated = createMockResponse();
  await controller.visitedCountries("Bearer token", initial.revision, undefined, updated.response, "SE", "1");
  assert.equal(updated.getStatus(), 200);
  assert.notEqual((updated.getBody() as typeof initial).revision, initial.revision);

  const legacy = await service.getVisitedCountriesFeed("user-1");
  assert.equal(legacy.visitDates, undefined);
  assert.equal(legacy.revision, computeVisitedCountriesRevision(initial.countries));
});

test("a dated request with only home finds returns an empty date map after a legacy sync", async () => {
  const service = new WorldTravelerService({
    $queryRaw: async () => [{ country: "Sweden", dates: ["2025-01-05"] }],
  } as any);
  const controller = new WorldTravelerController(service, { userId: async () => "user-1" } as any);
  const legacy = await service.getVisitedCountriesFeed("user-1");
  const dated = createMockResponse();
  await controller.visitedCountries("Bearer token", undefined, legacy.revision, dated.response, "SE", "1");
  assert.equal(dated.getStatus(), 200);
  const payload = dated.getBody() as typeof legacy;
  assert.deepEqual(payload.countries, ["SE"]);
  assert.deepEqual(payload.visitDates, {});
  assert.notEqual(payload.revision, legacy.revision);

  const withHomeDates = await service.getVisitedCountriesFeed("user-1", { includeVisitDates: true });
  assert.deepEqual(withHomeDates.visitDates, { SE: ["2025-01-05"] });
  assert.notEqual(withHomeDates.revision, payload.revision);
});

test("matchesRevision handles If-None-Match (strong, weak, list, wildcard) and sinceRevision", () => {
  const rev = "wt-v1-0123456789abcdef";
  assert.equal(matchesRevision(rev, `"${rev}"`, undefined), true);
  assert.equal(matchesRevision(rev, `W/"${rev}"`, undefined), true);
  assert.equal(matchesRevision(rev, `"other", "${rev}"`, undefined), true);
  assert.equal(matchesRevision(rev, "*", undefined), true);
  assert.equal(matchesRevision(rev, undefined, rev), true);
  assert.equal(matchesRevision(rev, `"other"`, undefined), false);
  assert.equal(matchesRevision(rev, undefined, "wt-v1-different"), false);
  assert.equal(matchesRevision(rev, undefined, undefined), false);
});

test("WorldTravelerController enforces WORLD_TRAVELER_READ scope and returns 304 when unchanged", async () => {
  const calls: Array<{ auth: string | undefined; scope: string }> = [];
  const collectorTokenAuth = {
    userId: async (authorization: string | undefined, requiredScope: string) => {
      calls.push({ auth: authorization, scope: requiredScope });
      if (authorization !== "Bearer gst_valid") {
        throw new UnauthorizedException("Invalid collector token");
      }
      return "user-1";
    },
  } as any;

  const prisma = {
    $queryRaw: async () => [{ country: "Sweden" }, { country: "Denmark" }],
  } as any;

  const service = new WorldTravelerService(prisma);
  const controller = new WorldTravelerController(service, collectorTokenAuth);

  // First sync returns 200 + ETag + payload.
  const first = createMockResponse();
  await controller.visitedCountries("Bearer gst_valid", undefined, undefined, first.response);
  assert.equal(first.getStatus(), 200);
  assert.equal(calls[0]?.scope, WORLD_TRAVELER_READ_SCOPE);
  const payload = first.getBody() as any;
  assert.equal(payload.format, WORLD_TRAVELER_FEED_FORMAT);
  assert.equal(payload.version, WORLD_TRAVELER_FEED_VERSION);
  assert.deepEqual(payload.countries, ["DK", "SE"]);
  assert.equal(first.headers.get("etag"), `"${payload.revision}"`);
  assert.equal(first.headers.get("cache-control"), "no-cache, private");
  assert.equal(first.headers.get("vary"), "Authorization");

  // Second sync with matching If-None-Match returns 304 and empty body.
  const second = createMockResponse();
  await controller.visitedCountries("Bearer gst_valid", `"${payload.revision}"`, undefined, second.response);
  assert.equal(second.getStatus(), 304);
  assert.equal(second.getBody(), undefined);
  assert.equal(second.headers.get("etag"), `"${payload.revision}"`);

  // Third sync with matching sinceRevision query param also returns 304.
  const third = createMockResponse();
  await controller.visitedCountries("Bearer gst_valid", undefined, payload.revision, third.response);
  assert.equal(third.getStatus(), 304);
  assert.equal(third.getBody(), undefined);

  // Invalid token rejects with UnauthorizedException.
  const unauthorized = createMockResponse();
  await assert.rejects(
    () => controller.visitedCountries("Bearer gst_wrong", undefined, undefined, unauthorized.response),
    UnauthorizedException,
  );
});

test("WorldTravelerService rotates and revokes strictly scoped tokens with per-user advisory lock", async () => {
  let storedTokens: Array<any> = [];
  let advisoryLocks = 0;
  const prisma = {
    $transaction: async (fn: (tx: any) => Promise<any>) => fn(prisma),
    $executeRaw: async () => {
      advisoryLocks += 1;
      return 1;
    },
    $queryRaw: async () => [{ country: "Sweden" }],
    collectorToken: {
      deleteMany: async ({ where }: any) => {
        storedTokens = storedTokens.filter((t) => !(t.userId === where.userId && t.scope === where.scope));
        return { count: 1 };
      },
      create: async ({ data }: any) => {
        const record = { id: `tok-${storedTokens.length + 1}`, createdAt: new Date(), lastUsedAt: null, ...data };
        storedTokens.push(record);
        return record;
      },
      findFirst: async ({ where }: any) =>
        storedTokens.find((t) => t.userId === where.userId && t.scope === where.scope) ?? null,
    },
  } as any;

  const service = new WorldTravelerService(prisma);
  const created = await service.rotateToken("user-1", "https://api.geostats.example");

  assert.ok(created.token.startsWith("gst_"));
  assert.equal(created.feedUrl, "https://api.geostats.example/integrations/world-traveler/visited-countries");
  assert.equal(created.deepLink, buildWorldTravelerDeepLink(created.feedUrl, created.token));
  assert.equal(storedTokens.length, 1);
  assert.equal(storedTokens[0].scope, WORLD_TRAVELER_READ_SCOPE);
  assert.equal(storedTokens[0].tokenCiphertext, null);
  assert.equal(advisoryLocks, 1);

  // Rotating replaces the previous token under advisory lock.
  const rotated = await service.rotateToken("user-1", "https://api.geostats.example");
  assert.equal(storedTokens.length, 1);
  assert.notEqual(rotated.token, created.token);
  assert.equal(advisoryLocks, 2);

  const status = await service.getStatus("user-1", "https://api.geostats.example");
  assert.equal(status.connected, true);
  assert.equal(status.countryCount, 1);
  assert.deepEqual(status.countries, ["SE"]);

  await service.revokeToken("user-1");
  assert.equal(storedTokens.length, 0);
  assert.equal(advisoryLocks, 3);
  const disconnected = await service.getStatus("user-1", "https://api.geostats.example");
  assert.equal(disconnected.connected, false);
  assert.equal(disconnected.token, null);
});
