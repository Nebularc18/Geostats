import assert from "node:assert/strict";
import test from "node:test";
import { createCacheImportFlow, pickAndUploadDocument, type CacheImportState, type UploadKind } from "./upload";

function uploadHarness(kind: UploadKind, overrides: Record<string, unknown> = {}) {
  const messages: string[] = [];
  const requests: Array<{ path: string; body: FormData }> = [];
  let pickerOptions: { type: string[]; copyToCacheDirectory: true } | undefined;
  let refreshes = 0;
  const dependencies = {
    pick: async (options: { type: string[]; copyToCacheDirectory: true }) => {
      pickerOptions = options;
      return {
        canceled: false as const,
        assets: [{
          name: kind === "cache" ? "my-finds.gpx" : "owner-logs.csv",
          uri: "file:///picked-file",
          mimeType: kind === "cache" ? "application/gpx+xml" : "text/csv"
        }]
      };
    },
    createFile: () => new Blob(["file contents"], { type: kind === "cache" ? "application/gpx+xml" : "text/csv" }),
    request: async (path: string, body: FormData) => {
      requests.push({ path, body });
    },
    refresh: async () => {
      refreshes += 1;
    },
    onMessage: (message: string) => messages.push(message),
    ...overrides
  };
  return { dependencies, messages, requests, pickerOptions: () => pickerOptions, refreshes: () => refreshes };
}

test("GPX uploads use a cached document and the imports multipart endpoint", async () => {
  const harness = uploadHarness("cache");

  const result = await pickAndUploadDocument("cache", harness.dependencies);

  assert.equal(result, "uploaded");
  assert.deepEqual(harness.pickerOptions(), {
    type: ["application/gpx+xml", "application/zip", "text/xml", "*/*"],
    copyToCacheDirectory: true
  });
  assert.equal(harness.requests[0]?.path, "/imports/upload");
  const file = harness.requests[0]?.body.get("file") as Blob & { name?: string };
  assert.equal(file.name, "my-finds.gpx");
  assert.equal(await file.text(), "file contents");
  assert.deepEqual(harness.messages, ["Uploading import...", "Import queued."]);
  assert.equal(harness.refreshes(), 1);
});

const cachePreview = { suggestedMode: null, caches: 1, finds: 0, ownedCaches: 0, skippedWaypoints: 0 };
const pickedZip = { canceled: false as const, assets: [{ name: "renamed.zip", uri: "file:///renamed.zip" }] };

function cacheFlowHarness(pick: () => Promise<typeof pickedZip | { canceled: true }> = async () => pickedZip) {
  const states: CacheImportState[] = [];
  const flow = createCacheImportFlow({ pick, createFile: () => new Blob(["zip contents"]) }, (state) => states.push(state));
  return { flow, state: () => states.at(-1) };
}

for (const [label, previewResult] of [
  ["ambiguous", cachePreview],
  ["unavailable", { previewUnavailable: true }]
] as const) {
  test(`Android requires a mode before confirming a ZIP with an ${label} preview`, async () => {
    const { flow, state } = cacheFlowHarness();
    const requests: Array<{ path: string; body: FormData; signal?: AbortSignal }> = [];
    async function request<T>(path: string, body: FormData, signal?: AbortSignal): Promise<T> {
      requests.push({ path, body, signal });
      return (path === "/imports/preview" ? previewResult : { import: { status: "QUEUED" } }) as T;
    }

    await flow.choose(request);
    assert.equal(state()?.review?.mode, null);
    assert.equal(await flow.confirm(request), false);
    assert.deepEqual(requests.map(({ path }) => path), ["/imports/preview"]);
    assert.equal(requests[0]?.body.has("purpose"), false);

    flow.setMode("cache-list");
    assert.equal(await flow.confirm(request), true);
    assert.deepEqual(requests.map(({ path }) => path), ["/imports/preview", "/imports/upload"]);
    assert.equal(requests[1]?.body.get("purpose"), "cache-list");
    assert.equal(requests[1]?.signal, undefined);
    for (const { body } of requests) {
      const file = body.get("file") as File;
      assert.equal(file.name, "renamed.zip");
      assert.equal(await file.text(), "zip contents");
    }
    assert.equal(state()?.review, null);
    assert.equal(state()?.message?.text, "Import queued.");
    assert.equal(await flow.confirm(request), false);
  });
}

test("Android cancels a pending preview and discards a late response", async () => {
  const { flow, state } = cacheFlowHarness();
  let startPreview!: (signal: AbortSignal) => void;
  const started = new Promise<AbortSignal>((resolve) => { startPreview = resolve; });
  let completePreview!: (value: typeof cachePreview) => void;
  const pending = new Promise<typeof cachePreview>((resolve) => { completePreview = resolve; });
  async function request<T>(path: string, _body: FormData, signal?: AbortSignal): Promise<T> {
    assert.equal(path, "/imports/preview");
    assert.ok(signal);
    startPreview(signal);
    return (await pending) as T;
  }

  const choosing = flow.choose(request);
  const signal = await started;
  assert.equal(state()?.busy, "reading");
  flow.cancel();
  assert.equal(signal.aborted, true);
  completePreview(cachePreview);
  await choosing;
  assert.equal(state()?.review, null);
  assert.equal(state()?.busy, null);
  assert.equal(await flow.confirm(request), false);
});

test("Android can cancel a proposed import or dismiss the document picker without queueing", async () => {
  let dismiss = false;
  const { flow, state } = cacheFlowHarness(async () => dismiss ? { canceled: true } : pickedZip);
  let calls = 0;
  async function request<T>(path: string): Promise<T> {
    calls += 1;
    assert.equal(path, "/imports/preview");
    return { ...cachePreview, suggestedMode: "finds" } as T;
  }

  await flow.choose(request);
  assert.equal(state()?.review?.mode, "finds");
  dismiss = true;
  await flow.choose(request);
  assert.equal(state()?.review?.mode, "finds");
  flow.cancel();
  assert.equal(await flow.confirm(request), false);
  assert.equal(state()?.review, null);
  assert.equal(calls, 1);
});

