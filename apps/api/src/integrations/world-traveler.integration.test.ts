import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@geostats/db";
import type { PrismaService } from "../common/prisma.service";
import { WorldTravelerService } from "./world-traveler.service";

const databaseUrl = process.env.GEOSTATS_TEST_DATABASE_URL;

test("World Traveler sync uses unique local find days and excludes home dates", {
  skip: !databaseUrl,
  timeout: 25_000,
}, async () => {
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } });
  const service = new WorldTravelerService(prisma as PrismaService);
  const suffix = randomUUID();
  const userIds = [`traveler-${suffix}`, `other-${suffix}`];
  const [userId, otherUserId] = userIds;
  const homeCacheId = `home-${suffix}`;
  const awayCacheId = `away-${suffix}`;
  const cacheIds = [homeCacheId, awayCacheId];
  const gcCodeSuffix = suffix.replaceAll("-", "").toUpperCase();
  const find = (ownerId: string, cacheId: string, localDay: string, utcTime: string) => ({
    userId: ownerId,
    cacheId,
    foundDate: new Date(localDay),
    foundAt: new Date(utcTime),
    importedFrom: "MY_FINDS_GPX" as const,
  });

  try {
    await prisma.user.createMany({
      data: userIds.map((id) => ({ id, email: `${id}@example.test`, username: id })),
    });
    await prisma.cache.createMany({
      data: [
        {
          id: homeCacheId,
          gcCode: `GCH${gcCodeSuffix}`,
          name: "Home",
          latitude: 59,
          longitude: 18,
          country: "Sweden",
          metadataTrusted: true,
          publicListingConfirmed: true,
        },
        { id: awayCacheId, gcCode: `GCA${gcCodeSuffix}`, name: "Away", latitude: 48, longitude: 2 },
      ],
    });
    await prisma.userCacheData.createMany({
      data: [
        { userId, cacheId: awayCacheId, raw: { geostatsMetadata: { country: "France" } } },
        { userId: otherUserId, cacheId: awayCacheId, raw: { geostatsMetadata: { country: "Germany" } } },
      ],
    });
    await prisma.find.createMany({
      data: [
        find(userId, homeCacheId, "2025-01-05", "2025-01-05T12:00:00Z"),
        find(userId, awayCacheId, "2025-02-02", "2025-02-01T23:30:00Z"),
        find(userId, awayCacheId, "2025-02-02", "2025-02-02T10:00:00Z"),
        find(userId, awayCacheId, "2025-03-10", "2025-03-10T12:00:00Z"),
        find(otherUserId, awayCacheId, "2025-04-04", "2025-04-04T12:00:00Z"),
      ],
    });

    const options = { includeVisitDates: true, excludeVisitDatesFor: "SE" };
    const feed = await service.getVisitedCountriesFeed(userId, options);
    assert.deepEqual(feed.countries, ["FR", "SE"]);
    assert.deepEqual(feed.visitDates, { FR: ["2025-02-02", "2025-03-10"] });
    assert.deepEqual((await service.getVisitedCountriesFeed(otherUserId, options)).visitDates, {
      DE: ["2025-04-04"],
    });

    await prisma.find.create({
      data: find(userId, homeCacheId, "2025-05-01", "2025-05-01T12:00:00Z"),
    });
    const updated = await service.getVisitedCountriesFeed(userId, options);
    assert.equal(updated.revision, feed.revision);
    assert.deepEqual(updated.visitDates, feed.visitDates);
    const withHomeDates = await service.getVisitedCountriesFeed(userId, { includeVisitDates: true });
    assert.deepEqual(withHomeDates.visitDates?.SE, ["2025-01-05", "2025-05-01"]);
  } finally {
    try {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.cache.deleteMany({ where: { id: { in: cacheIds } } });
    } finally {
      await prisma.$disconnect();
    }
  }
});
