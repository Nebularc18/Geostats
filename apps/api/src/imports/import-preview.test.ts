import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { Module } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AuthService } from "../auth/auth.service";
import { PrismaService } from "../common/prisma.service";
import { ImportQueueService } from "../queue/import-queue.service";
import { StorageService } from "../storage/storage.service";
import { ImportPreviewInterceptor } from "./import-preview.interceptor";
import { ImportsController } from "./imports.controller";

const fixture = `<gpx><wpt lat="56" lon="15"><name>GC123</name>
  <groundspeak:cache><groundspeak:name>Cache</groundspeak:name><groundspeak:owner>second</groundspeak:owner></groundspeak:cache>
</wpt></gpx>`;

test("preview isolates accounts, parses multipart files, and hands off files beyond the preview budget", async () => {
  let releaseProfile!: () => void;
  const profileReady = new Promise<void>((resolve) => { releaseProfile = resolve; });
  let profileRequested!: () => void;
  const profileStarted = new Promise<void>((resolve) => { profileRequested = resolve; });

  @Module({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1 }])],
    controllers: [ImportsController],
    providers: [
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      ImportPreviewInterceptor,
      { provide: AuthService, useValue: {
        verify: async (token: string) => ({ id: token, username: token })
      } },
      { provide: PrismaService, useValue: { geocachingProfile: { findUnique: async ({ where }: { where: { userId: string } }) => {
        if (where.userId === "first") {
          profileRequested();
          await profileReady;
        }
        return { gcUsername: where.userId };
      } } } },
      { provide: ImportQueueService, useValue: {} },
      { provide: StorageService, useValue: {} }
    ]
  })
  class PreviewTestModule {}

  const app = await NestFactory.create(PreviewTestModule, { logger: ["error"] });
  await app.listen(0, "127.0.0.1");
  const url = `${await app.getUrl()}/imports/preview`;
  const preview = (account: string, name: string, content: string = fixture) => {
    const body = new FormData();
    body.append("file", new Blob([content]), name);
    return fetch(url, { method: "POST", headers: { Authorization: `Bearer ${account}` }, body });
  };
  const previousImportLimit = process.env.IMPORT_MAX_BYTES;

  try {
    const first = preview("first", "renamed.gpx");
    await Promise.race([
      profileStarted,
      first.then((response) => assert.fail(`Preview ended before reading the profile: ${response.status}`))
    ]);
    const duplicate = await preview("first", "renamed.gpx");
    assert.equal(duplicate.status, 429);
    assert.match((await duplicate.json() as { message: string }).message, /in progress/);

    const second = await preview("second", "renamed.gpx");
    assert.equal(second.status, 200);
    assert.deepEqual(await second.json(), { suggestedMode: "hides", caches: 1, finds: 0, ownedCaches: 1, skippedWaypoints: 0 });

    releaseProfile();
    const firstResult = await first;
    assert.equal(firstResult.status, 200);
    assert.equal((await firstResult.json() as { suggestedMode: string | null }).suggestedMode, null);
    const invalidGpx = await preview("first", "file.gpx", "<gpx/>");
    assert.equal(invalidGpx.status, 400);
    assert.match((await invalidGpx.json() as { message: string }).message, /No GPX waypoints/);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const invalid = await preview("first", "file.txt");
      assert.equal(invalid.status, 400);
      await invalid.body?.cancel();
    }
    const throttled = await preview("first", "renamed.gpx");
    assert.equal(throttled.status, 429);
    assert.match((await throttled.json() as { message: string }).message, /Too many import previews/);
    const otherAccount = await preview("second", "renamed.gpx");
    assert.equal(otherAccount.status, 200);
    await otherAccount.body?.cancel();

    process.env.IMPORT_MAX_BYTES = String(32 * 1024 * 1024);
    const largeGpx = fixture.replace("</gpx>", `${" ".repeat(15 * 1024 * 1024)}</gpx>`);
    const largePreview = await preview("second", "large.gpx", largeGpx);
    assert.equal(largePreview.status, 200);
    assert.deepEqual(await largePreview.json(), { previewUnavailable: true });
  } finally {
    if (previousImportLimit === undefined) delete process.env.IMPORT_MAX_BYTES;
    else process.env.IMPORT_MAX_BYTES = previousImportLimit;
    releaseProfile();
    await app.close();
  }
});