test("trackable uploads explain missing cache records", async () => {
  const harness = uploadHarness("trackable", {
    request: async (path: string, body: FormData) => {
      harness.requests.push({ path, body });
      return { import: { unresolvedCaches: ["GC123", "GC456"] } };
    }
  });

  assert.equal(await pickAndUploadDocument("trackable", harness.dependencies), "uploaded");
  assert.match(harness.messages.at(-1) ?? "", /2 cache records are missing/);
  assert.match(harness.messages.at(-1) ?? "", /GSAK as GPX\/ZIP/);
});

test("CSV uploads use the owner-log endpoint", async () => {
  const harness = uploadHarness("csv", { createFile: () => new Blob(["owner logs"]) });

  const result = await pickAndUploadDocument("csv", harness.dependencies);

  assert.equal(result, "uploaded");
  assert.equal(harness.requests[0]?.path, "/collector/received-logs/csv");
  assert.equal((harness.requests[0]?.body.get("file") as Blob).type, "text/csv");
  assert.deepEqual(harness.messages, ["Uploading owner logs...", "Owner logs imported."]);
});

test("CSV uploads preserve accepted picker MIME types", async () => {
  const harness = uploadHarness("csv", {
    pick: async () => ({
      canceled: false as const,
      assets: [{ name: "owner-logs.csv", uri: "file:///picked-file", mimeType: "text/plain" }]
    }),
    createFile: () => new Blob(["owner logs"])
  });

  assert.equal(await pickAndUploadDocument("csv", harness.dependencies), "uploaded");
  assert.equal((harness.requests[0]?.body.get("file") as Blob).type, "text/plain");
});

test("CSV uploads normalize unsupported or missing picker MIME types", async () => {
  for (const mimeType of ["application/octet-stream", undefined]) {
    const harness = uploadHarness("csv", {
      pick: async () => ({
        canceled: false as const,
        assets: [{ name: "owner-logs.csv", uri: "file:///picked-file", mimeType }]
      }),
      createFile: () => new Blob(["owner logs"])
    });

    assert.equal(await pickAndUploadDocument("csv", harness.dependencies), "uploaded");
    assert.equal((harness.requests[0]?.body.get("file") as Blob).type, "text/csv");
  }
});

test("canceling the picker does not upload or refresh", async () => {
  const harness = uploadHarness("cache", { pick: async () => ({ canceled: true as const }) });

  const result = await pickAndUploadDocument("cache", harness.dependencies);

  assert.equal(result, "canceled");
  assert.equal(harness.requests.length, 0);
  assert.equal(harness.refreshes(), 0);
  assert.deepEqual(harness.messages, []);
});

test("picker and network failures are shown to the user", async () => {
  for (const overrides of [
    { pick: async () => { throw new Error("Picker unavailable"); } },
    { request: async () => { throw new Error("Upload rejected"); } }
  ]) {
    const harness = uploadHarness("cache", overrides);
    assert.equal(await pickAndUploadDocument("cache", harness.dependencies), "failed");
    assert.match(harness.messages.at(-1) ?? "", /Picker unavailable|Upload rejected/);
  }
});

test("a saved inbox file reuses its preview and queues without another file upload", async () => {
  const { flow } = cacheFlowHarness(async () => { throw new Error("Unexpected picker"); });
  const calls: string[] = [];
  async function request<T>(path: string, body: FormData) {
    calls.push(path);
    if (path === "/imports/preview") {
      assert.equal(body.get("stage"), "1");
      assert.ok(body.has("file"));
      return { ...cachePreview, previewId: "saved", suggestedMode: "finds" } as T;
    }
    assert.equal(body.has("file"), false);
    assert.equal(body.get("purpose"), "finds");
    return { import: { id: "saved", status: "QUEUED" } } as T;
  }
  await flow.choose(request, pickedZip.assets[0]);
  assert.equal(await flow.confirm(request), true);
  assert.deepEqual(calls, ["/imports/preview", "/imports/saved/confirm"]);
});

test("cancel releases the staged file without confirming it", async () => {
  const { flow } = cacheFlowHarness();
  const calls: string[] = [];
  await flow.choose(async <T>(path: string) => {
    calls.push(path);
    return { ...cachePreview, previewId: "temp" } as T;
  });
  flow.cancel();
  flow.dispose();
  assert.deepEqual(calls, ["/imports/preview", "/imports/temp/discard"]);
});

test("confirm finishes onQueued and returns true even if the screen disposes mid-request", async () => {
  const queued: string[] = [];
  const states: CacheImportState[] = [];
  const flow = createCacheImportFlow(
    {
      pick: async () => pickedZip,
      createFile: () => new Blob(["zip contents"], { type: "application/zip" })
    },
    (state) => { states.push(state); },
    (id) => { queued.push(id); }
  );
  await flow.choose(async <T>() => ({ ...cachePreview, previewId: "saved", suggestedMode: "finds" }) as T);
  let resolveConfirm!: (value: { import: { id: string; status: string } }) => void;
  const confirmPromise = flow.confirm(<T>() => new Promise<T>((resolve) => {
    resolveConfirm = resolve as unknown as typeof resolveConfirm;
  }));
  flow.dispose();
  const stateCountAtDispose = states.length;
  resolveConfirm({ import: { id: "job-42", status: "QUEUED" } });
  assert.equal(await confirmPromise, true);
  assert.deepEqual(queued, ["job-42"]);
  assert.equal(states.length, stateCountAtDispose);
});
