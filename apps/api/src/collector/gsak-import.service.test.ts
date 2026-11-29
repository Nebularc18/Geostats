import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException } from "@nestjs/common";
import { GsakImportService, gsakCsvRecords } from "./gsak-import.service";

test("gsakCsvRecords preserves quoted commas and multiline log text", () => {
  const rows = gsakCsvRecords('gcCode,text\r\nGC123,"Nice, easy\r\ncache"\r\n');
  assert.deepEqual(rows, [{ gccode: "GC123", text: "Nice, easy\r\ncache" }]);
});

test("gsakCsvRecords rejects empty and oversized batches", () => {
  assert.throws(() => gsakCsvRecords("gcCode\n"), BadRequestException);
  const rows = Array.from({ length: 501 }, (_, index) => `GC${index}`).join(
    "\n",
  );
  assert.throws(() => gsakCsvRecords(`gcCode\n${rows}\n`), /at most 500 rows/);
});

test("GSAK completion records the run in import history", async () => {
  const created: any[] = [];
  const tx = { import: { create: async (input: any) => created.push(input) } };
  const prisma = {
    $transaction: async (run: (client: any) => Promise<unknown>) => run(tx),
  };
  const stats = {
    buildSnapshotForUser: async (userId: string) => ({ userId }),
    replaceSnapshotForUser: async (
      userId: string,
      snapshot: unknown,
      client: unknown,
    ) => {
      assert.equal(userId, "user-1");
      assert.deepEqual(snapshot, { userId: "user-1" });
      assert.equal(client, tx);
    },
  };
  const service = new GsakImportService(prisma as any, stats as any);

  const result = await service.importBatch("user-1", "complete", undefined);

  assert.deepEqual(result, { completed: true });
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].data, {
    userId: "user-1",
    fileName: "GSAK database",
    fileType: "JSON",
    source: "GSAK",
    status: "COMPLETED",
    objectKey: created[0].data.objectKey,
  });
  assert.match(created[0].data.objectKey, /^gsak\/user-1\/\d+\.json$/);
});

test("trackable cache code pages return code-only journey placeholders", async () => {
  const queries: any[] = [];
  const prisma = {
    $queryRaw: async (query: any) => {
      queries.push(query);
      return queries.length === 1
        ? [{ count: 2n }]
        : [{ gcCode: "GC123" }, { gcCode: "GC456" }];
    },
  };
  const service = new GsakImportService(prisma as any, {} as any);

  const result = await service.trackableCacheCodes("user-1", "200", "500");

  assert.deepEqual(result, { total: 2, codes: "GC123,GC456" });
  assert.match(queries[0].sql, /trackable_logs/);
  assert.match(queries[0].sql, /upper\(trim\(c\.name\)\)/);
  assert.deepEqual(queries[0].values, ["user-1"]);
  assert.deepEqual(queries[1].values, ["user-1", 200, 500]);
});

test("admin GSAK code pages merge missing references across global sources", async () => {
  const prisma = {
    trackableLog: {
      findMany: async () => [{ gcCode: "gc123" }, { gcCode: "GC456" }],
    },
    mysteryWorkspace: {
      findMany: async () => [{ gcCode: "GC123" }, { gcCode: "GC789" }],
    },
    challengeChecker: {
      findMany: async () => [{ gcCode: "GC456" }, { gcCode: "not-a-cache" }],
    },
    cache: {
      findMany: async (input: any) => {
        if (input.where.metadataTrusted === false) return [];
        assert.deepEqual(input.where.gcCode.in, ["GC123", "GC456", "GC789"]);
        assert.equal(input.where.metadataTrusted, true);
        return [{ gcCode: "GC456" }];
      },
    },
  };
  const service = new GsakImportService(prisma as any, {} as any);

  assert.deepEqual(await service.adminMissingCacheCodes("0", "500"), {
    total: 2,
    codes: "GC123,GC789",
  });
});

