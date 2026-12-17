import { lockCheckerOwner, enforceCheckerQuota } from "../challenge-checkers/checker-quota";
import { checkJournalCapacity } from "../map/journal-capacity";
import {entryData,text as fieldText} from "../map/field-data";
import {
  BadRequestException,
  PayloadTooLargeException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Prisma, personalCacheMetadata, privateCacheRaw } from "@geostats/db";
import {
  AuthUser,
  ImportFileType,
  ImportSource,
  ImportStatus,
  normalizeTravelPlan,
  type TravelPlan,
} from "@geostats/shared";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PrismaService } from "../common/prisma.service";
import { parseRules } from "../challenge-checkers/challenge-checkers.service";
import { StorageService } from "../storage/storage.service";
import { ABANDONED_UPLOAD_RETENTION_MS, lockImportAccount } from "../imports/import-storage";
import { MAX_ELEVATION_METERS, MAX_ELEVATION_TEXT_LENGTH, MIN_ELEVATION_METERS } from "../common/elevation";

const FORMAT = "geostats-portable-data";
const VERSION = 2;
// Portable archives may contain at most one million records in total.
export const MAX_PORTABLE_ARCHIVE_RECORDS = 1_000_000;
const IMPORT_SOURCES = new Set([
  "MY_FINDS_GPX",
  "MY_HIDES_GPX",
  "POCKET_QUERY",
  "MANUAL_GPX",
  "GEOCACHING_API",
]);
const WRITE_BATCH_SIZE = 500;
const MAX_MYSTERY_WORKSPACES = 500;
const MAX_MYSTERY_BYTES = 256 * 1024;
const OBJECT_CLEANUP_INTERVAL_MS = 60_000;
const OBJECT_CLEANUP_BATCH_SIZE = 100;
const TRACKABLE_STATES = new Set(["OWNED", "DISCOVERED", "RETRIEVED", "DROPPED", "VISITED", "MISSING"]);
const TRACKABLE_LOG_TYPES = new Set(["DISCOVERED", "RETRIEVED", "DROPPED", "VISITED", "GRABBED", "NOTE", "MISSING"]);

type PortableChallengeChecker = {
  sourceId: string;
  name: string;
  gcCode: string | null;
  description: string | null;
  rules: Prisma.InputJsonValue;
};

type PortableArchive = {
  libraryPart?: boolean;
  format: typeof FORMAT;
  version: 1 | 2;
  exportedAt: string;
  account: { username: string; email: string; createdAt: string };
  data: {
    profile: any | null;
    caches: any[];
    finds: any[];
    hides: any[];
    correctedCoordinates: any[];
    ownerFinderCountryStats: any[];
    statSnapshots: any[];
    mysteryWorkspaces: any[];
    trackables: any[];
    trackableLogs: any[];
    challengeCheckers: PortableChallengeChecker[];
    travelPlans: TravelPlan[];
    fieldEntries: Array<ReturnType<typeof entryData> & {portableId:string}>;
  };
};

function object(value: unknown, label: string): Record<string, any> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException(`${label} must be an object`);
  }
  return value as Record<string, any>;
}

function recordArray(value: unknown, label: string): any[] {
  if (!Array.isArray(value)) {
    throw new BadRequestException(`${label} must be an array`);
  }
  return value;
}

function records(value: any[], label: string): any[] {
  return value.map((entry, index) => object(entry, `${label}[${index}]`));
}

function text(value: unknown, label: string, max = 10_000): string {
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    throw new BadRequestException(`${label} is invalid`);
  }
  return value;
}

function requiredText(value: unknown, label: string, max = 10_000): string {
  const trimmed = text(value, label, max).trim();
  if (!trimmed) throw new BadRequestException(`${label} must not be empty`);
  return trimmed;
}

function optionalText(
  value: unknown,
  label: string,
  max = 100_000,
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || value.length > max)
    throw new BadRequestException(`${label} is invalid`);
  return value;
}

function date(value: unknown, label: string): Date {
  const parsed = new Date(text(value, label, 100));
  if (Number.isNaN(parsed.getTime()))
    throw new BadRequestException(`${label} is not a valid date`);
  return parsed;
}

function dateOnly(value: unknown, label: string): Date {
  const raw = text(value, label, 100);
  const day = raw.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
  if (!day) throw new BadRequestException(`${label} is not a valid calendar date`);
  const parsed = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    throw new BadRequestException(`${label} is not a valid calendar date`);
  }
  return parsed;
}

function dateInTimeZone(value: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(value);
  const part = (type: "year" | "month" | "day") => Number(parts.find((item) => item.type === type)?.value);
  return new Date(Date.UTC(part("year"), part("month") - 1, part("day")));
}

