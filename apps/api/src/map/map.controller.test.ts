import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException } from "@nestjs/common";
import { MapController } from "./map.controller";

const user = { id: "user-1" } as any;

function cache(index = 1) {
  return {
    id: `cache-${index}`,
    gcCode: `GC${index}`,
    name: `Cache ${index}`,
    cacheType: "Traditional Cache",
    difficulty: 2,
    terrain: 2.5,
    size: "Regular",
    latitude: 56,
    longitude: 15,
    country: "Sweden",
    region: "Blekinge",
    county: "Karlskrona",
    hiddenDate: new Date("2020-01-01T00:00:00.000Z")
  };
}

function controllerWith({ finds = [], hides = [] }: { finds?: any[]; hides?: any[] } = {}) {
  const calls = { finds: [] as any[], hides: [] as any[], revisions: 0 };
  let revision = 0n;
  let onRead: (() => void) | undefined;
  const prisma = {
    mapRevision: {
      findUnique: async () => {
        calls.revisions += 1;
        return { revision };
      }
    },
    geocachingProfile: {
      findUnique: async () => ({ gcUsername: "owner" })
    },
    find: {
      count: async () => finds.length,
      findFirst: async () => finds.length ? { id: finds[0].id, updatedAt: finds[0].updatedAt ?? new Date("2024-01-01T00:00:00.000Z") } : null,
      findMany: async (query: any) => {
        calls.finds.push(query);
        onRead?.();
        const cursorIndex = query.cursor ? finds.findIndex((find) => find.id === query.cursor.id) : -1;
        const start = cursorIndex >= 0 ? cursorIndex + (query.skip ?? 0) : 0;
        return finds.slice(start, query.take === undefined ? undefined : start + query.take);
      }
    },
    hide: {
      count: async () => hides.length,
      findFirst: async () => hides.length ? { id: hides[0].id, updatedAt: hides[0].updatedAt ?? new Date("2024-01-01T00:00:00.000Z") } : null,
      findMany: async (query: any) => {
        calls.hides.push(query);
        onRead?.();
        const cursorIndex = query.cursor ? hides.findIndex((hide) => hide.id === query.cursor.id) : -1;
        const start = cursorIndex >= 0 ? cursorIndex + (query.skip ?? 0) : 0;
        return hides.slice(start, query.take === undefined ? undefined : start + query.take);
      }
    }
  } as any;

  return {
    controller: new MapController(prisma, {} as any),
    calls,
    advanceRevision: () => { revision += 1n; },
    mutateDuringRead: () => { onRead = () => { revision += 1n; }; }
  };
}

test("scratch maps group Turkish aliases and roll imported provinces into regions", async () => {
  const { controller } = controllerWith({
    finds: [
      { cache: { ...cache(1), country: "Türkiye", region: "Ankara" } },
      { cache: { ...cache(2), country: "Turkey", region: "Ankara" } },
      { cache: { ...cache(3), country: "Turkey", region: "Istanbul", county: "Kadıköy" } }
    ]
  });
  const scratch = await controller.scratch(user);
  assert.equal(scratch.totalFinds, 3);
  assert.equal(scratch.maxCountryCount, 3);
  assert.equal(scratch.countries.length, 1);
  assert.equal(scratch.countries[0]?.name, "Türkiye");
  assert.deepEqual(scratch.countries[0]?.regions, [{ name: "Central Anatolia", count: 2 }, { name: "Marmara", count: 1 }]);
  assert.deepEqual(scratch.countries[0]?.counties, [{ name: "Ankara", count: 2 }, { name: "İstanbul", count: 1 }]);
});

test("map point endpoints page complete histories without unbounded queries", async () => {
  const finds = Array.from({ length: 10001 }, (_, index) => ({
    id: `find-${index}`,
    foundAt: new Date("2024-01-02T00:00:00.000Z"),
    cache: cache(index)
  }));
  const hides = [{ id: "hide-10002", placedAt: new Date("2024-01-03T00:00:00.000Z"), cache: cache(10002) }];
  const { controller, calls } = controllerWith({ finds, hides });

  const firstPage = await controller.caches(user, {});
  const secondPage = await controller.caches(user, {
    cursor: firstPage.nextCursor,
    snapshot: firstPage.snapshot,
    snapshotRevision: firstPage.snapshotRevision
  });
  const lastPage = await controller.caches(user, {
    cursor: secondPage.nextCursor,
    snapshot: secondPage.snapshot,
    snapshotRevision: secondPage.snapshotRevision
  });
  const hidePage = await controller.hides(user, {});

  assert.equal(calls.finds[0].cursor, undefined);
  assert.equal(calls.finds[0].skip, undefined);
  assert.equal(calls.finds[0].take, 5001);
  assert.equal(firstPage.truncated, true);
  assert.equal(firstPage.totalCount, finds.length);
  assert.equal(firstPage.nextCursor, "find-4999");
  assert.equal(firstPage.points.length, 5000);
  assert.deepEqual(calls.finds[1].cursor, { id: "find-4999" });
  assert.equal(calls.finds[1].skip, 1);
  assert.equal(secondPage.truncated, true);
  assert.equal(secondPage.nextCursor, "find-9999");
  assert.equal(secondPage.points.length, 5000);
  assert.deepEqual(calls.finds[2].cursor, { id: "find-9999" });
  assert.equal(calls.finds[2].skip, 1);
  assert.equal(lastPage.truncated, false);
  assert.equal(lastPage.nextCursor, null);
  assert.equal(lastPage.points.length, 1);
  assert.equal(calls.hides[0].cursor, undefined);
  assert.equal(calls.hides[0].skip, undefined);
  assert.equal(calls.hides[0].take, 5001);
  assert.equal(hidePage.truncated, false);
  assert.equal(hidePage.nextCursor, null);
});

