import assert from "node:assert/strict";
import test from "node:test";
import { STATS_VERSION } from "@geostats/stats";
import { CountryBadgesService } from "./country-badges.service";
import { StatsService } from "./stats.service";

function squarePolygon(minLng: number, minLat: number, maxLng: number, maxLat: number) {
  return {
    type: "Polygon" as const,
    coordinates: [[
      [minLng, minLat],
      [maxLng, minLat],
      [maxLng, maxLat],
      [minLng, maxLat],
      [minLng, minLat]
    ]]
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("computes country badges from boundaries, resolves flags, and caches fetches", async () => {
  const requestedUrls: string[] = [];
  const service = CountryBadgesService.withFetch(async (input) => {
    const url = String(input);
    requestedUrls.push(url);
    if (url.includes("countries.geojson")) {
      return jsonResponse({
        features: [
          { properties: { name: "Sweden", "ISO3166-1-Alpha-2": "SE", "ISO3166-1-Alpha-3": "SWE" } },
          { properties: { name: "Iceland", "ISO3166-1-Alpha-2": "IS", "ISO3166-1-Alpha-3": "ISL" } }
        ]
      });
    }
    if (url.includes("swedish_regions.geojson")) {
      return jsonResponse({
        features: [
          { properties: { name: "Blekinge" }, geometry: squarePolygon(14, 56, 16, 57) },
          { properties: { name: "Skane" }, geometry: squarePolygon(12, 55, 14, 56) },
          { properties: { name: "Stockholm" }, geometry: squarePolygon(17, 59, 19, 60) }
        ]
      });
    }
    if (url.includes("geoBoundaries-ISL-ADM1_simplified.geojson")) {
      return jsonResponse({
        features: [
          { properties: { shapeName: "Capital Region" }, geometry: squarePolygon(-23, 63, -21, 65) },
          { properties: { shapeName: "Southern Region" }, geometry: squarePolygon(-21, 63, -18, 65) }
        ]
      });
    }
    return new Response("Not found", { status: 404 });
  });

  const finds = [
    { country: "Sweden", region: "Blekinge", county: null, latitude: 56.2, longitude: 15.1 },
    { country: "Iceland", region: "Capital Region", county: null, latitude: 64.1, longitude: -21.9 },
    { country: "Iceland", region: "Southern Region", county: null, latitude: 64.0, longitude: -20.0 }
  ];

  const first = await service.computeForFinds(finds);
  assert.equal(first.complete, true);
  assert.deepEqual(first.badges, [
    { name: "Iceland", completedRegions: 2, totalRegions: 2, flagCode: "is" },
    { name: "Sweden", completedRegions: 1, totalRegions: 3, flagCode: "se" }
  ]);
  assert.equal(requestedUrls.length, 3);

  const second = await service.computeForFinds(finds);
  assert.equal(second.complete, true);
  assert.deepEqual(second.badges, first.badges);
  assert.equal(requestedUrls.length, 3, "boundary and country code lookups should be cached in memory");
});

test("falls back to database regions on 404 while staying complete", async () => {
  let boundaryRequests = 0;
  const service = CountryBadgesService.withFetch(async (input) => {
    const url = String(input);
    if (url.includes("countries.geojson")) {
      return jsonResponse({
        features: [
          { properties: { name: "Monaco", "ISO3166-1-Alpha-2": "MC", "ISO3166-1-Alpha-3": "MCO" } }
        ]
      });
    }
    boundaryRequests += 1;
    return new Response("Not found", { status: 404 });
  });

  const finds = [
    { country: "Monaco", region: "Monte-Carlo", county: null, latitude: 43.74, longitude: 7.42 },
    { country: "Monaco", region: "La Condamine", county: null, latitude: 43.73, longitude: 7.42 }
  ];

  const first = await service.computeForFinds(finds);
  assert.equal(first.complete, true);
  assert.deepEqual(first.badges, [
    { name: "Monaco", completedRegions: 2, totalRegions: null, flagCode: "mc" }
  ]);

  await service.computeForFinds(finds);
  assert.equal(boundaryRequests, 1, "404 unsupported boundary should be cached");
});

test("marks result incomplete on transient boundary errors and retries later", async () => {
  let attempts = 0;
  const service = CountryBadgesService.withFetch(async (input) => {
    const url = String(input);
    if (url.includes("countries.geojson")) {
      return jsonResponse({
        features: [
          { properties: { name: "Denmark", "ISO3166-1-Alpha-2": "DK", "ISO3166-1-Alpha-3": "DNK" } }
        ]
      });
    }
    attempts += 1;
    if (attempts === 1) {
      return new Response("Server error", { status: 503 });
    }
    return jsonResponse({
      features: [
        { properties: { shapeName: "Hovedstaden" }, geometry: squarePolygon(12, 55, 13, 56) },
        { properties: { shapeName: "Midtjylland" }, geometry: squarePolygon(8, 55, 11, 57) }
      ]
    });
  });

  const finds = [
    { country: "Denmark", region: "Hovedstaden", county: null, latitude: 55.68, longitude: 12.57 }
  ];

  const degraded = await service.computeForFinds(finds);
  assert.equal(degraded.complete, false);
  assert.deepEqual(degraded.badges, [
    { name: "Denmark", completedRegions: 1, totalRegions: null, flagCode: "dk" }
  ]);

  const recovered = await service.computeForFinds(finds);
  assert.equal(recovered.complete, true);
  assert.deepEqual(recovered.badges, [
    { name: "Denmark", completedRegions: 1, totalRegions: 2, flagCode: "dk" }
  ]);
  assert.equal(attempts, 2);
});

test("StatsService.summaryForUser returns persisted countryBadges immediately without recomputing", async () => {
  let findQueries = 0;
  const cachedStats = {
    statsVersion: STATS_VERSION,
    totalFinds: 3,
    countryBadges: [{ name: "Sweden", completedRegions: 1, totalRegions: 21, flagCode: "se" }]
  };
  const prisma = {
    geocachingProfile: { findUnique: async () => ({ gcUsername: "Alice", homeLatitude: null, homeLongitude: null }) },
    statSnapshot: {
      findFirst: async () => ({ id: "snap-1", generatedAt: new Date(), statsJson: cachedStats })
    },
    find: {
      findMany: async () => {
        findQueries += 1;
        return [];
      }
    }
  };

  const service = new StatsService(prisma as any);
  const result = await service.summaryForUser("user-1");
  assert.equal(result, cachedStats);
  assert.equal(findQueries, 0);
});

test("StatsService.summaryForUser enriches and persists missing countryBadges on complete computation", async () => {
  const persistedUpdates: Array<{ where: unknown; data: unknown }> = [];
  const baseStats = { statsVersion: STATS_VERSION, totalFinds: 1 };
  const prisma = {
    geocachingProfile: { findUnique: async () => ({ gcUsername: "Alice", homeLatitude: null, homeLongitude: null }) },
    statSnapshot: {
      findFirst: async () => ({ id: "snap-1", generatedAt: new Date(), statsJson: baseStats }),
      updateMany: async (args: { where: unknown; data: unknown }) => {
        persistedUpdates.push(args);
        return { count: 1 };
      }
    },
    find: {
      findMany: async () => [
        {
          cache: {
            country: "Sweden",
            region: "Blekinge",
            county: null,
            latitude: 56.2,
            longitude: 15.1,
            ownerName: "Bob",
            metadataTrusted: true,
            userData: [],
            corrections: []
          }
        }
      ]
    }
  };

  const countryBadges = CountryBadgesService.withFetch(async (input) => {
    const url = String(input);
    if (url.includes("countries.geojson")) {
      return jsonResponse({
        features: [{ properties: { name: "Sweden", "ISO3166-1-Alpha-2": "SE", "ISO3166-1-Alpha-3": "SWE" } }]
      });
    }
    return jsonResponse({
      features: [
        { properties: { name: "Blekinge" }, geometry: squarePolygon(14, 56, 16, 57) },
        { properties: { name: "Skane" }, geometry: squarePolygon(12, 55, 14, 56) }
      ]
    });
  });

  const service = new StatsService(prisma as any, countryBadges);
  const result = await service.summaryForUser("user-1");
  assert.deepEqual(result.countryBadges, [
    { name: "Sweden", completedRegions: 1, totalRegions: 2, flagCode: "se" }
  ]);
  assert.equal(persistedUpdates.length, 1);
  assert.deepEqual(persistedUpdates[0]?.where, { id: "snap-1", userId: "user-1" });
});

test("StatsService.summaryForUser keys enrichment by snapshot ID and does not block on slow boundary fetches", async () => {
  let releaseBoundary!: () => void;
  const boundaryGate = new Promise<void>((resolve) => {
    releaseBoundary = resolve;
  });
  let currentSnapshot = { id: "snap-old", generatedAt: new Date(), statsJson: { statsVersion: STATS_VERSION, totalFinds: 1 } };
  const persistedUpdates: Array<{ where: unknown; data: any }> = [];

  const prisma = {
    geocachingProfile: { findUnique: async () => ({ gcUsername: "Alice", homeLatitude: null, homeLongitude: null }) },
    statSnapshot: {
      findFirst: async () => currentSnapshot,
      updateMany: async (args: { where: unknown; data: any }) => {
        persistedUpdates.push(args);
        return { count: 1 };
      }
    },
    find: {
      findMany: async () => [
        {
          cache: {
            country: "Sweden",
            region: "Blekinge",
            county: null,
            latitude: 56.2,
            longitude: 15.1,
            ownerName: "Bob",
            metadataTrusted: true,
            userData: [],
            corrections: []
          }
        }
      ]
    }
  };

  const countryBadges = CountryBadgesService.withFetch(async (input) => {
    await boundaryGate;
    const url = String(input);
    if (url.includes("countries.geojson")) {
      return jsonResponse({
        features: [{ properties: { name: "Sweden", "ISO3166-1-Alpha-2": "SE", "ISO3166-1-Alpha-3": "SWE" } }]
      });
    }
    return jsonResponse({
      features: [
        { properties: { name: "Blekinge" }, geometry: squarePolygon(14, 56, 16, 57) }
      ]
    });
  });

  const service = new StatsService(prisma as any, countryBadges);
  // Slow boundary fetch does not block summaryForUser beyond the short grace window.
  const firstSummary = await service.summaryForUser("user-1");
  assert.equal(firstSummary.totalFinds, 1);
  assert.equal(firstSummary.countryBadges, undefined);

  // An import replaces the snapshot while the old enrichment is still in flight.
  currentSnapshot = { id: "snap-new", generatedAt: new Date(), statsJson: { statsVersion: STATS_VERSION, totalFinds: 2 } };
  const postImportBadgesPromise = service.countryBadgesForUser("user-1");

  releaseBoundary();
  const postImportBadges = await postImportBadgesPromise;
  assert.deepEqual(postImportBadges.countryBadges, [
    { name: "Sweden", completedRegions: 1, totalRegions: 1, flagCode: "se" }
  ]);
  // The old enrichment only ever targeted snap-old, never snap-new.
  assert.ok(persistedUpdates.some((entry) =>
    (entry.where as any).id === "snap-old" && entry.data.statsJson.totalFinds === 1
  ));
  assert.ok(persistedUpdates.some((entry) =>
    (entry.where as any).id === "snap-new" && entry.data.statsJson.totalFinds === 2
  ));
});