function decimal(
  value: unknown,
  label: string,
  min: number,
  max: number,
): string | number {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !Number.isFinite(Number(value)) ||
    Number(value) < min ||
    Number(value) > max
  ) {
    throw new BadRequestException(`${label} is invalid`);
  }
  return value;
}

function integer(value: unknown, label: string, min = 0): number {
  if (!Number.isInteger(value) || Number(value) < min)
    throw new BadRequestException(`${label} is invalid`);
  return Number(value);
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean")
    throw new BadRequestException(`${label} is invalid`);
  return value;
}

function batches<T>(values: T[]): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += WRITE_BATCH_SIZE)
    result.push(values.slice(index, index + WRITE_BATCH_SIZE));
  return result;
}

function normalizedCacheRaw(raw: unknown, label: string): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;
  if (record.ele == null) return raw;
  const wrapped = typeof record.ele === "object" && !Array.isArray(record.ele);
  const value = wrapped ? (record.ele as Record<string, unknown>).text : record.ele;
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && (!value.trim() || value.length > MAX_ELEVATION_TEXT_LENGTH)) ||
    !Number.isFinite(Number(value)) ||
    Number(value) < MIN_ELEVATION_METERS || Number(value) > MAX_ELEVATION_METERS
  ) {
    throw new BadRequestException(`${label}.ele must be a finite elevation between ${MIN_ELEVATION_METERS} and ${MAX_ELEVATION_METERS} metres`);
  }
  return {
    ...record,
    ele: wrapped ? { ...(record.ele as Record<string, unknown>), text: Number(value) } : Number(value),
  };
}

function portableChecker(row: unknown, index: number): PortableChallengeChecker {
  const label = `challengeCheckers[${index}]`;
  const data = object(row, label);
  const gcCode = optionalText(data.gcCode, `${label}.gcCode`, 20)?.trim().toUpperCase() || null;
  if (gcCode && !/^GC[A-Z0-9]+$/.test(gcCode)) throw new BadRequestException(`${label}.gcCode is invalid`);
  return {
    sourceId: requiredText(data.sourceId, `${label}.sourceId`, 200),
    name: requiredText(data.name, `${label}.name`, 120),
    gcCode,
    description: optionalText(data.description, `${label}.description`, 1000),
    rules: parseRules(data.rules, { enforceComplexityLimits: false }) as unknown as Prisma.InputJsonValue
  };
}

export function parsePortableArchive(input: Buffer | string): PortableArchive {
  let raw: unknown;
  try {
    raw = JSON.parse(
      typeof input === "string" ? input : input.toString("utf8"),
    );
  } catch {
    throw new BadRequestException("The selected file is not valid JSON");
  }
  const archive = object(raw, "archive");
  if (archive.format !== FORMAT)
    throw new BadRequestException(
      "This is not a Geostats portable data export",
    );
  if (archive.version !== 1 && archive.version !== VERSION)
    throw new BadRequestException(
      `Unsupported Geostats export version: ${String(archive.version)}`,
    );
  const data = object(archive.data, "data");
  const recordArrays = {
    caches: recordArray(data.caches, "data.caches"),
    finds: recordArray(data.finds, "data.finds"),
    hides: recordArray(data.hides, "data.hides"),
    correctedCoordinates: recordArray(
      data.correctedCoordinates,
      "data.correctedCoordinates",
    ),
    ownerFinderCountryStats: recordArray(
      data.ownerFinderCountryStats,
      "data.ownerFinderCountryStats",
    ),
    statSnapshots: recordArray(data.statSnapshots, "data.statSnapshots"),
    mysteryWorkspaces: recordArray(
      data.mysteryWorkspaces,
      "data.mysteryWorkspaces",
    ),
    trackables: recordArray(data.trackables ?? [], "data.trackables"),
    trackableLogs: recordArray(data.trackableLogs ?? [], "data.trackableLogs"),
    challengeCheckers: archive.version === 2 ? recordArray(data.challengeCheckers, "data.challengeCheckers") : [],
    fieldEntries: recordArray(data.fieldEntries??[],"data.fieldEntries"),
    travelPlans: archive.version === 2 ? recordArray(data.travelPlans, "data.travelPlans") : [],
  };
  const totalRecords = Object.values(recordArrays).reduce(
    (total, values) => total + values.length,
    0,
  );
  if (totalRecords > MAX_PORTABLE_ARCHIVE_RECORDS) {
    throw new BadRequestException(
      `Archive contains more than ${MAX_PORTABLE_ARCHIVE_RECORDS} records across data arrays`,
    );
  }
  const parsed = {
    ...archive,
    data: {
      profile:
        data.profile === null ? null : object(data.profile, "data.profile"),
      caches: records(recordArrays.caches, "data.caches").map((cache, index) => ({
        ...cache,
        raw: normalizedCacheRaw(cache.raw, `data.caches[${index}].raw`),
      })),
      finds: records(recordArrays.finds, "data.finds"),
      hides: records(recordArrays.hides, "data.hides"),
      correctedCoordinates: records(
        recordArrays.correctedCoordinates,
        "data.correctedCoordinates",
      ),
      ownerFinderCountryStats: records(
        recordArrays.ownerFinderCountryStats,
        "data.ownerFinderCountryStats",
      ),
      statSnapshots: records(
        recordArrays.statSnapshots,
        "data.statSnapshots",
      ),
      mysteryWorkspaces: records(
        recordArrays.mysteryWorkspaces,
        "data.mysteryWorkspaces",
      ),
      trackables: records(recordArrays.trackables, "data.trackables"),
      trackableLogs: records(recordArrays.trackableLogs, "data.trackableLogs"),
      challengeCheckers: recordArrays.challengeCheckers.map(portableChecker),
      fieldEntries: recordArrays.fieldEntries.map(value=>{
        const row=object(value,"field entry")
        return {...entryData(row),portableId:fieldText(row.portableId,100)}
      }),
      travelPlans: recordArrays.travelPlans.map((row, index) => {
        const plan = normalizeTravelPlan(row);
        if (!plan) throw new BadRequestException(`travelPlans[${index}] is invalid`);
        return plan;
      }),
    },
  } as PortableArchive;
  if (parsed.data.mysteryWorkspaces.length > MAX_MYSTERY_WORKSPACES) {
    throw new BadRequestException(
      `data.mysteryWorkspaces cannot contain more than ${MAX_MYSTERY_WORKSPACES} records`,
    );
  }
  return parsed;
}