test("admin GSAK code pages include neutral placeholders for trusted enrichment", async () => {
  const prisma = {
    trackableLog: { findMany: async () => [] },
    mysteryWorkspace: { findMany: async () => [{ gcCode: "GC123" }] },
    challengeChecker: { findMany: async () => [] },
    cache: {
      findMany: async (input: any) => {
        if (input.where.metadataTrusted === false) {
          return [{ gcCode: "GC123" }];
        }
        assert.deepEqual(input.where, {
          gcCode: { in: ["GC123"] },
          metadataTrusted: true,
        });
        return [];
      },
    },
  };
  const service = new GsakImportService(prisma as any, {} as any);

  assert.deepEqual(await service.adminMissingCacheCodes("0", "500"), {
    total: 1,
    codes: "GC123",
  });
});

test("admin GSAK code pages include personal-import placeholders without other references", async () => {
  const prisma = {
    trackableLog: { findMany: async () => [] },
    mysteryWorkspace: { findMany: async () => [] },
    challengeChecker: { findMany: async () => [] },
    cache: {
      findMany: async (input: any) => input.where.metadataTrusted === false
        ? [{ gcCode: "GCPRIVATE" }]
        : [],
    },
  };
  const service = new GsakImportService(prisma as any, {} as any);

  assert.deepEqual(await service.adminMissingCacheCodes("0", "500"), {
    total: 1,
    codes: "GCPRIVATE",
  });
});

test("admin GSAK cache batches create shared metadata without personal records", async () => {
  const actions: Array<[string, any]> = [];
  const tx = {
    cache: {
      upsert: async (input: any) => {
        actions.push(["cache", input]);
        return { id: "cache-1" };
      },
    },
    trackableLog: {
      updateMany: async (input: any) => {
        actions.push(["trackableLog", input]);
        return { count: 2 };
      },
    },
  };
  const prisma = {
    trackableLog: { findMany: async () => [{ gcCode: "GC123" }, { gcCode: "GCPRIV1" }, { gcCode: "GCUNKNOWN" }, { gcCode: "GCCORRECTED" }] },
    mysteryWorkspace: { findMany: async () => [] },
    challengeChecker: { findMany: async () => [] },
    cache: {
      findMany: async () => [],
    },
    $transaction: async (run: (client: any) => Promise<unknown>) => run(tx),
  };
  const service = new GsakImportService(prisma as any, {} as any);
  const csv = [
    "gcCode,name,cacheType,difficulty,terrain,size,latitude,longitude,country,region,county,hiddenDate,ownerName,foundDate,isFtf,isOwner,favoritePoints,elevationMeters,status,isPremium,correctedLatitude,correctedLongitude,hasCorrected,userNote,attributes",
    "GC123,Shared cache,Traditional Cache,2,2.5,Small,56.1,15.6,Sweden,Blekinge,Ronneby,2024-01-02,Owner,2024-01-03,1,1,7,42,Available,0,,,0,Private note,1:1",
    "GCPRIV1,Restricted cache,,,,,56.1,15.6,,,,,,,,,,Available,1,,,0",
    "GCUNKNOWN,Unknown access cache,,,,,56.1,15.6,,,,,,,,,,Available,,,,0",
    "GCCORRECTED,Corrected cache,,,,,56.1,15.6,,,,,,,,,,Available,0,,,1",
  ].join("\r\n");

  const result = await service.importAdminCacheBatch(csv);

  assert.deepEqual(result, { caches: 1, ignored: 3, linkedTrackableLogs: 2 });
  assert.deepEqual(
    actions.map(([name]) => name),
    ["cache", "trackableLog"],
  );
  assert.equal(actions[0][1].create.gcCode, "GC123");
  assert.equal(actions[0][1].create.name, "Shared cache");
  assert.equal(actions[0][1].create.metadataTrusted, true);
  assert.equal(actions[0][1].create.publicListingConfirmed, true);
  assert.equal(actions[0][1].update.name, "Shared cache");
  assert.equal(actions[0][1].update.metadataTrusted, true);
  assert.equal(actions[1][1].where.gcCode.mode, "insensitive");
});

