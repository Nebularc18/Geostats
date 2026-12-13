import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@geostats/db";
import { PrismaService } from "../common/prisma.service";
import { GsakImportService } from "../collector/gsak-import.service";
import { PortabilityService } from "../portability/portability.service";
import { LibraryController } from "./library.controller";
import { libraryData } from "./library-data";
import { TravelSearchService } from "./travel-search.service";
import { routeScan } from "./route-scan";

test("library reads GPX metadata and GSAK status without guessing unknown status", () => {
  for (const [status, state] of Object.entries({
    A: "Active",
    X: "Archived",
    T: "Disabled",
    "": "Unknown",
  })) {
    assert.equal(
      libraryData({ "gsak:wptExtension": { "gsak:Status": status } }).state,
      state,
    );
  }
  const listing = libraryData({
    extensions: {
      cache: {
        available: "False",
        favorite_points: "17",
        attributes: { attribute: { id: "2", inc: "0" } },
        logs: { log: { date: "2026-03-04", type: "Found it" } },
      },
    },
  });
  assert.equal(listing.state, "Disabled");
  assert.equal(listing.favorites, 17);
  assert.deepEqual(listing.attributes, ["No Attribute 2"]);
  assert.deepEqual(listing.logs, ["2026-03-04 · Found it"]);
});

test("corridor counts all matches before balancing sections and keeping locked stops", () => {
  const scan = routeScan(
    { latitude: 55, longitude: 15 },
    0.5,
    false,
    100,
    [
      { latitude: 55, longitude: 15 },
      { latitude: 68, longitude: 15 },
    ],
    ["GC201"],
  );
  for (const base of [0, 101]) {
    scan.add(
      Array.from({ length: 101 }, (_, i) => ({
        id: String(i + base),
        name: "Test",
        gcCode: "GC" + (i + base),
        cacheType: null,
        terrain: null,
        difficulty: null,
        size: null,
        county: null,
        region: null,
        country: null,
        found: false,
        source: "imported" as const,
        latitude: i + base === 200 ? 68 : 55,
        longitude: 15 + i / 20000,
        updatedAt: new Date().toISOString(),
        fillsGaps: ["Missing D/T 1.0/1.0"],
      })),
    );
  }
  const result = scan.finish();
  assert.equal(result.coverage?.matches, 202);
  assert.equal(result.coverage?.dt, 1);
  assert.equal(result.coverage?.sections.at(-1)?.recent, 1);
  assert.ok(
    result.coverage!.sections.every(
      (s) => s.end - s.start <= 40 && s.radius <= 21,
    ),
  );
  assert.equal(result.recommendations.length, 100);
  assert.equal(result.recommendations.at(-1)?.gcCode, "GC200");
  assert.ok(result.recommendations.some((c) => c.gcCode === "GC201"));
});

const url = process.env.GEOSTATS_TEST_DATABASE_URL;
test(
  "browser and GSAK imports stay private, refresh only known listings and compare both corridors",
  { skip: !url },
  async (t) => {
    const db = new PrismaClient({
      datasources: { db: { url: url! } },
    }) as PrismaService;
    const users = [randomUUID(), randomUUID()].map((id) => ({
      id,
      username: id,
      email: id + "@example.test",
    }));
    const gcCode =
      "GC" + randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
    const other = gcCode + "B";
    const [one, two] = [users[0]!, users[1]!];
    const library = new LibraryController(db);
    const gsak = new GsakImportService(db, {} as never);
    try {
      await db.user.createMany({ data: users });
      const capture = { gcCode, name: "Private", latitude: 60, longitude: 15 };
      assert.deepEqual(
        await library.capture(one, { caches: [capture, capture] }),
        { added: 1, existing: 0 },
      );
      assert.equal((await library.page(two)).caches.length, 0);
      const csv =
        "gcCode,name,latitude,longitude,status\n" +
        gcCode +
        ",Updated,60,15,A\n" +
        other +
        ",Skip,60,15,X";
      assert.equal(
        ((await gsak.importBatch(one.id, "library-refresh", csv)) as any)
          .caches,
        1,
      );
      assert.equal(
        ((await gsak.importBatch(two.id, "library-refresh", csv)) as any)
          .caches,
        0,
      );
      assert.equal(
        (await library.capture(one, { caches: [capture] })).existing,
        1,
      );
      const portability = new PortabilityService(db, {} as never);
      const backup = await portability.exportData(one);
      await portability.importData(two, JSON.stringify(backup));
      const restored = await library.page(two);
      assert.equal(restored.caches[0]?.name,"Updated");
      assert.equal(restored.caches[0]?.latitude,60);
      assert.equal(backup.data.caches[0]?.raw.geostatsMetadata.name, "Updated");
      const rows = (await library.page(one)).caches;
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.name, "Updated");
      t.mock.method(globalThis, "fetch", async (input: URL) => {
        assert.equal(input.searchParams.get("alternatives"), "2");
        assert.ok(!input.href.includes(gcCode));
        return Response.json({
          code: "Ok",
          routes: [
            [
              [15, 55],
              [15, 68],
            ],
            [
              [15, 55],
              [17, 60],
              [15, 68],
            ],
          ].map((coordinates) => ({
            distance: 1500000,
            duration: 64000,
            geometry: { coordinates },
          })),
        });
      });
      const travel = new TravelSearchService(db, {
        snapshotForUser: async () => ({}),
      } as never);
      const result = await travel.search(one.id, {
        mode: "route",
        origin: "Start",
        destination: "End",
        originPlace: { label: "Start", latitude: 55, longitude: 15 },
        destinationPlace: { label: "End", latitude: 68, longitude: 15 },
        compare: true,
        radiusKm: 2,
        includeFound: false,
        mysteryCaches: [],
      });
      assert.equal(result.coverage?.matches, 1);
      assert.equal(result.alternatives[0]?.coverage?.matches, 0);
    } finally {
      await db.user.deleteMany({
        where: { id: { in: users.map((u) => u.id) } },
      });
      await db.cache.deleteMany({ where: { gcCode: { in: [gcCode, other] } } });
      await db.$disconnect();
    }
  },
);
