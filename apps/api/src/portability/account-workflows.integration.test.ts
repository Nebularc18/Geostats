import { MAX_JOURNAL_ENTRIES, MAX_JOURNAL_PHOTO_BYTES } from "../map/journal-capacity";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@geostats/db";
import { portableParts, normalizeTravelPlan, travelPlanGpx } from "@geostats/shared";
import { PrismaService } from "../common/prisma.service";
import { FieldController } from "../map/field.controller";
import { TravelPlansController } from "../map/travel-plans.controller";
import { MysteriesController } from "../mysteries/mysteries.controller";
import { PortabilityService } from "./portability.service";

const databaseUrl = process.env.GEOSTATS_TEST_DATABASE_URL;

test("account trips and private checkers survive a repeat restore, with account and revision isolation", {
  skip: !databaseUrl,
  timeout: 25_000
}, async () => {
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl! } } }) as PrismaService;
  const suffix = randomUUID().replaceAll("-", "");
  const source = { id: `source-${suffix}`, email: `source-${suffix}@example.test`, username: `source-${suffix}` };
  const destination = { id: `destination-${suffix}`, email: `destination-${suffix}@example.test`, username: `destination-${suffix}` };
  const gcCode = `GC${suffix.slice(0, 12).toUpperCase()}`;
  const trips = new TravelPlansController(prisma);
  const mysteries = new MysteriesController(prisma);
  const portability = new PortabilityService(prisma, {} as never);

  try {
    await prisma.user.createMany({ data: [source, destination] });
    const trip = normalizeTravelPlan({
      id: "local-trip", name: "Field trip", createdAt: "2026-01-01", mode: "nearby", radiusKm: 10,
      origin: { label: "Start", latitude: 59, longitude: 18 },
      caches: [
        { id: "point-1", gcCode, name: "Puzzle & route", latitude: 59.01, longitude: 18, distanceKm: 1 },
        { id: "point-2", gcCode: "GC2", name: "Second stop", latitude: 59.02, longitude: 18, distanceKm: 2 }
      ]
    })!;
    assert.ok(trip);
    await trips.migrate(source, [trip]);
    await trips.migrate(source, [trip]);
    assert.equal((await trips.list(source)).plans.length, 1);
    assert.deepEqual((await trips.list(destination)).plans, []);
    const reordered = { ...trip, caches: [...trip.caches].reverse() };
    await trips.save(source, trip.id, { plan: reordered, version: 1 });
    await assert.rejects(trips.save(source, trip.id, { plan: trip, version: 1 }), /changed on another device/);
    assert.match(travelPlanGpx(reordered), /Puzzle &amp; route/);

    const legacyRegions = Array.from({ length: 257 }, (_, index) => `Region ${index}`);
    await prisma.challengeChecker.create({ data: {
      userId: source.id, gcCode, name: "Find one", publicSlug: `published-${suffix}`,
      publishedAt: new Date(), rules: [{ type: "PROJECT_GC_NUMBER", minimum: 1, filters: [{ regions: legacyRegions }] }]
    } });
    const field = new FieldController(prisma);
    await field.create(source, { kind: "DNF", title: gcCode, day: "2026-01-03", note: "Check the trail", photo: "data:image/jpeg;base64,YQ==" });
    assert.deepEqual(await field.entries(destination), []);
    const club = await field.start(source, { title: "Test outing", codes: [gcCode] });
    const invite = (await field.list(source))[0]!.invite!;
    await assert.rejects(field.vote(destination, club.id, { votes: [gcCode], completed: [], message: "" }));
    await field.join(destination, { invite });
    await field.vote(destination, club.id, { votes: [gcCode], completed: [], message: "Ready" });
    assert.equal((await field.list(destination))[0]!.invite, undefined);
    assert.equal((await field.list(source))[0]!.members.length, 2);
    const backup = await portability.exportData(source);
    assert.equal(backup.data.fieldEntries.length, 1);
    assert.ok(!JSON.stringify(backup).includes(invite));
    assert.equal(backup.version, 2);
    assert.deepEqual(backup.data.travelPlans, [reordered]);
    assert.ok(!JSON.stringify(backup).includes(`published-${suffix}`));
    const serialized = JSON.stringify(backup);
    const large = JSON.parse(serialized);
    large.data.caches.push({ gcCode, raw: { description: "Å".repeat(9000) } });
    const parts = portableParts(large, 20000);
    assert.equal(parts.length, 2);
    for (const part of parts) {
      assert.ok(Buffer.byteLength(part) < 20000);
      await portability.importData(source, part);
    }
    const restoredLibrary = await portability.exportData(source);
    assert.equal((restoredLibrary.data.caches.find(c => c.gcCode === gcCode)?.raw as any).description.length, 9000);
    const first = await portability.importData(destination, serialized);
    assert.equal(first.imported.challengeCheckers, 1);
    assert.equal(first.imported.travelPlans, 1);
    const repeated = await portability.importData(destination, serialized);
    assert.equal(repeated.imported.challengeCheckers, 0);
    assert.equal(repeated.imported.travelPlans, 0);
    const journal = await field.entries(destination);
    assert.equal(journal.length, 1);
    assert.equal(journal[0]!.note, "Check the trail");
    assert.equal((await field.photo(source, journal[0]!.id)).photo, null);
    assert.equal((await field.photo(destination, journal[0]!.id)).photo, "data:image/jpeg;base64,YQ==");
    const entry = { kind: "Trip", title: "Day trip", day: "2026-01-01", note: "" };
    await prisma.fieldEntry.createMany({
      data: Array.from({ length: MAX_JOURNAL_ENTRIES - 2 }, () => ({ ...entry, userId: destination.id })),
    });
    const attempts = await Promise.allSettled([field.create(destination, entry), field.create(destination, entry)]);
    assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
    await assert.rejects(field.create(destination, entry), /Journal limit/);
    await portability.importData(destination, serialized);
    const extra = structuredClone(backup);
    extra.data.fieldEntries[0]!.portableId = "extra";
    await assert.rejects(portability.importData(destination, JSON.stringify(extra)), /Journal limit/);
    assert.equal(await prisma.fieldEntry.count({ where: { userId: destination.id } }), MAX_JOURNAL_ENTRIES);
    await prisma.fieldEntry.deleteMany({ where: { userId: destination.id, portableId: null } });
    await prisma.$executeRaw`UPDATE "FieldEntry" SET photo = repeat('a', ${MAX_JOURNAL_PHOTO_BYTES}::int)
      WHERE "userId" = ${destination.id}`;
    await assert.rejects(field.create(destination, { ...entry, photo: "data:image/jpeg;base64,YQ==" }), /24 MiB/);
    await prisma.fieldEntry.update({ where: { id: journal[0]!.id }, data: { photo: "data:image/jpeg;base64,YQ==" } });
    assert.deepEqual((await trips.list(destination)).plans[0]?.caches, reordered.caches);
    const restored = await prisma.challengeChecker.findFirstOrThrow({ where: { userId: destination.id } });
    assert.equal(restored.publicSlug, null);
    assert.equal(restored.publishedAt, null);
    assert.deepEqual((restored.rules as Array<{ filters: Array<{ regions: string[] }> }>)[0]?.filters[0]?.regions, legacyRegions);

    await trips.remove(destination, trip.id, 1);
    await trips.migrate(destination, [trip]);
    await portability.importData(destination, serialized);
    assert.deepEqual((await trips.list(destination)).plans, []);

    const mystery = { id: "local-mystery", gcCode, name: "Fixture puzzle", notes: "Original" };
    await mysteries.update(source, mystery.id, { mystery, baseRevision: 0, revision: 1 });
    const serverEdit = { ...mystery, notes: "Server edit" };
    await mysteries.update(source, mystery.id, { mystery: serverEdit, baseRevision: 1, revision: 2 });
    const response = await mysteries.update(source, mystery.id, {
      mystery: { ...mystery, notes: "Device edit" }, baseRevision: 1, revision: 2
    });
    assert.equal(response.revision, 2);
    assert.deepEqual(response.mystery, serverEdit);
    const share = { recipientId: destination.id, mystery: { ...serverEdit, notes: "Latest edit to share" } };
    await assert.rejects(mysteries.share(source, mystery.id, { ...share, baseRevision: 1, revision: 2 }), /changed on another device/);
    assert.equal(await prisma.mysteryShare.count({ where: { recipientId: destination.id } }), 0);
    const granted = await mysteries.share(source, mystery.id, { ...share, baseRevision: 2, revision: 3 });
    const retried = await mysteries.share(source, mystery.id, { ...share, baseRevision: 2, revision: 3 });
    assert.equal(granted.revision, 3);
    assert.equal(retried.revision, 3);
    const grant = await prisma.mysteryShare.findFirstOrThrow({ where: { recipientId: destination.id }, include: { mystery: true } });
    assert.deepEqual(grant.mystery.data, share.mystery);
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [source.id, destination.id] } } });
    await prisma.cache.deleteMany({ where: { gcCode } });
    await prisma.$disconnect();
  }
});
