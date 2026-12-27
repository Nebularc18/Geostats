import "reflect-metadata";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { Module } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AuthService } from "../auth/auth.service";
import { PrismaService } from "../common/prisma.service";
import { ImportQueueService } from "../queue/import-queue.service";
import { StorageService } from "../storage/storage.service";
import { ImportPreviewInterceptor } from "./import-preview.interceptor";
import { runImportPreview } from "./import-preview-process";
import { ImportsController } from "./imports.controller";

const fixture = `<gpx><wpt lat="56" lon="15"><name>GC123</name>
  <groundspeak:cache><groundspeak:name>Cache</groundspeak:name><groundspeak:owner>second</groundspeak:owner></groundspeak:cache>
</wpt></gpx>`;

test("preview isolates accounts and keeps imports available when preview capacity is exhausted", async () => {
  let releaseProfile!: () => void;
  const profileReady = new Promise<void>((resolve) => { releaseProfile = resolve; });
  const heldProfiles = new Map<string, () => void>();
  const firstProfileStarted = new Promise<void>((resolve) => { heldProfiles.set("first", resolve); });
  const secondProfileStarted = new Promise<void>((resolve) => { heldProfiles.set("second", resolve); });
  const tx = {
    $queryRaw: async () => [{ id: "third" }],
    import: {
      count: async () => 0,
      aggregate: async () => ({ _count: { _all: 0, objectSizeBytes: 0 }, _sum: { objectSizeBytes: null } }),
      create: async ({ data }: { data: { purpose: string; userId: string } }) => {
        assert.equal(data.purpose, "cache-list");
        assert.equal(data.userId, "third");
        return { id: "import-1", ...data };
      }
    }
  };
  const queued: string[] = [];

  @Module({
    imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1 }])],
    controllers: [ImportsController],
    providers: [
      { provide: APP_GUARD, useClass: ThrottlerGuard },
      ImportPreviewInterceptor,
      { provide: AuthService, useValue: {
        verify: async (token: string) => ({ id: token, username: token })
      } },
      { provide: PrismaService, useValue: {
        geocachingProfile: { findUnique: async ({ where }: { where: { userId: string } }) => {
          const started = heldProfiles.get(where.userId);
          if (started) {
            started();
            await profileReady;
          }
          return { gcUsername: where.userId };
        } },
        $transaction: (run: (transaction: typeof tx) => unknown) => run(tx),
        import: { updateMany: async () => ({ count: 1 }) }
      } },
      { provide: ImportQueueService, useValue: { enqueue: async ({ userId }: { userId: string }) => { queued.push(userId); } } },
      { provide: StorageService, useValue: { putObject: async () => undefined } }
    ]
  })
  class PreviewTestModule {}

  const app = await NestFactory.create(PreviewTestModule, { logger: ["error"] });
  await app.listen(0, "127.0.0.1");
  const url = `${await app.getUrl()}/imports`;
  const preview = (account: string, name: string, content: string = fixture) => {
    const body = new FormData();
    body.append("file", new Blob([content]), name);
    return fetch(`${url}/preview`, { method: "POST", headers: { Authorization: `Bearer ${account}` }, body });
  };
  const previousImportLimit = process.env.IMPORT_MAX_BYTES;

  try {
    const first = preview("first", "renamed.gpx");
    await Promise.race([
      firstProfileStarted,
      first.then((response) => assert.fail(`Preview ended before reading the profile: ${response.status}`))
    ]);
    const duplicate = await preview("first", "renamed.gpx");
    assert.equal(duplicate.status, 429);
    assert.match((await duplicate.json() as { message: string }).message, /in progress/);

    const secondRequest = preview("second", "renamed.gpx");
    await Promise.race([
      secondProfileStarted,
      secondRequest.then((response) => assert.fail(`Second preview ended before reading the profile: ${response.status}`))
    ]);
    const busy = await preview("third", "renamed.gpx");
    assert.equal(busy.status, 200);
    assert.deepEqual(await busy.json(), { previewUnavailable: true });
    assert.deepEqual(queued, []);

    const upload = new FormData();
    upload.append("file", new Blob([fixture]), "renamed.gpx");
    upload.append("purpose", "cache-list");
    const importResponse = await fetch(`${url}/upload`, { method: "POST", headers: { Authorization: "Bearer third" }, body: upload });
    assert.equal(importResponse.status, 201);
    assert.deepEqual(await importResponse.json(), { import: { id: "import-1", status: "QUEUED" } });
    assert.deepEqual(queued, ["third"]);

    releaseProfile();
    const second = await secondRequest;
    assert.equal(second.status, 200);
    assert.deepEqual(await second.json(), { suggestedMode: "hides", caches: 1, finds: 0, ownedCaches: 1, skippedWaypoints: 0 });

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

test("runImportPreview settles with previewUnavailable when fork emits error without close", async () => {
  const fakeChild = Object.assign(new EventEmitter(), {
    kill: () => false,
    send: (_message: unknown, callback?: (error: Error | null) => void) => {
      queueMicrotask(() => {
        fakeChild.emit("error", new Error("spawn ENOENT"));
        callback?.(null);
      });
      return true;
    }
  });

  const result = await runImportPreview(
    { path: "/tmp/nonexistent.gpx", fileName: "nonexistent.gpx" },
    { forkProcess: (() => fakeChild) as any, timeoutMs: 5_000 }
  );

  assert.deepEqual(result, { previewUnavailable: true });
});
