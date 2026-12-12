import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  ServiceUnavailableException,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { SkipThrottle } from "@nestjs/throttler";
import { readFile } from "node:fs/promises";
import { privateCacheRaw } from "@geostats/db";
import type { CacheComparison } from "@geostats/shared";
import { randomUUID } from "node:crypto";
import { AuthUser, CACHE_IMPORT_MODES, ImportFileType, ImportSource, ImportStatus } from "@geostats/shared";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import { PrismaService } from "../common/prisma.service";
import { ImportQueueRejectedError, ImportQueueService } from "../queue/import-queue.service";
import { StorageService } from "../storage/storage.service";
import { ImportPreviewInterceptor, previewUploadOptions } from "./import-preview.interceptor";
import { runImportPreview } from "./import-preview-process";
import { ABANDONED_UPLOAD_RETENTION_MS, activeStoredCacheImport, claimFailedImportRetry, failedImportRetryCutoff, reserveImportStorage, storedCacheImport, uploadMaxBytes, visibleImport } from "./import-storage";

export function importSourceFor(fileName: string, fileType: ImportFileType, purpose?: string) {
  if (purpose === "finds") return ImportSource.MY_FINDS_GPX;
  if (purpose === "hides") return ImportSource.MY_HIDES_GPX;
  if (purpose === "travel" || purpose === "cache-list") {
    return ImportSource.POCKET_QUERY;
  }
  const lower = fileName.toLowerCase();
  if (lower.includes("my_hides") || lower.includes("my-hides") || lower.includes("my hides")) {
    return ImportSource.MY_HIDES_GPX;
  }
  return fileType === ImportFileType.ZIP ? ImportSource.POCKET_QUERY : ImportSource.MY_FINDS_GPX;
}

