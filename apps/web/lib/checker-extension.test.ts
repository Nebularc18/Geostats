import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext, Script } from "node:vm";
import { schedulerFiles } from "./checker-extension.ts";
import { daily, nextRefresh, storageKey, retryKey } from "./checker-refresh.ts";

test("the next wake respects opt-in, last success, retries and disabling", () => {
  const keys = new Map<string, string>([["unrelated", "0"]]);
  const storage = {
    get length() {
      return keys.size;
    },
    key: (i: number) => [...keys.keys()][i],
    getItem: (key: string) => keys.get(key) ?? null,
  } as Storage;
  assert.equal(nextRefresh(storage), Infinity);
  keys.set(storageKey("one"), "0");
  assert.equal(nextRefresh(storage), 0);
  keys.set(storageKey("one"), "100");
  keys.set(storageKey("two"), "110");
  assert.equal(nextRefresh(storage), daily + 100);
  keys.set(retryKey("one"), String(daily + 500));
  assert.equal(nextRefresh(storage), daily + 110);
  keys.delete(storageKey("one"));
  keys.delete(storageKey("two"));
  assert.equal(nextRefresh(storage), Infinity);
});

test("extension scopes alarms and closes only its own background tab", async () => {
  const origin = "https://geo.example";
  const files = schedulerFiles(origin);
  const manifest = JSON.parse(files["manifest.json"]);
  assert.deepEqual(manifest.permissions, ["alarms", "storage"]);
  assert.deepEqual(manifest.content_scripts[0].matches, [origin + "/*"]);
  new Script(files["schedule.js"]);
  assert.throws(() => schedulerFiles("http://insecure.example"));
  const events: Record<string, Function> = {};
  const event = (name: string) => ({
    addListener: (fn: Function) => (events[name] = fn),
  });
  const state: Record<string, unknown> = {};
  const store = {
    set: async (value: object) => Object.assign(state, value),
    get: async () => state,
  };
  let alarm: number | null = null;
  const opened: string[] = [];
  const closed: number[] = [];
  let status = "active";
  const chrome = {
    runtime: {
      id: "extension",
      onMessage: event("message"),
      onStartup: event("startup"),
    },
    alarms: {
      onAlarm: event("alarm"),
      create: async (_: string, opts: { when: number }) => (alarm = opts.when),
      clear: async () => (alarm = null),
    },
    storage: { session: store, local: store },
    tabs: {
      create: async (opts: { active: boolean; url: string }) => {
        assert.equal(opts.active, false);
        opened.push(opts.url);
        return { id: 123 };
      },
      sendMessage: async (id: number) => (id === 123 ? status : undefined),
      remove: (id: number) => closed.push(id),
    },
  };
  const navigator = { onLine: false };
  runInNewContext(files["worker.js"], { chrome, URL, navigator });
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const sender = {
    id: "extension",
    tab: { id: 123 },
    url: origin + "/checker-refresh",
  };
  const due = Date.now() + daily;
  events.message({ due }, { ...sender, url: "https://other.example/" });
  await settle();
  assert.equal(alarm, null);
  events.message({ due }, sender);
  await settle();
  assert.equal(alarm, due);
  alarm = null;
  await events.startup();
  assert.equal(alarm, due);
  events.alarm({ name: "checker-refresh" });
  await settle();
  assert.deepEqual(opened, []);
  assert.ok(Number(alarm) > Date.now());
  navigator.onLine = true;
  events.alarm({ name: "checker-refresh" });
  await settle();
  assert.deepEqual(opened, [sender.url]);
  events.alarm({ name: "checker-refresh" });
  await settle();
  assert.deepEqual(opened, [sender.url]);
  events.message({ done: true }, { ...sender, tab: { id: 456 } });
  await settle();
  assert.equal(closed.length, 0);
  status = "stopped";
  events.alarm({ name: "checker-refresh" });
  await settle();
  assert.deepEqual(closed, [123]);
  assert.deepEqual(opened, [sender.url, sender.url]);
  closed.length = 0;
  events.message({ done: true, due: null }, sender);
  await settle();
  assert.deepEqual(closed, [123]);
  assert.equal(alarm, null);
});

test("the content script forwards schedule changes and completion from the runner", () => {
  const origin = "https://geo.example";
  let ping!: () => string | undefined;
  const observers: (() => void)[] = [];
  const attributes = new Map<string, string>();
  const messages: { due?: number | null; done?: boolean }[] = [];
  runInNewContext(schedulerFiles(origin)["schedule.js"], {
    location: new URL(origin + "/checker-refresh"),
    document: {
      documentElement: {
        getAttribute: (name: string) => attributes.get(name) ?? null,
        hasAttribute: (name: string) => attributes.has(name),
      },
    },
    MutationObserver: class {
      constructor(fn: () => void) {
        observers.push(fn);
      }
      observe() {}
      disconnect() {}
    },
    setTimeout() {},
    chrome: {
      runtime: {
        onMessage: {
          addListener(
            listener: (
              message: object,
              sender: object,
              respond: (status: string) => void,
            ) => void,
          ) {
            ping = () => {
              let response: string | undefined;
              listener({ running: true }, {}, (value) => (response = value));
              return response;
            };
          },
        },
        sendMessage: (msg: object) => messages.push({ ...msg }),
      },
    },
  });
  assert.deepEqual(messages, []);
  attributes.set("data-geostats-next-refresh", "123456789");
  observers[0]();
  observers[0]();
  attributes.set("data-geostats-refresh-running", "true");
  assert.equal(ping(), "active");
  attributes.delete("data-geostats-refresh-running");
  assert.equal(ping(), "stopped");
  attributes.set("data-geostats-next-refresh", "off");
  observers[0]();
  attributes.set("data-refresh-settled", "true");
  observers[1]();
  assert.deepEqual(messages, [
    { due: 123456789 },
    { due: null },
    { done: true },
  ]);
});