@Injectable()
export class PortabilityService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PortabilityService.name);
  private readonly importsInProgress = new Set<string>();
  private cleanupInProgress = false;
  private cleanupTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  onModuleInit() {
    void this.cleanupPendingObjects();
    this.cleanupTimer = setInterval(
      () => void this.cleanupPendingObjects(),
      OBJECT_CLEANUP_INTERVAL_MS,
    );
    this.cleanupTimer.unref();
  }

  onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  async exportData(user: AuthUser): Promise<PortableArchive> {
    const [
      account,
      profile,
      finds,
      hides,
      corrections,
      ownerFinderCountryStats,
      statSnapshots,
      mysteryWorkspaces,
      trackables,
      trackableLogs,
      challengeCheckers,
      travelPlans,fieldEntries,library,
    ] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { username: true, email: true, createdAt: true },
      }),
      this.prisma.geocachingProfile.findUnique({ where: { userId: user.id } }),
      this.prisma.find.findMany({
        where: { userId: user.id },
        include: { cache: { include: { userData: { where: { userId: user.id }, take: 1 } } } },
        orderBy: [{ foundAt: "asc" }, { id: "asc" }],
      }),
      this.prisma.hide.findMany({
        where: { userId: user.id },
        include: { cache: { include: { userData: { where: { userId: user.id }, take: 1 } } } },
        orderBy: [{ placedAt: "asc" }, { id: "asc" }],
      }),
      this.prisma.correctedCoordinate.findMany({
        where: { userId: user.id },
        include: { cache: { include: { userData: { where: { userId: user.id }, take: 1 } } } },
        orderBy: { id: "asc" },
      }),
      this.prisma.ownerFinderCountryStat.findMany({
        where: { userId: user.id },
        orderBy: { country: "asc" },
      }),
      this.prisma.statSnapshot.findMany({
        where: { userId: user.id, serverGenerated: true },
        orderBy: { generatedAt: "asc" },
      }),
      this.prisma.mysteryWorkspace.findMany({
        where: { ownerId: user.id },
        orderBy: { createdAt: "asc" },
      }),
      this.prisma.trackable?.findMany({
        where: { userId: user.id },
        orderBy: [{ updatedAt: "desc" }, { name: "asc" }],
      }) ?? Promise.resolve([]),
      this.prisma.trackableLog?.findMany({
        where: { userId: user.id },
        include: { trackable: true, cache: true },
        orderBy: [{ loggedAt: "asc" }, { id: "asc" }],
      }) ?? Promise.resolve([]),
      this.prisma.challengeChecker.findMany({
        where: { userId: user.id },
        orderBy: { id: "asc" },
        select: { id: true, portableId: true, name: true, gcCode: true, description: true, rules: true }
      }),
      this.prisma.travelPlan.findMany({
        where: { userId: user.id, deletedAt: null },
        orderBy: { id: "asc" },
        select: { data: true }
      }),
      this.prisma.fieldEntry?.findMany({where:{userId:user.id}})??[],
      this.prisma.userCacheData?.findMany({
        where: { userId:user.id,cache:{
          finds:{none:{userId:user.id}}, hides:{none:{userId:user.id}}, corrections:{none:{userId:user.id}}
        }},
        select:{raw:true,cache:true}
      }) ?? [],
    ]);

    const caches = new Map<string, any>();
    for (const row of [...finds, ...hides, ...corrections])
      caches.set(row.cache.gcCode, row.cache);
    for (const row of trackableLogs) {
      if (row.cache && !caches.has(row.cache.gcCode)) caches.set(row.cache.gcCode, row.cache);
    }
    // A journey can also refer to a library entry. Keep its private overlay.
    for(const {cache,raw} of library) caches.set(cache.gcCode,{...cache,userData:[{raw}]});
    const portableCache = (cache: any) => ({
      gcCode: cache.gcCode,
      name: cache.name,
      cacheType: cache.cacheType,
      difficulty: cache.difficulty,
      terrain: cache.terrain,
      size: cache.size,
      latitude: cache.latitude,
      longitude: cache.longitude,
      country: cache.country,
      region: cache.region,
      county: cache.county,
      hiddenDate: cache.hiddenDate,
      ownerName: cache.ownerName,
      raw: cache.userData?.[0]?.raw ?? null,
    });

    return {
      format: FORMAT,
      version: VERSION,
      exportedAt: new Date().toISOString(),
      account: {
        username: account.username,
        email: account.email,
        createdAt: account.createdAt.toISOString(),
      },
      data: {
        profile: profile && {
          gcUsername: profile.gcUsername,
          homeLatitude: profile.homeLatitude,
          homeLongitude: profile.homeLongitude,
          timeZone: profile.timeZone,
          ftfDetectionTerms: profile.ftfDetectionTerms,
        },
        caches: [...caches.values()]
          .sort((a, b) => a.gcCode.localeCompare(b.gcCode))
          .map(portableCache),
        finds: finds.map(({ cache, ...row }) => ({
          gcCode: cache.gcCode,
          foundAt: row.foundAt,
          foundDate: row.foundDate ?? dateInTimeZone(row.foundAt, profile?.timeZone ?? "Europe/Stockholm"),
          logText: row.logText,
          isFtf: row.isFtf,
          isFtfManual: row.isFtfManual,
          importedFrom: row.importedFrom,
        })),
        hides: hides.map(({ cache, ...row }) => ({
          gcCode: cache.gcCode,
          placedAt: row.placedAt,
          receivedLogCount: row.receivedLogCount,
          receivedLogsRaw: row.receivedLogsRaw,
        })),
        correctedCoordinates: corrections.map(({ cache, ...row }) => ({
          gcCode: cache.gcCode,
          latitude: row.latitude,
          longitude: row.longitude,
          note: row.note,
        })),
        ownerFinderCountryStats: ownerFinderCountryStats.map((row) => ({
          country: row.country,
          count: row.count,
        })),
        statSnapshots: statSnapshots.map((row) => ({
          statsJson: row.statsJson,
          generatedAt: row.generatedAt,
        })),
        mysteryWorkspaces: mysteryWorkspaces.map((row) => ({
          clientId: row.clientId,
          gcCode: row.gcCode,
          data: row.data,
          snapshotRevision: row.snapshotRevision,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        })),
        challengeCheckers: challengeCheckers.map(({ id, portableId, rules, ...checker }) => ({
          ...checker, sourceId: portableId ?? id, rules: rules as Prisma.InputJsonValue
        })),
        fieldEntries:fieldEntries.map(({id,portableId,kind,day,title,note,photo})=>({portableId:portableId??id,kind,day,title,note,photo})),
        travelPlans: travelPlans.flatMap(({ data: planData }) => {
          const plan = normalizeTravelPlan(planData);
          return plan ? [plan] : [];
        }),
        trackables: trackables.map((row) => ({
          trackingCode: row.trackingCode,
          name: row.name,
          state: row.state,
          lastSeenAt: row.lastSeenAt,
          lastSeenLocation: row.lastSeenLocation,
          distanceKm: row.distanceKm == null ? null : Number(row.distanceKm),
          notes: row.notes,
        })),
        trackableLogs: trackableLogs.map((row) => ({
          trackingCode: row.trackable.trackingCode,
          gcCode: row.gcCode ?? row.cache?.gcCode ?? null,
          cacheName: row.cacheName ?? null,
          logType: row.logType,
          loggedAt: row.loggedAt,
          locationName: row.locationName,
          holderName: row.holderName,
          latitude: row.latitude,
          longitude: row.longitude,
          notes: row.notes,
          source: row.source,
          sourceKey: row.sourceKey,
          raw: row.raw,
        })),
      },
    };
  }

  async deleteAccount(user: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      await lockImportAccount(tx, user.id);
      const imports = await tx.import.findMany({
        where: { userId: user.id, objectKey: { not: "" } },
        select: { objectKey: true, status: true, objectCleanupAttemptedAt: true },
      });
      // An upload can still be writing to storage after its import row is deleted.
      const afterUploadsFinish = new Date(Date.now() + ABANDONED_UPLOAD_RETENTION_MS);
      await tx.pendingObjectDeletion.createMany({
        data: imports.map(({ objectKey, status, objectCleanupAttemptedAt }) => ({
          objectKey,
          ...(status === "UPLOADED" || objectCleanupAttemptedAt ? { availableAt: afterUploadsFinish } : {}),
        })),
        skipDuplicates: true,
      });
      await tx.user.delete({ where: { id: user.id } });
    });
    await this.cleanupPendingObjects();
  }

  async importFile(user: AuthUser, path: string, fileName = "geostats-export.json") {
    if (this.importsInProgress.has(user.id)) {
      throw new ServiceUnavailableException(
        "Your data import is already in progress; try again shortly",
      );
    }
    this.importsInProgress.add(user.id);
    try {
      return await this.importData(user, await readFile(path, "utf8"), fileName);
    } finally {
      this.importsInProgress.delete(user.id);
    }
  }

  async importData(
    user: AuthUser,
    input: Buffer | string,
    fileName = "geostats-export.json",
  ) {
    const archive = parsePortableArchive(input);
    const data = archive.data;
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          if (data.fieldEntries.length) await lockImportAccount(tx, user.id);
          if (data.profile) {
            const profile = data.profile;
            const gcUsername = text(
              profile.gcUsername,
              "profile.gcUsername",
              60,
            );
            const timeZone = text(profile.timeZone, "profile.timeZone", 80);
            try {
              new Intl.DateTimeFormat("en-US", { timeZone }).format();
            } catch {
              throw new BadRequestException("profile.timeZone is invalid");
            }
            const terms = recordsAsStrings(
              profile.ftfDetectionTerms,
              "profile.ftfDetectionTerms",
              20,
              80,
            );
            const values = {
              gcUsername,
              homeLatitude:
                profile.homeLatitude == null
                  ? null
                  : decimal(
                      profile.homeLatitude,
                      "profile.homeLatitude",
                      -90,
                      90,
                    ),
              homeLongitude:
                profile.homeLongitude == null
                  ? null
                  : decimal(
                      profile.homeLongitude,
                      "profile.homeLongitude",
                      -180,
                      180,
                    ),
              timeZone,
              ftfDetectionTerms: terms,
            };
            await tx.geocachingProfile.upsert({
              where: { userId: user.id },
              create: { userId: user.id, ...values },
              update: values,
            });
          }

          const gcCodes = new Set<string>();
          const cacheRows = data.caches.map((cache, index) => {
            const label = `caches[${index}]`;
            const gcCode = text(
              cache.gcCode,
              `${label}.gcCode`,
              40,
            ).toUpperCase();
            if (gcCodes.has(gcCode))
              throw new BadRequestException(`Duplicate cache ${gcCode}`);
            gcCodes.add(gcCode);
            return {
              gcCode,
              name: gcCode,
              latitude: 0,
              longitude: 0,
              metadataTrusted: false,
            };
          });
          for (const batch of batches(cacheRows)) {
            await tx.cache.createMany({ data: batch, skipDuplicates: true });
          }
          const storedCaches = (
            await Promise.all(
              batches([...gcCodes]).map((batch) =>
                tx.cache.findMany({
                  where: { gcCode: { in: batch } },
                  select: { id: true, gcCode: true },
                }),
              ),
            )
          ).flat();
          const cacheIds = new Map(
            storedCaches.map((cache) => [cache.gcCode, cache.id]),
          );
          const cacheId = (code: unknown, label: string) => {
            const gcCode = text(code, label, 40).toUpperCase();
            const id = cacheIds.get(gcCode);
            if (!id)
              throw new BadRequestException(
                `${label} refers to cache ${gcCode}, which is missing from the export`,
              );
            return id;
          };

          for (const [index, cache] of data.caches.entries()) {
            const gcCode = text(cache.gcCode, `caches[${index}].gcCode`, 40).toUpperCase();
            const id = cacheId(gcCode, `caches[${index}].gcCode`);
            // New exports carry neutral shared fields and the owner's real metadata in raw.
            // Validate the private overlay before preserving it; older archives use top-level fields.
            const scopedMetadata = cache.raw && typeof cache.raw === "object" && !Array.isArray(cache.raw) && "geostatsMetadata" in cache.raw
              ? personalCacheMetadata({ metadataTrusted: false }, cache.raw)
              : {};
            const raw = privateCacheRaw(cache.raw, { ...cache, ...scopedMetadata }) as Prisma.InputJsonValue;
            await tx.userCacheData.upsert({
              where: { userId_cacheId: { userId: user.id, cacheId: id } },
              create: { userId: user.id, cacheId: id, raw },
              update: { raw }
            });
          }

          const finds = data.finds.map((row, index) => {
            const source = text(
              row.importedFrom,
              `finds[${index}].importedFrom`,
              40,
            );
            if (!IMPORT_SOURCES.has(source))
              throw new BadRequestException(
                `finds[${index}].importedFrom is invalid`,
              );
            const foundAt = date(row.foundAt, `finds[${index}].foundAt`);
            return {
              userId: user.id,
              cacheId: cacheId(row.gcCode, `finds[${index}].gcCode`),
              foundAt,
              foundDate: row.foundDate == null
                ? dateInTimeZone(foundAt, data.profile?.timeZone ?? "Europe/Stockholm")
                : dateOnly(row.foundDate, `finds[${index}].foundDate`),
              logText: optionalText(row.logText, `finds[${index}].logText`),
              isFtf: boolean(row.isFtf, `finds[${index}].isFtf`),
              isFtfManual: boolean(
                row.isFtfManual,
                `finds[${index}].isFtfManual`,
              ),
              importedFrom: source as any,
            };
          });
          for (const batch of batches(finds)) {
            await tx.find.deleteMany({
              where: {
                userId: user.id,
                OR: batch.map((row) => ({
                  cacheId: row.cacheId,
                  foundAt: row.foundAt,
                })),
              },
            });
            await tx.find.createMany({ data: batch });
          }

          const hides = data.hides.map((row, index) => {
            const values = {
              placedAt:
                row.placedAt == null
                  ? null
                  : date(row.placedAt, `hides[${index}].placedAt`),
              receivedLogCount: integer(
                row.receivedLogCount,
                `hides[${index}].receivedLogCount`,
              ),
              ...(row.receivedLogsRaw == null
                ? { receivedLogsRaw: Prisma.JsonNull }
                : {
                    receivedLogsRaw:
                      row.receivedLogsRaw as Prisma.InputJsonValue,
                  }),
            };
            const key = {
              userId: user.id,
              cacheId: cacheId(row.gcCode, `hides[${index}].gcCode`),
            };
            return { ...key, ...values };
          });
          for (const batch of batches(hides)) {
            await tx.hide.deleteMany({
              where: {
                userId: user.id,
                cacheId: { in: batch.map((row) => row.cacheId) },
              },
            });
            await tx.hide.createMany({ data: batch });
          }
          const corrections = data.correctedCoordinates.map((row, index) => {
            const values = {
              latitude: decimal(
                row.latitude,
                `correctedCoordinates[${index}].latitude`,
                -90,
                90,
              ),
              longitude: decimal(
                row.longitude,
                `correctedCoordinates[${index}].longitude`,
                -180,
                180,
              ),
              note: optionalText(
                row.note,
                `correctedCoordinates[${index}].note`,
              ),
            };
            const key = {
              userId: user.id,
              cacheId: cacheId(
                row.gcCode,
                `correctedCoordinates[${index}].gcCode`,
              ),
            };
            return { ...key, ...values };
          });
          for (const batch of batches(corrections)) {
            await tx.correctedCoordinate.deleteMany({
              where: {
                userId: user.id,
                cacheId: { in: batch.map((row) => row.cacheId) },
              },
            });
            await tx.correctedCoordinate.createMany({ data: batch });
          }

          const trackableCodes = new Set<string>();
          const trackables = data.trackables.map((row, index) => {
            const label = `trackables[${index}]`;
            const trackingCode = requiredText(row.trackingCode, `${label}.trackingCode`, 80).toUpperCase();
            if (trackableCodes.has(trackingCode)) {
              throw new BadRequestException(`Duplicate trackable ${trackingCode}`);
            }
            trackableCodes.add(trackingCode);
            const state = text(row.state, `${label}.state`, 20).toUpperCase();
            if (!TRACKABLE_STATES.has(state)) {
              throw new BadRequestException(`${label}.state is invalid`);
            }
            return {
              userId: user.id,
              trackingCode,
              name: requiredText(row.name, `${label}.name`, 200),
              state: state as any,
              lastSeenAt: row.lastSeenAt == null ? null : dateOnly(row.lastSeenAt, `${label}.lastSeenAt`),
              lastSeenLocation: optionalText(row.lastSeenLocation, `${label}.lastSeenLocation`, 200),
              distanceKm: row.distanceKm == null ? null : decimal(row.distanceKm, `${label}.distanceKm`, 0, 1_000_000),
              notes: optionalText(row.notes, `${label}.notes`, 2_000),
            };
          });
          if (trackables.length > 0 && tx.trackable) {
            await tx.trackable.deleteMany({
              where: { userId: user.id, trackingCode: { in: trackables.map((row) => row.trackingCode) } },
            });
            for (const batch of batches(trackables)) {
              await tx.trackable.createMany({ data: batch });
            }
          }

          const importedTrackableIds = new Map(
            (
              trackables.length > 0
                ? await tx.trackable.findMany({
                    where: { userId: user.id, trackingCode: { in: trackables.map((row) => row.trackingCode) } },
                    select: { id: true, trackingCode: true },
                  })
                : []
            ).map((row) => [row.trackingCode, row.id]),
          );
          if (data.trackableLogs.length > 0 && importedTrackableIds.size === 0) {
            throw new BadRequestException("trackableLogs requires matching trackables");
          }
          const trackableLogs = data.trackableLogs.map((row, index) => {
            const label = `trackableLogs[${index}]`;
            const code = requiredText(row.trackingCode, `${label}.trackingCode`, 80).toUpperCase();
            const trackableId = importedTrackableIds.get(code);
            if (!trackableId) throw new BadRequestException(`${label}.trackingCode does not refer to an imported trackable`);
            const logType = text(row.logType, `${label}.logType`, 20).toUpperCase();
            if (!TRACKABLE_LOG_TYPES.has(logType)) throw new BadRequestException(`${label}.logType is invalid`);
            const rawGcCode = optionalText(row.gcCode, `${label}.gcCode`, 40);
            const normalizedGcCode = rawGcCode?.trim().toUpperCase() || null;
            if (normalizedGcCode && !/^GC[A-Z0-9]{2,20}$/.test(normalizedGcCode)) {
              throw new BadRequestException(`${label}.gcCode is invalid`);
            }
            const trackableCacheId = normalizedGcCode ? cacheIds.get(normalizedGcCode) ?? null : null;
            const cacheName = optionalText(row.cacheName, `${label}.cacheName`, 1_000);
            const latitude = row.latitude == null ? null : decimal(row.latitude, `${label}.latitude`, -90, 90);
            const longitude = row.longitude == null ? null : decimal(row.longitude, `${label}.longitude`, -180, 180);
            const sourceKey = optionalText(row.sourceKey, `${label}.sourceKey`, 200) ?? `${code}:${date(row.loggedAt, `${label}.loggedAt`).toISOString()}:${logType}:${index}`;
            return {
              userId: user.id,
              trackableId,
              cacheId: trackableCacheId,
              gcCode: normalizedGcCode,
              cacheName,
              logType: logType as any,
              loggedAt: date(row.loggedAt, `${label}.loggedAt`),
              locationName: optionalText(row.locationName, `${label}.locationName`, 200),
              holderName: optionalText(row.holderName, `${label}.holderName`, 200),
              latitude,
              longitude,
              notes: optionalText(row.notes, `${label}.notes`, 100_000),
              source: optionalText(row.source, `${label}.source`, 100) ?? "PORTABLE",
              sourceKey,
              raw: row.raw == null ? Prisma.JsonNull : (row.raw as Prisma.InputJsonValue),
            };
          });
          for (const batch of batches(trackableLogs)) {
            await tx.trackableLog.createMany({ data: batch, skipDuplicates: true });
          }

          if (!archive.libraryPart) await tx.ownerFinderCountryStat.deleteMany({
            where: { userId: user.id },
          });
          const countryStats = data.ownerFinderCountryStats.map(
            (row, index) => ({
              userId: user.id,
              country: text(
                row.country,
                `ownerFinderCountryStats[${index}].country`,
                200,
              ),
              count: integer(
                row.count,
                `ownerFinderCountryStats[${index}].count`,
              ),
            }),
          );
          for (const batch of batches(countryStats)) {
            await tx.ownerFinderCountryStat.createMany({ data: batch });
          }
          // Archives can contain derived statistics for compatibility. Rebuild
          // them from restored records instead of trusting the archived values.
          await tx.statSnapshot.deleteMany({ where: { userId: user.id } });

          const mysteryClientIds: string[] = [];
          for (const [index, row] of data.mysteryWorkspaces.entries()) {
            const clientId = text(
              row.clientId,
              `mysteryWorkspaces[${index}].clientId`,
              200,
            );
            const mystery = object(
              row.data,
              `mysteryWorkspaces[${index}].data`,
            );
            const gcCode = text(
              row.gcCode ?? mystery.gcCode,
              `mysteryWorkspaces[${index}].gcCode`,
              40,
            ).toUpperCase();
            const normalizedMystery = { ...mystery, gcCode };
            if (
              mystery.id !== clientId ||
              !/^GC[A-Z0-9]+$/.test(gcCode) ||
              Buffer.byteLength(JSON.stringify(normalizedMystery), "utf8") >
                MAX_MYSTERY_BYTES
            ) {
              throw new BadRequestException(
                `mysteryWorkspaces[${index}].data does not match its workspace`,
              );
            }
            mysteryClientIds.push(clientId);
            const values = {
              gcCode,
              data: normalizedMystery as Prisma.InputJsonValue,
              snapshotRevision: integer(
                row.snapshotRevision,
                `mysteryWorkspaces[${index}].snapshotRevision`,
              ),
            };
            await tx.mysteryWorkspace.upsert({
              where: { ownerId_clientId: { ownerId: user.id, clientId } },
              create: { ownerId: user.id, clientId, ...values },
              update: values,
            });
          }
          for (const batch of batches(mysteryClientIds)) {
            await tx.mysteryWorkspaceDeletion.deleteMany({
              where: { ownerId: user.id, clientId: { in: batch } },
            });
          }
          let restoredCheckers = 0;
          if (data.challengeCheckers.length) await lockCheckerOwner(tx, user.id);
          for (const batch of batches(data.challengeCheckers)) {
            // Existing account records keep their publication state and content.
            const originalIds = new Set((await tx.challengeChecker.findMany({
              where: { userId: user.id, id: { in: batch.map(({ sourceId }) => sourceId) } },
              select: { id: true }
            })).map(({ id }) => id));
            const drafts = batch.flatMap(({ sourceId, ...checker }) =>
              originalIds.has(sourceId) ? [] : [{ ...checker, userId: user.id, portableId: sourceId }]
            );
            if (drafts.length) {
              restoredCheckers += (await tx.challengeChecker.createMany({ data: drafts, skipDuplicates: true })).count;
            }
          }
          if (restoredCheckers) await enforceCheckerQuota(tx, user.id);
          for(const batch of batches(data.fieldEntries)){
            const existing=await tx.fieldEntry.findMany({where:{userId:user.id,id:{in:batch.map(r=>r.portableId)}},select:{id:true}})
            const ids=new Set(existing.map(r=>r.id))
            const rows=batch.filter(r=>!ids.has(r.portableId)).map(r=>({...r,userId:user.id}))
            if(rows.length)await tx.fieldEntry.createMany({data:rows,skipDuplicates:true})
          }
          if (data.fieldEntries.length) await checkJournalCapacity(tx, user.id);
          let restoredPlans = 0;
          for (const batch of batches(data.travelPlans)) {
            restoredPlans += (await tx.travelPlan.createMany({
              data: batch.map((plan) => ({ id: plan.id, userId: user.id, data: plan as Prisma.InputJsonObject })),
              skipDuplicates: true
            })).count;
          }

          await tx.import.create({
            data: {
              userId: user.id,
              fileName: fileName.trim().slice(0, 255) || "geostats-export.json",
              fileType: ImportFileType.JSON,
              source: ImportSource.GEOSTATS_EXPORT,
              status: ImportStatus.COMPLETED,
              objectKey: `portability-history/${user.id}/${randomUUID()}`,
            },
          });
          const imported = {
            caches: cacheRows.length,
            finds: finds.length,
            hides: hides.length,
            correctedCoordinates: corrections.length,
            mysteryWorkspaces: data.mysteryWorkspaces.length,
            ...(data.trackables.length > 0 ? { trackables: trackables.length } : {}),
            ...(data.trackableLogs.length > 0 ? { trackableLogs: trackableLogs.length } : {}),
            ...(archive.version === 2 ? { challengeCheckers: restoredCheckers, travelPlans: restoredPlans } : {}),
          };
          return { imported };
        },
        { maxWait: 10_000, timeout: 120_000 },
      );
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof PayloadTooLargeException) throw error;
      throw new BadRequestException(
        "The export could not be imported. It may contain invalid or conflicting data.",
      );
    }
  }

  private async cleanupPendingObjects() {
    if (this.cleanupInProgress) return;
    this.cleanupInProgress = true;
    try {
      const pending = await this.prisma.pendingObjectDeletion.findMany({
        where: { availableAt: { lte: new Date() } },
        orderBy: { availableAt: "asc" },
        take: OBJECT_CLEANUP_BATCH_SIZE,
      });
      for (const item of pending) {
        try {
          await this.storage.deleteObject(item.objectKey);
          await this.prisma.pendingObjectDeletion.deleteMany({
            where: { objectKey: item.objectKey },
          });
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Unknown storage error";
          await this.prisma.pendingObjectDeletion
            .update({
              where: { objectKey: item.objectKey },
              data: {
                attempts: { increment: 1 },
                lastError: message.slice(0, 2_000),
              },
            })
            .catch(() => undefined);
          this.logger.warn(
            `Object deletion for ${item.objectKey} will be retried: ${message}`,
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        `Pending object cleanup could not run: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.cleanupInProgress = false;
    }
  }
}

function recordsAsStrings(
  value: unknown,
  label: string,
  maxItems: number,
  maxLength: number,
): string[] {
  if (
    !Array.isArray(value) ||
    value.length > maxItems ||
    value.some((item) => typeof item !== "string" || item.length > maxLength)
  ) {
    throw new BadRequestException(`${label} is invalid`);
  }
  return value;
}