test("GSAK cache batches upsert owned caches and corrected coordinates", async () => {
  const actions: Array<[string, any]> = [];
  const tx = {
    cache: {
      upsert: async (input: any) => {
        actions.push(["cache", input]);
        return { id: "cache-1" };
      },
    },
    userCacheData: {
      upsert: async (input: any) => actions.push(["userData", input]),
    },
    hide: { upsert: async (input: any) => actions.push(["hide", input]) },
    correctedCoordinate: {
      upsert: async (input: any) => actions.push(["correction", input]),
    },
  };
  const prisma = {
    cache: { findMany: async () => [] },
    $transaction: async (run: (client: any) => Promise<unknown>) => run(tx),
  };
  const service = new GsakImportService(prisma as any, {} as any);
  const csv = [
    "gcCode,name,cacheType,difficulty,terrain,size,latitude,longitude,country,region,county,hiddenDate,ownerName,foundDate,isFtf,isOwner,favoritePoints,elevationMeters,status,isPremium,correctedLatitude,correctedLongitude,hasCorrected,userNote,attributes",
    'GC123,"Owned, cache",Traditional Cache,2,2.5,Small,56.1,15.6,Sweden,Blekinge,Ronneby,2024-01-02,Owner,,0,1,7,42,Available,0,56.2,15.7,1,"Solved note",1:1|2:0',
  ].join("\r\n");

  const result = await service.importBatch("user-1", "caches", csv);

  assert.deepEqual(result, { caches: 1, hides: 1, corrections: 1 });
  assert.deepEqual(
    actions.map(([name]) => name),
    ["cache", "userData", "hide", "correction"],
  );
  assert.equal(actions[0][1].create.gcCode, "GC123");
  assert.equal(actions[0][1].create.name, "GC123");
  assert.equal(actions[0][1].create.latitude, 0);
  assert.equal(actions[0][1].create.longitude, 0);
  assert.equal(actions[0][1].create.metadataTrusted, false);
  assert.deepEqual(actions[0][1].update, {});
  assert.deepEqual(actions[0][1].where, { gcCode: "GC123" });
  assert.equal("userId" in actions[0][1].create, false);
  assert.equal("raw" in actions[0][1].create, false);
  assert.equal(actions[1][1].create.userId, "user-1");
  assert.equal(actions[1][1].create.raw.ele, "42");
  assert.deepEqual(
    actions[1][1].create.raw["groundspeak:cache"]["groundspeak:attributes"][
      "groundspeak:attribute"
    ],
    [
      { id: "1", inc: "1" },
      { id: "2", inc: "0" },
    ],
  );
});

test("personal GSAK cache batches keep type names private", async () => {
  const actions: Array<[string, any]> = [];
  const tx = {
    cache: {
      upsert: async (input: any) => {
        actions.push(["cache", input]);
        return { id: "cache-1", metadataTrusted: true };
      },
    },
    userCacheData: {
      upsert: async (input: any) => actions.push(["userData", input]),
    },
    hide: { upsert: async (input: any) => actions.push(["hide", input]) },
    correctedCoordinate: {
      upsert: async (input: any) => actions.push(["correction", input]),
    },
  };
  const prisma = {
    cache: { findMany: async () => [] },
    $transaction: async (run: (client: any) => Promise<unknown>) => run(tx),
  };
  const service = new GsakImportService(prisma as any, {} as any);
  const csv = [
    "gcCode,name,cacheType,difficulty,terrain,size,latitude,longitude,country,region,county,hiddenDate,ownerName,foundDate,isFtf,isOwner,favoritePoints,elevationMeters,status,isPremium,correctedLatitude,correctedLongitude,hasCorrected,userNote,attributes",
    "GC123,Mystery cache,Mystery,2,2.5,Small,56.1,15.6,Sweden,Blekinge,Ronneby,2024-01-02,Owner,2024-01-03,0,0,7,42,Available,0,,,0,,",
  ].join("\r\n");

  const result = await service.importBatch("user-1", "caches", csv);

  assert.deepEqual(result, { caches: 1, hides: 0, corrections: 0 });
  assert.equal(actions[0][1].create.cacheType, undefined);
  assert.equal(actions[1][1].create.raw["groundspeak:cache"]["groundspeak:type"], "Mystery");
});

