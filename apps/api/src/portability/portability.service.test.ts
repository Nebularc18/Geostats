import { PayloadTooLargeException } from "@nestjs/common";
import assert from "node:assert/strict";
import test from "node:test";
import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lastValueFrom, of, Subject } from "rxjs";
import {
  MAX_PORTABLE_ARCHIVE_RECORDS,
  parsePortableArchive,
  PortabilityService,
} from "./portability.service";
import {
  portabilityMaxBytes,
  PortabilityController,
} from "./portability.controller";
import {
  PortabilityUploadAdmissionInterceptor,
} from "./portability-upload.interceptor";

const user = {
  id: "user-1",
  username: "alice",
  email: "alice@example.com",
};

function uploadContext(userId: string) {
  const request = { user: { id: userId }, portabilityUploadDirectory: undefined as string | undefined };
  return {
    request,
    context: {
      switchToHttp: () => ({ getRequest: () => request }),
    } as any,
  };
}

function archive(overrides: Record<string, unknown> = {}) {
  return Buffer.from(
    JSON.stringify({
      format: "geostats-portable-data",
      version: 1,
      exportedAt: "2026-08-12T00:00:00.000Z",
      account: {
        username: "alice",
        email: "alice@example.com",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      data: {
        profile: null,
        caches: [],
        finds: [],
        hides: [],
        correctedCoordinates: [],
        ownerFinderCountryStats: [],
        statSnapshots: [],
        mysteryWorkspaces: [],
      },
      ...overrides,
    }),
  );
}

test("portable parser accepts the current documented format", () => {
  const parsed = parsePortableArchive(archive());
  assert.equal(parsed.format, "geostats-portable-data");
  assert.equal(parsed.version, 1);
  assert.deepEqual(parsed.data.finds, []);
});

test("portable parser accepts records spread across data arrays within the aggregate budget", () => {
  const parsed = parsePortableArchive(archive({
    data: {
      profile: null,
      caches: [{}],
      finds: [{}],
      hides: [],
      correctedCoordinates: [{}],
      ownerFinderCountryStats: [],
      statSnapshots: [],
      mysteryWorkspaces: [],
      trackables: [{}],
      trackableLogs: [{}],
    },
  }));

  assert.equal(parsed.data.caches.length, 1);
  assert.equal(parsed.data.finds.length, 1);
  assert.equal(parsed.data.correctedCoordinates.length, 1);
  assert.equal(parsed.data.trackables.length, 1);
  assert.equal(parsed.data.trackableLogs.length, 1);
});

test("portable parser rejects the cumulative record count before mapping entries", () => {
  const firstHalf = Math.floor(MAX_PORTABLE_ARCHIVE_RECORDS / 2);
  assert.throws(
    () => parsePortableArchive(archive({
      data: {
        profile: null,
        caches: Array(firstHalf).fill(null),
        finds: Array(MAX_PORTABLE_ARCHIVE_RECORDS - firstHalf + 1).fill(null),
        hides: [],
        correctedCoordinates: [],
        ownerFinderCountryStats: [],
        statSnapshots: [],
        mysteryWorkspaces: [],
      },
    })),
    new RegExp(`more than ${MAX_PORTABLE_ARCHIVE_RECORDS} records across data arrays`),
  );
});

test("portable parser rejects files from an unknown format", () => {
  assert.throws(
    () => parsePortableArchive(archive({ format: "some-other-app" })),
    BadRequestException,
  );
});

test("portable parser rejects future versions instead of partially importing them", () => {
  assert.throws(
    () => parsePortableArchive(archive({ version: 3 })),
    /Unsupported Geostats export version/,
  );
});

test("portable parser rejects malformed JSON", () => {
  assert.throws(
    () => parsePortableArchive(Buffer.from("not json")),
    /not valid JSON/,
  );
});

function archiveWithCache(gcCode = "GCPOISON") {
  return archive({
    data: {
      profile: null,
      caches: [
        {
          gcCode,
          name: "Archive controlled name",
          cacheType: "Traditional Cache",
          difficulty: 1,
          terrain: 1,
          size: "Micro",
          latitude: 0,
          longitude: 0,
          country: "Nowhere",
          region: "Poisoned",
          county: null,
          hiddenDate: null,
          ownerName: "Attacker",
          raw: { attackerControlled: true },
        },
      ],
      finds: [],
      hides: [],
      correctedCoordinates: [],
      ownerFinderCountryStats: [],
      statSnapshots: [],
      mysteryWorkspaces: [],
    },
  });
}

function importTransaction(
  storedCaches: Array<{ id: string; gcCode: string }>,
  cacheWrites: any[] = [],
  importWrites: any[] = [],
  userCacheWrites: any[] = [],
) {
  return {
    geocachingProfile: { upsert: async () => undefined },
    cache: {
      createMany: async (input: any) => {
        cacheWrites.push(input);
      },
      findMany: async (input: any) => {
        assert.equal(input.where.userId, undefined);
        return storedCaches;
      },
    },
    userCacheData: {
      upsert: async (input: any) => {
        userCacheWrites.push(input);
      },
    },
    find: {
      deleteMany: async () => undefined,
      createMany: async () => undefined,
    },
    hide: {
      deleteMany: async () => undefined,
      createMany: async () => undefined,
    },
    correctedCoordinate: {
      deleteMany: async () => undefined,
      createMany: async () => undefined,
    },
    ownerFinderCountryStat: {
      deleteMany: async () => undefined,
      createMany: async () => undefined,
    },
    statSnapshot: {
      deleteMany: async () => undefined,
      createMany: async () => undefined,
    },
    mysteryWorkspace: { upsert: async () => undefined },
    mysteryWorkspaceDeletion: { deleteMany: async () => undefined },
    import: {
      create: async (input: any) => {
        importWrites.push(input);
      },
    },
  };
}

test("restoring a supported archive invalidates cached statistics without storing its snapshot", async () => {
  const transaction = importTransaction([]);
  let invalidations = 0;
  transaction.statSnapshot.deleteMany = async (input?: unknown) => {
    assert.deepEqual(input, { where: { userId: user.id } });
    invalidations += 1;
    return undefined;
  };
  transaction.statSnapshot.createMany = async () => assert.fail("Archive snapshots must be rebuilt from source records");
  const service = new PortabilityService({
    $transaction: async (callback: (tx: typeof transaction) => unknown) => callback(transaction),
  } as any, {} as any);
  const input = JSON.parse(archive().toString("utf8"));
  input.data.statSnapshots = [{ statsJson: { totalFinds: 12 }, generatedAt: "2026-08-12T00:00:00.000Z" }];

  assert.equal((await service.importData(user, JSON.stringify(input))).imported.finds, 0);
  const newerArchive = { ...input, version: 2, data: { ...input.data, travelPlans: [], challengeCheckers: [] } };
  assert.equal((await service.importData(user, JSON.stringify(newerArchive))).imported.finds, 0);
  assert.equal(invalidations, 2);
});

test("import creates global cache metadata and keeps raw data inside the authenticated user's scope", async () => {
  const cacheWrites: any[] = [];
  const userCacheWrites: any[] = [];
  const tx = importTransaction(
    [{ id: "user-cache-1", gcCode: "GCPOISON" }],
    cacheWrites,
    [],
    userCacheWrites,
  );
  const prisma = {
    $transaction: async (callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
  };
  const service = new PortabilityService(prisma as any, {} as any);

  await service.importData(user, archiveWithCache());

  assert.equal(cacheWrites.length, 1);
  assert.equal(cacheWrites[0].data[0].userId, undefined);
  assert.equal(cacheWrites[0].data[0].gcCode, "GCPOISON");
  assert.equal(cacheWrites[0].data[0].name, "GCPOISON");
  assert.equal(cacheWrites[0].data[0].latitude, 0);
  assert.equal(cacheWrites[0].data[0].longitude, 0);
  assert.equal(cacheWrites[0].data[0].metadataTrusted, false);
  assert.equal(userCacheWrites.length, 1);
  assert.equal(userCacheWrites[0].create.userId, user.id);
  assert.equal(userCacheWrites[0].create.cacheId, "user-cache-1");
  assert.equal(userCacheWrites[0].create.raw.attackerControlled, true);
  assert.equal(userCacheWrites[0].create.raw.geostatsMetadata.name, "Archive controlled name");
});

test("restore preserves validated private cache metadata alongside neutral exported catalog fields", async () => {
  const userCacheWrites: any[] = [];
  const cacheWrites: any[] = [];
  const tx = importTransaction([{ id: "private-cache", gcCode: "GCPOISON" }], cacheWrites, [], userCacheWrites);
  const service = new PortabilityService({ $transaction: async (callback: any) => callback(tx) } as any, {} as any);
  const input = JSON.parse(archiveWithCache().toString());
  const row = input.data.caches[0];
  Object.assign(row, { name: "GCPOISON", latitude: 0, longitude: 0, country: null, region: null, ownerName: null });
  row.raw = { geostatsMetadata: {
    name: "Private imported name", latitude: 59.3, longitude: 18.1, country: "Sweden", region: "Stockholm",
    ownerName: "Owner", hiddenDate: "2025-04-03T00:00:00.000Z", metadataTrusted: true, id: "other-cache"
  } } as any;
  await service.importData(user, JSON.stringify(input));
  const restored = userCacheWrites[0].create.raw.geostatsMetadata;
  assert.equal(restored.name, "Private imported name");
  assert.equal(restored.latitude, 59.3);
  assert.equal(restored.longitude, 18.1);
  assert.equal(restored.country, "Sweden");
  assert.equal(restored.region, "Stockholm");
  assert.equal(restored.hiddenDate, "2025-04-03T00:00:00.000Z");
  assert.equal(restored.ownerNameNormalized, "owner");
  assert.equal(restored.metadataTrusted, undefined);
  assert.equal(restored.id, undefined);
  assert.equal(cacheWrites[0].data[0].name, "GCPOISON");
  assert.equal(cacheWrites[0].data[0].latitude, 0);
  assert.equal(cacheWrites[0].data[0].metadataTrusted, false);
});

test("portable elevation rejects overflowing and malformed values before any transaction", async () => {
  const service = new PortabilityService({
    $transaction: async () => assert.fail("invalid elevation must be rejected before writes"),
  } as any, {} as any);
  for (const ele of ["9".repeat(400), { text: "9".repeat(400) }, "Infinity", "NaN", 10_001, -12_001, true, [], {}, "", "   "]) {
    const input = JSON.parse(archiveWithCache().toString());
    input.data.caches[0].raw = { ele };
    await assert.rejects(service.importData(user, JSON.stringify(input)), /finite elevation/);
  }
});

test("portable elevation preserves ordinary numbers and XML text wrappers in user-scoped raw", async () => {
  for (const [ele, expected] of [[8848.86, 8848.86], ["-430.5", -430.5], [{ text: " 125.25 ", unit: "m" }, { text: 125.25, unit: "m" }], ["1e3", 1000], [null, null]]) {
    const userCacheWrites: any[] = [];
    const tx = importTransaction([{ id: "user-cache-1", gcCode: "GCPOISON" }], [], [], userCacheWrites);
    const service = new PortabilityService({ $transaction: async (callback: any) => callback(tx) } as any, {} as any);
    const input = JSON.parse(archiveWithCache().toString());
    input.data.caches[0].raw = { ele, other: "preserved" };
    await service.importData(user, JSON.stringify(input));
    assert.deepEqual(userCacheWrites[0].create.raw.ele, expected);
    assert.equal(userCacheWrites[0].create.raw.other, "preserved");
    assert.equal(userCacheWrites[0].create.userId, user.id);
  }
});

test("import can attach portable records to cache metadata already owned by the user", async () => {
  const importWrites: any[] = [];
  const tx = importTransaction([
    { id: "trusted-cache-1", gcCode: "GCTRUSTED" },
  ], [], importWrites);
  const prisma = {
    $transaction: async (callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
  };
  const service = new PortabilityService(prisma as any, {} as any);

  assert.deepEqual(
    await service.importData(user, archiveWithCache("GCTRUSTED"), "old-server.json"),
    {
      imported: {
        caches: 1,
        finds: 0,
        hides: 0,
        correctedCoordinates: 0,
        mysteryWorkspaces: 0,
      },
    },
  );
  assert.equal(importWrites.length, 1);
  assert.deepEqual(
    {
      fileName: importWrites[0].data.fileName,
      fileType: importWrites[0].data.fileType,
      source: importWrites[0].data.source,
      status: importWrites[0].data.status,
    },
    {
      fileName: "old-server.json",
      fileType: "JSON",
      source: "GEOSTATS_EXPORT",
      status: "COMPLETED",
    },
  );
});

test("archive limits are hard-clamped and imports are serialized per API process", async () => {
  const previousLimit = process.env.PORTABILITY_MAX_BYTES;
  process.env.PORTABILITY_MAX_BYTES = String(250 * 1024 * 1024);
  assert.equal(portabilityMaxBytes(), 50 * 1024 * 1024);
  if (previousLimit === undefined) delete process.env.PORTABILITY_MAX_BYTES;
  else process.env.PORTABILITY_MAX_BYTES = previousLimit;

  const directory = await mkdtemp(join(tmpdir(), "geostats-portability-test-"));
  const path = join(directory, "archive.json");
  await writeFile(path, archive());
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const service = new PortabilityService({} as any, {} as any);
  (service as any).importData = async () => {
    await gate;
    return { imported: {} };
  };
  try {
    const first = service.importFile(user, path);
    await assert.rejects(service.importFile(user, path), /already in progress/);
    release();
    await first;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("portability upload admission is per user", async () => {
  const interceptor = new PortabilityUploadAdmissionInterceptor();
  const firstContext = uploadContext("user-1");
  const firstUpload = new Subject<string>();
  const firstResult = lastValueFrom(
    interceptor.intercept(firstContext.context, {
      handle: () => firstUpload,
    }),
  );
  let rejectedUploadStarted = false;

  assert.throws(
    () =>
      interceptor.intercept(uploadContext("user-1").context, {
        handle: () => {
          rejectedUploadStarted = true;
          return of("should not run");
        },
      }),
    ServiceUnavailableException,
  );
  assert.equal(rejectedUploadStarted, false);
  assert.equal(
    await lastValueFrom(
      interceptor.intercept(uploadContext("user-2").context, {
        handle: () => of("different user upload"),
      }),
    ),
    "different user upload",
  );

  firstUpload.next("imported");
  firstUpload.complete();
  assert.equal(await firstResult, "imported");
  assert.equal(
    await lastValueFrom(
      interceptor.intercept(uploadContext("user-1").context, { handle: () => of("next upload") }),
    ),
    "next upload",
  );
});

test("portability upload artifacts are removed when an inner interceptor fails", async () => {
  const interceptor = new PortabilityUploadAdmissionInterceptor();
  const upload = uploadContext("user-1");
  const inner = new Subject<string>();
  const result = lastValueFrom(
    interceptor.intercept(upload.context, { handle: () => inner }),
  );
  const directory = upload.request.portabilityUploadDirectory!;
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "partial-upload.json"), archive());

  inner.error(new Error("upload rejected"));
  await assert.rejects(result, /upload rejected/);
  await assert.rejects(access(directory), /ENOENT/);
  assert.equal(
    await lastValueFrom(
      interceptor.intercept(uploadContext("user-1").context, {
        handle: () => of("upload after rejection"),
      }),
    ),
    "upload after rejection",
  );
});

test("portability upload cleanup does not remove another user's artifacts", async () => {
  const interceptor = new PortabilityUploadAdmissionInterceptor();
  const first = uploadContext("user-1");
  const second = uploadContext("user-2");
  const firstInner = new Subject<string>();
  const secondInner = new Subject<string>();
  const firstResult = lastValueFrom(interceptor.intercept(first.context, { handle: () => firstInner }));
  const secondResult = lastValueFrom(interceptor.intercept(second.context, { handle: () => secondInner }));
  const firstFile = join(first.request.portabilityUploadDirectory!, "first.json");
  const secondDirectory = second.request.portabilityUploadDirectory!;
  await mkdir(first.request.portabilityUploadDirectory!, { recursive: true });
  await mkdir(secondDirectory, { recursive: true });
  await writeFile(firstFile, archive());
  await writeFile(join(secondDirectory, "second.json"), archive());

  secondInner.next("second complete");
  secondInner.complete();
  assert.equal(await secondResult, "second complete");
  await access(firstFile);
  await assert.rejects(access(secondDirectory), /ENOENT/);

  firstInner.next("first complete");
  firstInner.complete();
  assert.equal(await firstResult, "first complete");
});

test("portability uploads remain available when temporary cleanup fails", async () => {
  class CleanupFailureInterceptor extends PortabilityUploadAdmissionInterceptor {
    protected override cleanupUploadDirectory(_directory: string) {
      return Promise.reject(new Error("temporary filesystem error"));
    }
  }

  const interceptor = new CleanupFailureInterceptor();
  (interceptor as any).logger.error = () => undefined;

  assert.equal(
    await lastValueFrom(
      interceptor.intercept(uploadContext("user-1").context, { handle: () => of("first upload") }),
    ),
    "first upload",
  );
  assert.equal(
    await lastValueFrom(
      interceptor.intercept(uploadContext("user-1").context, { handle: () => of("next upload") }),
    ),
    "next upload",
  );
});

test("controller removes a spooled archive even when import fails", async () => {
  const directory = await mkdtemp(join(tmpdir(), "geostats-portability-test-"));
  const path = join(directory, "archive.json");
  await writeFile(path, archive());
  const controller = new PortabilityController({
    importFile: async () => {
      throw new BadRequestException("invalid archive");
    },
  } as any);
  try {
    await assert.rejects(
      controller.importData(user, { path } as Express.Multer.File),
      /invalid archive/,
    );
    await assert.rejects(readFile(path), /ENOENT/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("export includes every portable user data category and excludes server secrets", async () => {
  const createdAt = new Date("2026-01-01T00:00:00.000Z");
  const foundAt = new Date("2026-02-03T12:30:00.000Z");
  const foundDate = new Date("2026-02-03T00:00:00.000Z");
  const placedAt = new Date("2025-05-06T00:00:00.000Z");
  const generatedAt = new Date("2026-08-01T08:00:00.000Z");
  const workspaceUpdatedAt = new Date("2026-08-02T09:00:00.000Z");
  const cache = {
    id: "cache-1",
    gcCode: "GC12345",
    name: "Forest puzzle",
    cacheType: "Mystery Cache",
    difficulty: 4.5,
    terrain: 2.5,
    size: "Regular",
    latitude: 57.123456,
    longitude: 14.654321,
    country: "Sweden",
    region: "Jönköping",
    county: "Jönköping",
    hiddenDate: placedAt,
    ownerName: "CacheOwner",
    userData: [{ raw: { groundspeak: { favoritePoints: 17 } } }],
    createdAt,
    updatedAt: createdAt,
  };
  const secondCache = {
    ...cache,
    id: "cache-2",
    gcCode: "GC99999",
    name: "Corrected cache",
  };
  const prisma = {
    challengeChecker: {
      findMany: async () => [{
        id: "checker-1", portableId: null, name: "Find one", gcCode: "GC12345",
        description: null, rules: [{ type: "TOTAL_FINDS", minimum: 1 }]
      }],
    },
    travelPlan: { findMany: async () => [] },
    user: {
      findUniqueOrThrow: async () => ({
        ...user,
        createdAt,
        passwordHash: "must-not-export-password-hash",
      }),
    },
    geocachingProfile: {
      findUnique: async () => ({
        id: "profile-1",
        userId: user.id,
        gcUsername: "AliceGC",
        homeLatitude: 57.7,
        homeLongitude: 14.2,
        timeZone: "Europe/Stockholm",
        ftfDetectionTerms: ["FTF", "first to find"],
        createdAt,
        updatedAt: createdAt,
      }),
    },
    find: {
      findMany: async () => [
        {
          id: "find-1",
          userId: user.id,
          cacheId: cache.id,
          importId: "import-1",
          foundAt,
          foundDate,
          logText: "Found after solving the cipher",
          isFtf: true,
          isFtfManual: true,
          importedFrom: "MY_FINDS_GPX",
          createdAt,
          updatedAt: createdAt,
          cache,
        },
      ],
    },
    hide: {
      findMany: async () => [
        {
          id: "hide-1",
          userId: user.id,
          cacheId: cache.id,
          importId: "import-2",
          placedAt,
          receivedLogCount: 2,
          receivedLogsRaw: { logs: [{ finder: "Bob", text: "TFTC" }] },
          createdAt,
          updatedAt: createdAt,
          cache,
        },
      ],
    },
    correctedCoordinate: {
      findMany: async () => [
        {
          id: "coordinate-1",
          userId: user.id,
          cacheId: secondCache.id,
          latitude: 57.765432,
          longitude: 14.234567,
          note: "Final coordinates",
          createdAt,
          updatedAt: createdAt,
          cache: secondCache,
        },
      ],
    },
    ownerFinderCountryStat: {
      findMany: async () => [
        { id: "country-1", userId: user.id, country: "Sweden", count: 12 },
      ],
    },
    statSnapshot: {
      findMany: async ({ where }: any) => {
        assert.deepEqual(where, { userId: user.id, serverGenerated: true });
        return [{ id: "snapshot-1", userId: user.id, statsJson: { finds: 42 }, generatedAt }];
      },
    },
    mysteryWorkspace: {
      findMany: async () => [
        {
          id: "workspace-1",
          ownerId: user.id,
          clientId: "local-mystery-1",
          gcCode: "GC12345",
          data: {
            id: "local-mystery-1",
            gcCode: "GC12345",
            name: "Forest puzzle",
            notes: "Try ROT13",
          },
          snapshotRevision: 7,
          createdAt,
          updatedAt: workspaceUpdatedAt,
          shares: [{ recipientId: "recipient-secret" }],
        },
      ],
    },
  };
  const service = new PortabilityService(prisma as any, {} as any);

  const exported = await service.exportData(user);

  assert.equal(exported.version, 2);
  assert.deepEqual(exported.data.challengeCheckers, [{
    sourceId: "checker-1", name: "Find one", gcCode: "GC12345",
    description: null, rules: [{ type: "TOTAL_FINDS", minimum: 1 }]
  }]);
  assert.deepEqual(exported.account, {
    username: "alice",
    email: "alice@example.com",
    createdAt: createdAt.toISOString(),
  });
  assert.deepEqual(exported.data.profile, {
    gcUsername: "AliceGC",
    homeLatitude: 57.7,
    homeLongitude: 14.2,
    timeZone: "Europe/Stockholm",
    ftfDetectionTerms: ["FTF", "first to find"],
  });
  assert.deepEqual(exported.data.caches, [
    {
      gcCode: "GC12345",
      name: "Forest puzzle",
      cacheType: "Mystery Cache",
      difficulty: 4.5,
      terrain: 2.5,
      size: "Regular",
      latitude: 57.123456,
      longitude: 14.654321,
      country: "Sweden",
      region: "Jönköping",
      county: "Jönköping",
      hiddenDate: placedAt,
      ownerName: "CacheOwner",
      raw: { groundspeak: { favoritePoints: 17 } },
    },
    {
      gcCode: "GC99999",
      name: "Corrected cache",
      cacheType: "Mystery Cache",
      difficulty: 4.5,
      terrain: 2.5,
      size: "Regular",
      latitude: 57.123456,
      longitude: 14.654321,
      country: "Sweden",
      region: "Jönköping",
      county: "Jönköping",
      hiddenDate: placedAt,
      ownerName: "CacheOwner",
      raw: { groundspeak: { favoritePoints: 17 } },
    },
  ]);
  assert.deepEqual(exported.data.finds, [
    {
      gcCode: "GC12345",
      foundAt,
      foundDate,
      logText: "Found after solving the cipher",
      isFtf: true,
      isFtfManual: true,
      importedFrom: "MY_FINDS_GPX",
    },
  ]);
  assert.deepEqual(exported.data.hides, [
    {
      gcCode: "GC12345",
      placedAt,
      receivedLogCount: 2,
      receivedLogsRaw: { logs: [{ finder: "Bob", text: "TFTC" }] },
    },
  ]);
  assert.deepEqual(exported.data.correctedCoordinates, [
    {
      gcCode: "GC99999",
      latitude: 57.765432,
      longitude: 14.234567,
      note: "Final coordinates",
    },
  ]);
  assert.deepEqual(exported.data.ownerFinderCountryStats, [
    { country: "Sweden", count: 12 },
  ]);
  assert.deepEqual(exported.data.statSnapshots, [
    { statsJson: { finds: 42 }, generatedAt },
  ]);
  assert.deepEqual(exported.data.mysteryWorkspaces, [
    {
      clientId: "local-mystery-1",
      gcCode: "GC12345",
      data: {
        id: "local-mystery-1",
        gcCode: "GC12345",
        name: "Forest puzzle",
        notes: "Try ROT13",
      },
      snapshotRevision: 7,
      createdAt,
      updatedAt: workspaceUpdatedAt,
    },
  ]);
  const serialized = JSON.stringify(exported);
  assert.equal(serialized.includes("must-not-export-password-hash"), false);
  assert.equal(serialized.includes("recipient-secret"), false);
  assert.equal(serialized.includes("import-1"), false);
});

test("account deletion commits a durable object-cleanup outbox before touching storage", async () => {
  const deletedObjects: string[] = [];
  const operations: Array<{ operation: string; input: any }> = [];
  const pending = [
    { objectKey: "user-1/first.gpx", createdAt: new Date() },
    { objectKey: "user-1/second.zip", createdAt: new Date() },
  ];
  const tx = {
    $queryRaw: async () => [{ id: user.id }],
    import: { findMany: async ({ where }: any) => {
      assert.deepEqual(where, { userId: user.id, objectKey: { not: "" } });
      return pending;
    } },
    pendingObjectDeletion: {
      createMany: async (input: any) =>
        operations.push({ operation: "outbox", input }),
    },
    user: {
      delete: async (input: any) =>
        operations.push({ operation: "user", input }),
    },
  };
  const prisma = {
    pendingObjectDeletion: {
      findMany: async () => [...pending],
      deleteMany: async ({ where }: any) => {
        const index = pending.findIndex(
          (item) => item.objectKey === where.objectKey,
        );
        if (index >= 0) pending.splice(index, 1);
      },
      update: async () => undefined,
    },
    $transaction: async (callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
  };
  const storage = {
    deleteObject: async (key: string) => deletedObjects.push(key),
  };
  const service = new PortabilityService(prisma as any, storage as any);

  await service.deleteAccount(user);

  assert.deepEqual(deletedObjects, ["user-1/first.gpx", "user-1/second.zip"]);
  assert.deepEqual(operations[0], {
    operation: "outbox",
    input: {
      data: [
        { objectKey: "user-1/first.gpx" },
        { objectKey: "user-1/second.zip" },
      ],
      skipDuplicates: true,
    },
  });
  assert.deepEqual(operations[1], {
    operation: "user",
    input: { where: { id: user.id } },
  });
  assert.deepEqual(pending, []);
});

test("a failed account transaction never deletes import objects", async () => {
  const deletedObjects: string[] = [];
  const tx = {
    $queryRaw: async () => [{ id: user.id }],
    import: {
      findMany: async () => [{ objectKey: "user-1/upload.gpx" }],
    },
    pendingObjectDeletion: { createMany: async () => undefined },
    user: { delete: async () => undefined },
  };
  const prisma = {
    $transaction: async (callback: (transaction: typeof tx) => unknown) => {
      await callback(tx);
      throw new Error("database commit failed");
    },
  };
  const storage = {
    deleteObject: async (key: string) => deletedObjects.push(key),
  };
  const service = new PortabilityService(prisma as any, storage as any);

  await assert.rejects(service.deleteAccount(user), /database commit failed/);
  assert.deepEqual(deletedObjects, []);
});

test("failed object cleanup remains queued for a later retry after account deletion", async () => {
  const updates: any[] = [];
  const pending = [{ objectKey: "user-1/upload.gpx", createdAt: new Date() }];
  const tx = {
    $queryRaw: async () => [{ id: user.id }],
    import: { findMany: async () => pending },
    pendingObjectDeletion: { createMany: async () => undefined },
    user: { delete: async () => undefined },
  };
  const prisma = {
    pendingObjectDeletion: {
      findMany: async () => pending,
      deleteMany: async () => {
        throw new Error("must not remove failed cleanup work");
      },
      update: async (input: any) => updates.push(input),
    },
    $transaction: async (callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
  };
  const storage = {
    deleteObject: async () => {
      throw new Error("S3 unavailable");
    },
  };
  const service = new PortabilityService(prisma as any, storage as any);

  await service.deleteAccount(user);

  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].where, { objectKey: "user-1/upload.gpx" });
  assert.deepEqual(updates[0].data.attempts, { increment: 1 });
  assert.match(updates[0].data.lastError, /S3 unavailable/);
});

test("account deletion requires exact confirmation and clears the session after deletion", async () => {
  let deleted = false;
  const clearedCookies: string[] = [];
  const controller = new PortabilityController({
    deleteAccount: async () => {
      deleted = true;
    },
  } as any);
  const response = {
    clearCookie: (name: string) => clearedCookies.push(name),
  } as any;

  await assert.rejects(
    controller.deleteAccount(user, { confirmation: "delete" }, response),
    BadRequestException,
  );
  assert.equal(deleted, false);
  assert.deepEqual(clearedCookies, []);

  assert.deepEqual(
    await controller.deleteAccount(user, { confirmation: "DELETE" }, response),
    { deleted: true },
  );
  assert.equal(deleted, true);
  assert.deepEqual(clearedCookies, ["geostats_session"]);
});

test("restore preserves the account quota error after rollback", async () => {
  const quota = new PayloadTooLargeException("16 MiB checker limit");
  const service = new PortabilityService({
    $transaction: async () => { throw quota; },
  } as never, {} as never);
  await assert.rejects(service.importData(user, archiveWithCache()), (error) => error === quota);
});