test("rejects a cursor when an import adds a newer find", async () => {
  const finds = Array.from({ length: 5001 }, (_, index) => ({
    id: `find-${index}`,
    foundAt: new Date("2024-01-02T00:00:00.000Z"),
    cache: cache(index)
  }));
  const { controller, advanceRevision } = controllerWith({ finds });

  const firstPage = await controller.caches(user, {});
  advanceRevision();
  finds.unshift({
    id: "find-imported",
    foundAt: new Date("2025-01-02T00:00:00.000Z"),
    cache: cache(6000)
  });
  await assert.rejects(
    () => controller.caches(user, {
      cursor: firstPage.nextCursor,
      snapshot: firstPage.snapshot,
      snapshotRevision: firstPage.snapshotRevision
    }),
    (error: unknown) => error instanceof ConflictException && error.message === "map snapshot expired"
  );
});

test("map pages keep an immutable ordering and snapshot cutoff", async () => {
  const finds = [{
    id: "find-1",
    foundAt: new Date("2024-01-02T00:00:00.000Z"),
    cache: cache(1)
  }];
  const { controller, calls } = controllerWith({ finds });

  const firstPage = await controller.caches(user, {});
  const secondPage = await controller.caches(user, {
    snapshot: firstPage.snapshot,
    snapshotRevision: firstPage.snapshotRevision
  });

  assert.equal(typeof firstPage.snapshot, "string");
  assert.deepEqual(calls.finds[0].orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
  assert.deepEqual(calls.finds[0].where.AND.find((condition: any) => condition.createdAt)?.createdAt, { lte: new Date(firstPage.snapshot) });
  assert.deepEqual(calls.finds[1].where.AND.find((condition: any) => condition.createdAt)?.createdAt, { lte: new Date(firstPage.snapshot) });
  assert.equal(secondPage.snapshot, firstPage.snapshot);
});

test("rejects a cursor when an import changes the map snapshot", async () => {
  const finds = Array.from({ length: 5001 }, (_, index) => ({
    id: `find-${index}`,
    foundAt: new Date("2024-01-02T00:00:00.000Z"),
    cache: cache(index)
  }));
  const { controller, advanceRevision } = controllerWith({ finds });

  const firstPage = await controller.caches(user, {});
  advanceRevision();

  await assert.rejects(
    () => controller.caches(user, {
      cursor: firstPage.nextCursor,
      snapshot: firstPage.snapshot,
      snapshotRevision: firstPage.snapshotRevision
    }),
    (error: unknown) => error instanceof ConflictException && error.message === "map snapshot expired"
  );
});

test("rejects a cursor when an existing point is updated", async () => {
  const finds = Array.from({ length: 5001 }, (_, index) => ({
    id: `find-${index}`,
    foundAt: new Date("2024-01-02T00:00:00.000Z"),
    updatedAt: new Date("2024-01-01T00:00:00.000Z"),
    cache: cache(index)
  }));
  const { controller, advanceRevision } = controllerWith({ finds });

  const firstPage = await controller.caches(user, {});
  advanceRevision();
  finds[0]!.updatedAt = new Date("2025-01-01T00:00:00.000Z");

  await assert.rejects(
    () => controller.caches(user, {
      cursor: firstPage.nextCursor,
      snapshot: firstPage.snapshot,
      snapshotRevision: firstPage.snapshotRevision
    }),
    (error: unknown) => error instanceof ConflictException && error.message === "map snapshot expired"
  );
});

test("map filters are applied before pagination", async () => {
  const { controller, calls } = controllerWith({ finds: [{ id: "find-1", foundAt: new Date("2024-06-01T12:00:00.000Z"), cache: cache(1) }] });

  const result = await controller.caches(user, {
    query: "old cache",
    cacheType: "Mystery Cache",
    size: "Regular",
    country: "Sweden",
    region: "Blekinge",
    difficultyMin: "1.5",
    difficultyMax: "3",
    terrainMin: "2",
    terrainMax: "4",
    dateFrom: "2024-01-01",
    dateTo: "2024-12-31"
  });

  const conditions = calls.finds[0].where.AND as any[];
  const cacheCondition = conditions.find((condition) => condition.cache).cache;
  const cacheFilters = cacheCondition.OR[0].AND as any[];
  assert.equal(cacheFilters[1].OR[0].gcCode.contains, "old cache");
  assert.equal(cacheFilters.find((condition) => condition.cacheType)?.cacheType, "Mystery Cache");
  assert.deepEqual(cacheFilters.find((condition) => condition.difficulty)?.difficulty, { gte: 1.5, lte: 3 });
  assert.deepEqual(cacheFilters.find((condition) => condition.terrain)?.terrain, { gte: 2, lte: 4 });
  assert.deepEqual(conditions.find((condition) => condition.foundAt)?.foundAt, {
    gte: new Date("2024-01-01T00:00:00.000Z"),
    lte: new Date("2024-12-31T23:59:59.999Z")
  });
  assert.equal(result.totalCount, 1);
});

for (const endpoint of ["caches", "hides"] as const) {
  test(`${endpoint} performs two revision reads and rejects a write during page loading`, async () => {
    const { controller, calls, mutateDuringRead } = controllerWith();
    const page = await controller[endpoint](user, {});
    assert.equal(page.snapshotRevision, "v2:0");
    assert.equal(calls.revisions, 2);
    mutateDuringRead();
    await assert.rejects(() => controller[endpoint](user, {}), ConflictException);
    assert.equal(calls.revisions, 4);
  });
}

test("rejects revision tokens issued before the persisted revision migration", async () => {
  const { controller } = controllerWith();
  await assert.rejects(() => controller.caches(user, {
    cursor: "find-1", snapshot: new Date().toISOString(), snapshotRevision: "none:none:none:0:0"
  }), ConflictException);
});


test("private imported map metadata is scoped to the requesting user and filters before pagination", async () => {
  const placeholder = { ...cache(), name: "GC1", metadataTrusted: false, latitude: 0, longitude: 0,
    userData: [{ raw: { geostatsMetadata: { name: "Private cache", latitude: 57, longitude: 16, country: "Sweden", difficulty: 3 } } }] };
  const { controller, calls } = controllerWith({ finds: [{ id: "find-1", foundAt: new Date(), cache: placeholder }] });
  const response = await controller.caches(user, { country: "Sweden", difficultyMin: "2" });
  assert.equal(response.points[0].name, "Private cache");
  assert.equal(response.points[0].latitude, 57);
  const query = calls.finds[0];
  assert.deepEqual(query.select.cache.select.userData.where, { userId: user.id });
  const personal = query.where.AND.find((item: any) => item.cache).cache.OR[1];
  assert.equal(personal.metadataTrusted, false);
  assert.equal(personal.userData.some.userId, user.id);
  assert.ok(personal.userData.some.AND.some((item: any) => item.raw.path[1] === "country" && item.raw.equals === "Sweden"));
  assert.ok(personal.userData.some.AND.some((item: any) => item.raw.path[1] === "difficulty" && item.raw.gte === 2));
});

test("solved mystery pins omit unknown finals and use the newest correct attempt", async () => {
  const controller = new MapController({
    mysteryWorkspace: { findMany: async () => [
      { id: "published", gcCode: "GCPUB", data: { status: "solved", publishedLatitude: 50, publishedLongitude: 10 } },
      { id: "final", gcCode: "GCFINAL", data: { status: "solved", attempts: [
        { state: "correct", latitude: 57, longitude: 16, createdAt: "2026-11-25" },
        { state: "correct", latitude: 56, longitude: 15, createdAt: "2026-11-26" }
      ] } },
    ] }
  } as never, {} as never);
  const result = await controller.mysteries(user);
  assert.deepEqual(result.points.map(({ gcCode, latitude, longitude }) => ({ gcCode, latitude, longitude })), [
    { gcCode: "GCFINAL", latitude: 56, longitude: 15 }
  ]);
});

test("unfound overlay reports its full count when the displayed pool is capped", async () => {
  const controller = new MapController({
    userCacheData: {
      findMany: async ({ where, orderBy, take }: any) => {
        assert.equal(where.userId, user.id);
        assert.deepEqual(orderBy, { id: "asc" });
        assert.equal(take, 2500);
        return [{ cache: { ...cache(), corrections: [] } }];
      },
      count: async ({ where }: any) => {
        assert.equal(where.userId, user.id);
        return 2501;
      }
    }
  } as never, {} as never);
  const result = await controller.unfound(user);
  assert.equal(result.points.length, 1);
  assert.equal(result.totalCount, 2501);
  assert.equal(result.truncated, true);
});