for (const metadataTrusted of [false, true]) {
  test(`personal GSAK batches preserve shared metadata (trusted=${metadataTrusted})`, async () => {
    const shared = { id: "cache-1", gcCode: "GC123", name: "Existing metadata", metadataTrusted, userData: [] };
    let privateInput: any;
    const tx = {
      cache: {
        upsert: async (input: any) => {
          assert.deepEqual(input, {
            where: { gcCode: "GC123" },
            create: { gcCode: "GC123", name: "GC123", latitude: 0, longitude: 0, metadataTrusted: false },
            update: {}
          });
          return shared;
        },
        updateMany: async () => { throw new Error("Personal import must not modify shared metadata"); }
      },
      userCacheData: { upsert: async (input: any) => { privateInput = input; } },
      hide: { upsert: async () => ({}) },
      correctedCoordinate: { upsert: async () => ({}) }
    };
    const prisma = {
      cache: { findMany: async () => [shared] },
      $transaction: async (run: (client: any) => Promise<unknown>) => run(tx)
    };
    const service = new GsakImportService(prisma as any, {} as any);
    await service.importBatch("attacker", "caches", "gcCode,name,cacheType,difficulty,terrain,size,latitude,longitude\r\nGC123,Attacker metadata,Traditional Cache,2,2.5,Small,56.1,15.6");
    assert.equal(shared.name, "Existing metadata");
    assert.equal(shared.metadataTrusted, metadataTrusted);
    assert.deepEqual(privateInput.where, { userId_cacheId: { userId: "attacker", cacheId: shared.id } });
    assert.equal(privateInput.create.raw.desc, "Attacker metadata");
    assert.equal(privateInput.create.raw.lat, "56.1");
  });
}

test("GSAK log batches merge owned logs and preserve manual FTF choices", async () => {
  const updates: any[] = [];
  const existingFind = { id: "find-1", isFtfManual: true, isFtf: false };
  const tx = {
    $queryRaw: async (query: any) => {
      assert.match(query.sql, /FOR UPDATE/);
      assert.deepEqual(query.values, ["hide-1", "user-1"]);
      return [{ id: "hide-1", receivedLogsRaw: null }];
    },
    find: {
      findFirst: async () => existingFind,
      update: async (input: any) => updates.push(["find", input]),
    },
    hide: {
      update: async (input: any) => updates.push(["hide", input]),
    },
  };
  const prisma = {
    cache: {
      findMany: async (input: any) => {
        assert.deepEqual(input.where.userData, { some: { userId: "user-1" } });
        return [
          {
            id: "cache-1",
            gcCode: "GC123",
            userData: [{ raw: { "gsak:wptExtension": { "gsak:FTF": true } } }],
          },
        ];
      },
    },
    hide: {
      findMany: async () => [{ id: "hide-1", cache: { gcCode: "GC123" } }],
    },
    geocachingProfile: {
      findUnique: async () => ({ ftfDetectionTerms: ["FTF"] }),
    },
    $transaction: async (run: (client: any) => Promise<unknown>) => run(tx),
  };
  const service = new GsakImportService(prisma as any, {} as any);
  const csv = [
    "gcCode,logId,type,finder,date,time,latitude,longitude,ownerId,isOwnLog,text,cacheIsOwned",
    "GC123,99,Found it,Owner,2024-01-02,13:14:15,,,42,1,First!,1",
  ].join("\r\n");

  const result = await service.importBatch("user-1", "logs", csv);

  assert.deepEqual(result, { logs: 1, finds: 1, receivedLogs: 1 });
  assert.equal("isFtf" in updates[0][1].data, false);
  assert.equal(updates[1][1].data.receivedLogCount, 1);
  assert.equal(
    updates[1][1].data.receivedLogsRaw["groundspeak:cache"]["groundspeak:logs"][
      "groundspeak:log"
    ][0]["geostats:log_id"],
    "99",
  );
});

