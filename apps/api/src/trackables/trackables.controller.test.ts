import assert from "node:assert/strict";
import test from "node:test";
import { TrackablesController } from "./trackables.controller";

function movement(id: string, loggedAt: string, sequence: number) {
  return {
    id,
    trackable: {
      id: "trackable-1",
      trackingCode: "TB123",
      name: "A traveller",
    },
    cache: null,
    gcCode: "GC123",
    cacheName: "Journey cache",
    logType: "VISITED",
    loggedAt: new Date(loggedAt),
    locationName: null,
    holderName: null,
    latitude: 56 + sequence / 100,
    longitude: 15 + sequence / 100,
    notes: null,
    raw: {},
    sequence,
  };
}

test("map keeps the newest window, preserves sequence totals, and reports truncation", async () => {
  let findManyInput: any;
  const rows = [
    movement("log-3", "2024-01-03T00:00:00.000Z", 3),
    movement("log-2", "2024-01-02T00:00:00.000Z", 2),
  ];
  const prisma = {
    trackableLog: {
      findMany: async (input: any) => {
        findManyInput = input;
        return rows;
      },
      groupBy: async () => [
        { trackableId: "trackable-1", _count: { _all: 3 } },
      ],
    },
  };
  const controller = new TrackablesController(prisma as any, {} as any);

  const result = await controller.map({ id: "user-1" } as any);

  assert.deepEqual(findManyInput.orderBy, [
    { loggedAt: "desc" },
    { id: "desc" },
  ]);
  assert.equal(result.total, 3);
  assert.equal(result.truncated, true);
  assert.deepEqual(
    result.points.map((point) => [
      point.id,
      point.sequence,
      point.sequenceTotal,
    ]),
    [
      ["log-2", 2, 3],
      ["log-3", 3, 3],
    ],
  );
  assert.equal(result.points[0]?.gcCode, "GC123");
  assert.equal(result.points[0]?.cacheName, "Journey cache");
});

test("history gates cache coordinate fallback on metadataTrusted and validates bounds", async () => {
  let findFirstInput: any;
  const prisma = {
    trackable: {
      findFirst: async (input: any) => {
        findFirstInput = input;
        return {
          id: "trackable-1",
          trackingCode: "TB123",
          name: "A traveller",
          state: "VISITED",
          lastSeenAt: null,
          distanceKm: null,
          logs: [
            {
              id: "log-untrusted-placeholder",
              logType: "VISITED",
              loggedAt: new Date("2024-01-01T00:00:00.000Z"),
              locationName: null,
              holderName: null,
              gcCode: "GC001",
              cacheName: null,
              latitude: null,
              longitude: null,
              notes: null,
              source: "IMPORT",
              raw: {},
              cache: {
                id: "cache-1",
                gcCode: "GC001",
                name: "GC001",
                latitude: 0,
                longitude: 0,
                metadataTrusted: false,
              },
            },
            {
              id: "log-trusted-fallback",
              logType: "VISITED",
              loggedAt: new Date("2024-01-02T00:00:00.000Z"),
              locationName: null,
              holderName: null,
              gcCode: "GC002",
              cacheName: null,
              latitude: null,
              longitude: null,
              notes: null,
              source: "IMPORT",
              raw: {},
              cache: {
                id: "cache-2",
                gcCode: "GC002",
                name: "Trusted Cache",
                latitude: 56.16,
                longitude: 15.58,
                metadataTrusted: true,
              },
            },
            {
              id: "log-invalid-bounds",
              logType: "VISITED",
              loggedAt: new Date("2024-01-03T00:00:00.000Z"),
              locationName: null,
              holderName: null,
              gcCode: "GC003",
              cacheName: null,
              latitude: 95,
              longitude: 15,
              notes: null,
              source: "IMPORT",
              raw: {},
              cache: null,
            },
            {
              id: "log-partial-coords",
              logType: "VISITED",
              loggedAt: new Date("2024-01-04T00:00:00.000Z"),
              locationName: null,
              holderName: null,
              gcCode: "GC004",
              cacheName: null,
              latitude: 56.1,
              longitude: null,
              notes: null,
              source: "IMPORT",
              raw: {},
              cache: {
                id: "cache-4",
                gcCode: "GC004",
                name: "Untrusted Partial",
                latitude: 0,
                longitude: 0,
                metadataTrusted: false,
              },
            },
          ],
        };
      },
    },
  };
  const controller = new TrackablesController(prisma as any, {} as any);

  const result = await controller.history({ id: "user-1" } as any, "trackable-1");

  assert.equal(findFirstInput.include.logs.include.cache.select.metadataTrusted, true);
  assert.deepEqual(
    result.logs.map((log) => ({
      id: log.id,
      latitude: log.latitude,
      longitude: log.longitude,
    })),
    [
      { id: "log-untrusted-placeholder", latitude: null, longitude: null },
      { id: "log-trusted-fallback", latitude: 56.16, longitude: 15.58 },
      { id: "log-invalid-bounds", latitude: null, longitude: null },
      { id: "log-partial-coords", latitude: null, longitude: null },
    ],
  );
});
