import { AuthUser } from "@geostats/shared";
import { personalCacheMetadata, privateCacheRaw, Prisma } from "@geostats/db";
import { Body, Controller, Get, Post, Query, UseGuards } from "@nestjs/common";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import { PrismaService } from "../common/prisma.service";
import { libraryData } from "./library-data";

class Capture {
  @Matches(/^GC[A-Z0-9]{1,15}$/) gcCode!: string;
  @IsString() @MaxLength(200) name!: string;
  @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @IsNumber() @Min(-180) @Max(180) longitude!: number;
}
class Batch {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => Capture)
  caches!: Capture[];
}
@Controller("library")
@UseGuards(AuthGuard)
export class LibraryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async page(@CurrentUser() user: AuthUser, @Query("after") after?: string) {
    const userId = user.id;
    const records = await this.prisma.userCacheData.findMany({
      where: { userId, ...(after && { id: { gt: after } }) },
      orderBy: { id: "asc" },
      take: 500,
      select: {
        id: true,
        updatedAt: true,
        raw: true,
        cache: {
          include: {
            finds: { where: { userId }, select: { id: true }, take: 1 },
            hides: { where: { userId }, select: { id: true }, take: 1 },
            corrections: {
              where: { userId },
              select: { latitude: true, longitude: true },
              take: 1,
            },
          },
        },
      },
    });
    return {
      after: records.length === 500 ? records.at(-1)?.id : null,
      caches: records.map(({ cache: shared, raw, updatedAt }) => {
        const personal = personalCacheMetadata(shared, raw);
        const c = { ...shared, ...personal };
        const correction = c.corrections[0];
        const point = correction ?? (shared.metadataTrusted ? shared : personal);
        const { foundInGsak, ownedInGsak, ...info } = libraryData(raw);
        return {
          ...info,
          gcCode: c.gcCode,
          name: c.name,
          country: c.country,
          county: c.county,
          cacheType: c.cacheType,
          difficulty: c.difficulty,
          terrain: c.terrain,
          updatedAt,
          found: !!c.finds.length || foundInGsak,
          owned: ownedInGsak || !!c.hides.length,
          corrected: !!correction,
          latitude: point.latitude == null ? null : Number(point.latitude),
          longitude: point.longitude == null ? null : Number(point.longitude),
        };
      }),
    };
  }

  @Post("capture")
  async capture(@CurrentUser() user: AuthUser, @Body() batch: Batch) {
    const rows = [
      ...new Map(batch.caches.map((row) => [row.gcCode, row])).values(),
    ];
    return this.prisma.$transaction(async (tx) => {
      const data = [];
      for (const { gcCode, name, latitude, longitude } of rows) {
        const cache = await tx.cache.upsert({
          where: { gcCode },
          create: {
            gcCode,
            name: gcCode,
            metadataTrusted: false,
            latitude: 0,
            longitude: 0,
          },
          update: {},
        });
        data.push({
          cacheId: cache.id,
          userId: user.id,
          raw: privateCacheRaw(
            { source: "browser" },
            { name: name.trim() || gcCode, latitude, longitude },
          ) as Prisma.InputJsonValue,
        });
      }
      // Captures are intentionally sparse. A simultaneous GPX import always wins.
      const { count } = await tx.userCacheData.createMany({
        data,
        skipDuplicates: true,
      });
      return { added: count, existing: rows.length - count };
    });
  }
}