test("GSAK owned log lookup returns only requested IDs stored on the user's matching hides", async () => {
  const prisma = {
    hide: {
      findMany: async (input: any) => {
        assert.deepEqual(input.where, {
          userId: "user-1",
          cache: { gcCode: { in: ["GC123", "GC456", "GC789"] } },
        });
        return [
          {
            cache: { gcCode: "GC123" },
            receivedLogsRaw: {
              "groundspeak:cache": {
                "groundspeak:logs": {
                  "groundspeak:log": [
                    { "geostats:log_id": "9007199254740993" },
                    { id: 100 },
                    { id: 100 },
                    { id: 101 },
                    { id: 0 },
                    { "groundspeak:text": "No log ID" },
                  ],
                },
              },
            },
          },
          {
            cache: { gcCode: "GC456" },
            receivedLogsRaw: { cache: { logs: { log: { LogID: "102" } } } },
          },
        ];
      },
    },
  };
  const service = new GsakImportService(prisma as any, {} as any);
  const csv = [
    "gcCode,logId",
    "gc123,9007199254740993",
    "GC123,100",
    "GC123,0",
    "GC123,",
    "GC456,101",
    "GC456,102",
    "GC789,100",
  ].join("\r\n");

  assert.deepEqual(await service.importBatch("user-1", "known-owned-logs", csv), {
    knownLogIds: "GC123:9007199254740993,GC123:100,GC456:102",
  });
});

test("concurrent GSAK log batches serialize received-log merges", async () => {
  let storedRaw: any = null;
  let lockTail = Promise.resolve();
  const prisma = {
    cache: {
      findMany: async () => [
        { id: "cache-1", gcCode: "GC123", userData: [{ raw: {} }] },
      ],
    },
    hide: {
      findMany: async () => [{ id: "hide-1", cache: { gcCode: "GC123" } }],
    },
    geocachingProfile: { findUnique: async () => null },
    $transaction: async (run: (client: any) => Promise<unknown>) => {
      const previousLock = lockTail;
      let releaseLock!: () => void;
      lockTail = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      let locked = false;
      const tx = {
        $queryRaw: async () => {
          await previousLock;
          locked = true;
          return [{ id: "hide-1", receivedLogsRaw: storedRaw }];
        },
        hide: {
          update: async (input: any) => {
            assert.equal(locked, true);
            await new Promise((resolve) => setImmediate(resolve));
            storedRaw = input.data.receivedLogsRaw;
          },
        },
      };
      try {
        return await run(tx);
      } finally {
        releaseLock();
      }
    },
  };
  const service = new GsakImportService(prisma as any, {} as any);
  const csv = (logId: string) =>
    [
      "gcCode,logId,type,finder,date,time,latitude,longitude,ownerId,isOwnLog,text,cacheIsOwned",
      `GC123,${logId},Found it,Visitor,2024-01-02,13:14:15,,,42,0,Log ${logId},1`,
    ].join("\r\n");

  const results = await Promise.all([
    service.importBatch("user-1", "logs", csv("100")),
    service.importBatch("user-1", "logs", csv("101")),
  ]);

  assert.deepEqual(
    results.map((result) => (result as { receivedLogs: number }).receivedLogs),
    [1, 1],
  );
  const logs =
    storedRaw["groundspeak:cache"]["groundspeak:logs"]["groundspeak:log"];
  assert.deepEqual(logs.map((log: any) => log["geostats:log_id"]).sort(), [
    "100",
    "101",
  ]);
});