@Controller("imports")
@UseGuards(AuthGuard)
export class ImportsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queue: ImportQueueService
  ) {}

  @Post("preview")
  @HttpCode(200)
  @SkipThrottle()
  @UseInterceptors(ImportPreviewInterceptor, FileInterceptor("file", previewUploadOptions))
  async preview(@CurrentUser() user: AuthUser, @UploadedFile() file?: Express.Multer.File, @Body("stage") stage?: string) {
    if (!file?.size) throw new BadRequestException("Choose a GPX or ZIP file");
    this.detectFileType(file.originalname);
    const profile = await this.prisma.geocachingProfile.findUnique({
      where: { userId: user.id },
      select: { gcUsername: true }
    });
    const { records, ...preview } = await runImportPreview({
      path: file.path, fileName: file.originalname, gcUsername: profile?.gcUsername, compare: stage === "1"
    });
    if (stage !== "1") return preview;
    if (records && !("previewUnavailable" in preview)) {
      const incoming = new Map<string, unknown>();
      for (const record of records) {
        const code = record.gcCode.toUpperCase();
        if (!incoming.has(code)) incoming.set(code, privateCacheRaw({}, {
          ...record, hiddenDate: record.hiddenDate ? new Date(record.hiddenDate) : null
        }).geostatsMetadata);
      }
      const [comparison] = await this.prisma.$queryRaw<CacheComparison[]>`
        SELECT count(*) FILTER (WHERE d.id IS NULL)::int AS added,
          count(*) FILTER (WHERE d.id IS NOT NULL AND d.raw->'geostatsMetadata' IS DISTINCT FROM i.value)::int AS changed,
          count(*) FILTER (WHERE d.id IS NOT NULL AND d.raw->'geostatsMetadata' = i.value)::int AS unchanged,
          count(*) FILTER (WHERE coalesce(i.value->>'name', i.key) = i.key
            OR i.value->>'cacheType' IS NULL OR i.value->>'country' IS NULL)::int AS incomplete
        FROM jsonb_each(${JSON.stringify(Object.fromEntries(incoming))}::jsonb) i
        LEFT JOIN caches c ON c.gc_code = i.key
        LEFT JOIN user_cache_data d ON d.cache_id = c.id AND d.user_id = ${user.id}`;
      preview.comparison = comparison;
    }
    const stored = await this.store(user, { ...file, buffer: await readFile(file.path) }, undefined, true);
    return { ...preview, previewId: stored.import.id };
  }

  @Post(":id/confirm")
  @UseInterceptors(FileInterceptor("unused", { limits: { files: 0, fields: 1, fieldSize: 32 } }))
  async confirm(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body("purpose") purpose: string) {
    if (!CACHE_IMPORT_MODES.some(({ value }) => value === purpose)) throw new BadRequestException("Choose an import type");
    const where = { id, userId: user.id, ...activeStoredCacheImport, purpose: "preview",
      status: ImportStatus.UPLOADED, updatedAt: { gt: new Date(Date.now() - ABANDONED_UPLOAD_RETENTION_MS) } };
    const row = await this.prisma.import.findFirst({ where });
    if (!row) throw new NotFoundException("Preview expired or already used. Select the file again.");
    const source = importSourceFor(row.fileName, this.detectFileType(row.fileName), purpose);
    const claimed = await this.prisma.import.updateMany({ where, data: { purpose, source, status: ImportStatus.QUEUED } });
    if (!claimed.count) throw new NotFoundException("Preview no longer available");
    return { import: { id, status: await this.submit({ ...row, source }) } };
  }

  @Post(":id/discard")
  async discard(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    const where = { id, userId: user.id, ...activeStoredCacheImport, purpose: "preview", status: ImportStatus.UPLOADED };
    const row = await this.prisma.import.findFirst({ where });
    if (row && (await this.prisma.import.updateMany({ where, data: { objectCleanupAttemptedAt: new Date() } })).count) {
      await this.storage.deleteObject(row.objectKey);
      await this.prisma.import.deleteMany({ where: { id, userId: user.id, purpose: "preview" } });
    }
    return { discarded: true };
  }

  @Post("upload")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: uploadMaxBytes() }
    })
  )
  async upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file?: Express.Multer.File,
    @Body("purpose") purpose?: string
  ) {
    return this.store(user, file, purpose, false);
  }

  private async store(user: AuthUser, file: Express.Multer.File | undefined, purpose: string | undefined, staging: boolean) {
    if (!file?.buffer.length) {
      throw new BadRequestException("Upload a GPX or ZIP file using the file field");
    }

    const fileType = this.detectFileType(file.originalname);
    if (purpose && purpose !== "travel" && !CACHE_IMPORT_MODES.some(({ value }) => value === purpose)) {
      throw new BadRequestException("Choose My Finds, My Hides, or Cache list");
    }
    const source = importSourceFor(file.originalname, fileType, purpose);
    const mode = purpose || (source === ImportSource.MY_HIDES_GPX ? "hides" : "finds");
    const objectKey = `${user.id}/${randomUUID()}${fileType === ImportFileType.ZIP ? ".zip" : ".gpx"}`;

    const created = await this.prisma.$transaction(async (tx) => {
      await reserveImportStorage(tx, user.id, file.buffer.length);
      return tx.import.create({
        data: {
          userId: user.id,
          fileName: file.originalname,
          fileType,
          source,
          purpose: staging ? "staging" : mode,
          status: ImportStatus.UPLOADED,
          objectKey,
          objectSizeBytes: file.buffer.length
        }
      });
    });

    const activeUpload = { id: created.id, ...activeStoredCacheImport, status: ImportStatus.UPLOADED };
    const claimedAt = new Date();
    const claimed = await this.prisma.import.updateMany({
      where: { ...activeUpload, updatedAt: { gt: new Date(claimedAt.getTime() - ABANDONED_UPLOAD_RETENTION_MS) } },
      data: { updatedAt: claimedAt }
    });
    if (!claimed.count || Date.now() - claimedAt.getTime() >= ABANDONED_UPLOAD_RETENTION_MS / 2) {
      throw new NotFoundException("Import reservation is no longer available");
    }
    try {
      await this.storage.putObject(objectKey, file.buffer, file.mimetype || "application/octet-stream");
    } catch {
      // The PUT may have succeeded despite the error. Keep the reservation
      // charged until scheduled cleanup confirms that the file is gone.
      await this.prisma.import.updateMany({
        where: activeUpload,
        data: {
          status: ImportStatus.FAILED,
          objectCleanupAttemptedAt: new Date(),
          errorMessage: "The file could not be stored. Upload it again to retry."
        }
      });
      throw new ServiceUnavailableException("The file could not be stored. Upload it again to retry.");
    }
    const queued = await this.prisma.import.updateMany({
      where: activeUpload,
      data: staging ? { purpose: "preview" } : { status: ImportStatus.QUEUED }
    });
    if (!queued.count) throw new NotFoundException("Import reservation is no longer available");

    return { import: { id: created.id, status: staging ? ImportStatus.UPLOADED : await this.submit(created) } };
  }

  @Post(":id/retry")
  async retry(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    const row = await this.prisma.$transaction((tx) => claimFailedImportRetry(tx, user.id, id));
    return { import: { id, status: await this.submit(row) } };
  }

  private async submit(row: { id: string; userId: string; source: string; objectKey: string }) {
    try {
      await this.queue.enqueue({ importId: row.id, userId: row.userId, source: row.source as ImportSource, objectKey: row.objectKey });
    } catch (error) {
      if (error instanceof ImportQueueRejectedError) {
        const failed = await this.prisma.import.updateMany({
          where: { id: row.id, status: ImportStatus.QUEUED },
          data: { status: ImportStatus.FAILED, errorMessage: "The import queue rejected this file. Retry the import from history." }
        });
        if (failed.count) return ImportStatus.FAILED;
      }
      // An uncertain enqueue keeps its database row and file. The periodic
      // reconciler can submit the same job ID again when the queue recovers.
    }
    return ImportStatus.QUEUED;
  }

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    const [imports, latestCompleted] = await Promise.all([
      this.prisma.import.findMany({
        where: { userId: user.id, ...visibleImport },
        orderBy: { createdAt: "desc" },
        take: 50
      }),
      this.prisma.import.findFirst({
        where: { userId: user.id, status: ImportStatus.COMPLETED },
        orderBy: { updatedAt: "desc" },
        select: { updatedAt: true }
      })
    ]);
    const cutoff = failedImportRetryCutoff();
    return {
      lastCompletedAt: latestCompleted?.updatedAt ?? null,
      imports: imports.map(({ leaseToken: _token, leaseExpiresAt: _expiry, objectKey, objectSizeBytes: _size, objectCleanupAttemptedAt, recoveryAttempts: _attempts, ...row }) => ({
        ...row,
        retryable: row.status === ImportStatus.FAILED && Boolean(objectKey) && !objectCleanupAttemptedAt && row.updatedAt > cutoff
          && storedCacheImport.fileType.in.some((type) => type === row.fileType)
          && storedCacheImport.source.in.some((source) => source === row.source)
      }))
    };
  }

  @Get("hub")
  async hub(@CurrentUser() user: AuthUser) {
    const [sources, issues] = await Promise.all([
      this.prisma.import.groupBy({
        by: ["source"], where: { userId: user.id, status: ImportStatus.COMPLETED }, _max: { updatedAt: true }
      }),
      this.prisma.$queryRaw<Array<{ code: string; missing: string[]; total: number }>>`
        WITH mine AS (
          SELECT cache_id FROM user_cache_data WHERE user_id = ${user.id}
          UNION SELECT cache_id FROM finds WHERE user_id = ${user.id}
          UNION SELECT cache_id FROM hides WHERE user_id = ${user.id}
          UNION SELECT cache_id FROM trackable_logs WHERE user_id = ${user.id} AND cache_id IS NOT NULL
        ), listings AS (
          SELECT c.gc_code AS code, CASE WHEN c.metadata_trusted THEN
            jsonb_build_object('name', c.name, 'latitude', c.latitude, 'longitude', c.longitude,
              'cacheType', c.cache_type, 'country', c.country)
            ELSE d.raw->'geostatsMetadata' END AS info
          FROM mine JOIN caches c ON c.id = mine.cache_id
          LEFT JOIN user_cache_data d ON d.cache_id = c.id AND d.user_id = ${user.id}
        ), gaps AS (
          SELECT code, array_remove(ARRAY[
            CASE WHEN coalesce(info->>'name', code) = code THEN 'name' END,
            CASE WHEN info->>'latitude' IS NULL OR info->>'longitude' IS NULL THEN 'coordinates' END,
            CASE WHEN info->>'cacheType' IS NULL THEN 'type' END,
            CASE WHEN info->>'country' IS NULL THEN 'country' END
          ], NULL) AS missing FROM listings
          UNION ALL
          SELECT DISTINCT t.gc_code, ARRAY['listing'] FROM trackable_logs t
          WHERE t.user_id = ${user.id} AND t.cache_id IS NULL AND t.gc_code ~ '^GC[A-Z0-9]+$'
            AND NOT EXISTS (SELECT 1 FROM listings WHERE code = t.gc_code)
          UNION ALL
          SELECT gc_code, array_remove(ARRAY[
            CASE WHEN nullif(trim(data->>'listingText'), '') IS NULL AND
              coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(data->'listingImageUrls') = 'array' THEN data->'listingImageUrls' END), 0) = 0 THEN 'puzzle text' END,
            CASE WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(
              CASE WHEN jsonb_typeof(data->'clues') = 'array' THEN data->'clues' ELSE '[]'::jsonb END
            ) hint WHERE hint ILIKE 'Listing hint:%' OR hint ILIKE 'Listing hint as shown on Geocaching:%') THEN 'no saved listing hint' END
          ], NULL) FROM mystery_workspaces WHERE owner_id = ${user.id} AND gc_code IS NOT NULL
        ), grouped AS (
          SELECT code, array_agg(DISTINCT field ORDER BY field) AS missing
          FROM gaps CROSS JOIN LATERAL unnest(missing) field GROUP BY code
        )
        SELECT code, missing, (count(*) OVER ())::int AS total FROM grouped
        ORDER BY cardinality(missing) DESC, code LIMIT 100`
    ]);
    return { sources: sources.map(row => ({ source: row.source, lastSync: row._max.updatedAt })),
      total: issues[0]?.total ?? 0, issues: issues.map(({ code, missing }) => ({ code, missing })) };
  }

  @Get(":id")
  async get(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    const found = await this.prisma.import.findFirst({
      where: { id, userId: user.id, ...visibleImport },
      include: { _count: { select: { finds: true } } }
    });
    if (!found) {
      throw new NotFoundException("Import not found");
    }
    const { leaseToken: _token, leaseExpiresAt: _expiry, objectSizeBytes: _size, objectCleanupAttemptedAt: _cleanup, recoveryAttempts: _attempts, ...visible } = found;
    return { import: visible };
  }

  private detectFileType(fileName: string): ImportFileType {
    const lower = fileName.toLowerCase();
    if (lower.endsWith(".gpx")) {
      return ImportFileType.GPX;
    }
    if (lower.endsWith(".zip")) {
      return ImportFileType.ZIP;
    }
    throw new BadRequestException("Only GPX and ZIP files are supported");
  }
}