test("GSAK log batches merge a single adjacent-day GPX find instead of duplicating it", async () => {
  const actions: Array<[string, any]> = [];
  const adjacentFind = { id: "find-gpx", isFtfManual: false, isFtf: false };
  const tx = {
    find: {
      findFirst: async () => null,
      findMany: async (input: any) => {
        actions.push(["findMany", input]);
        return [adjacentFind];
      },
      update: async (input: any) => actions.push(["update", input]),
      create: async (input: any) => actions.push(["create", input]),
    },
  };
  const prisma = {
    cache: {
      findMany: async () => [{ id: "cache-1", gcCode: "GC123", raw: {} }],
    },
    hide: { findMany: async () => [] },
    geocachingProfile: {
      findUnique: async () => ({ ftfDetectionTerms: ["FTF"] }),
    },
    $transaction: async (run: (client: any) => Promise<unknown>) => run(tx),
  };
  const service = new GsakImportService(prisma as any, {} as any);
  const csv = [
    "gcCode,logId,type,finder,date,time,latitude,longitude,ownerId,isOwnLog,text,cacheIsOwned",
    "GC123,99,Found it,Owner,2024-01-02,13:14:15,,,42,1,Found it,0",
  ].join("\r\n");

  const result = await service.importBatch("user-1", "logs", csv);

  assert.deepEqual(result, { logs: 1, finds: 1, receivedLogs: 0 });
  assert.equal(
    actions.some(([name]) => name === "create"),
    false,
  );
  assert.equal(actions[0][0], "findMany");
  assert.equal(actions[0][1].where.importedFrom.not, "GSAK");
  assert.equal(
    actions[0][1].where.foundDate.gte.toISOString(),
    "2024-01-01T00:00:00.000Z",
  );
  assert.equal(
    actions[0][1].where.foundDate.lte.toISOString(),
    "2024-01-03T00:00:00.000Z",
  );
  assert.equal(actions[1][0], "update");
  assert.equal(actions[1][1].where.id, "find-gpx");
  assert.equal(
    actions[1][1].data.foundDate.toISOString(),
    "2024-01-02T00:00:00.000Z",
  );
  assert.equal(
    actions[1][1].data.foundAt.toISOString(),
    "2024-01-02T13:14:15.000Z",
  );
});

test("GSAK log batches do not guess when multiple adjacent imported finds exist", async () => {
  const actions: Array<[string, any]> = [];
  const tx = {
    find: {
      findFirst: async () => null,
      findMany: async () => [
        { id: "find-1", isFtfManual: false },
        { id: "find-2", isFtfManual: false },
      ],
      update: async (input: any) => actions.push(["update", input]),
      create: async (input: any) => actions.push(["create", input]),
    },
  };
  const prisma = {
    cache: {
      findMany: async () => [{ id: "cache-1", gcCode: "GC123", raw: {} }],
    },
    hide: { findMany: async () => [] },
    geocachingProfile: { findUnique: async () => null },
    $transaction: async (run: (client: any) => Promise<unknown>) => run(tx),
  };
  const service = new GsakImportService(prisma as any, {} as any);
  const csv = [
    "gcCode,logId,type,finder,date,time,latitude,longitude,ownerId,isOwnLog,text,cacheIsOwned",
    "GC123,99,Found it,Owner,2024-01-02,13:14:15,,,42,1,Found it,0",
  ].join("\r\n");

  await service.importBatch("user-1", "logs", csv);

  assert.equal(
    actions.some(([name]) => name === "update"),
    false,
  );
  assert.equal(actions.filter(([name]) => name === "create").length, 1);
});

test("normal GSAK imports preserve established shared metadata", async () => {
  const tx = {
    cache: {
      upsert: async ({ create, update }: any) => {
        assert.equal(create.country, undefined);
        assert.equal(create.metadataTrusted, false);
        assert.deepEqual(update, {});
        return { id: "cache-1", metadataTrusted: true };
      },
      updateMany: async () => assert.fail("Established metadata must not be overwritten")
    },
    userCacheData: { upsert: async ({ create }: any) => {
      assert.equal(create.userId, "user-1");
      assert.equal(create.raw.geostatsMetadata.country, "Sweden");
      assert.equal(create.raw.geostatsMetadata.name, "Imported name");
      return {};
    } }
  };
  const service = new GsakImportService({
    cache: { findMany: async () => [] },
    $transaction: async (run: any) => run(tx)
  } as any, {} as any);
  await service.importBatch("user-1", "caches",
    "gcCode,name,latitude,longitude,country\nGC123,Imported name,56.1,15.6,Sweden");
});
