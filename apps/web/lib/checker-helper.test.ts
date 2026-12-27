import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readCheckerRows } from "./checker-helper.ts";
import { userscript } from "./mystery-userscript.ts";

const element = (textContent: string, attrs: Record<string, string> = {}) => ({
  textContent,
  closest: () => null,
  getClientRects: () => [{}],
  getAttribute: (name: string) => attrs[name] ?? null,
  querySelector: () => null,
  matches: () => true,
});
function fixture(nodes: unknown[], country = "Sweden") {
  return {
    querySelectorAll: (selector: string) =>
      selector.startsWith("select") ? [] : nodes,
    querySelector: () => element(country),
  } as unknown as Document;
}

test("souvenir capture keeps dated records and drops ambiguous dates and unrelated attributes", () => {
  const page = fixture([
    element("2024-02-29", { "data-title": "Leap", "data-private": "never" }),
    element("2024-02-29", { "data-title": "Leap" }),
    element("May 3, 2025", { "data-title": "May" }),
    element("01/02/2025", { "data-title": "Ambiguous" }),
    element("2025-02-29", { "data-title": "Impossible" }),
  ]);
  assert.deepEqual(
    Object.values(readCheckerRows({ kind: "souvenirs", value: "" }, page)),
    [
      { title: "Leap", date_discovered: "2024-02-29" },
      { title: "May", date_discovered: "2025-05-03" },
    ],
  );
});

test("extremes require matching country and explicit meters", () => {
  const page = fixture([
    element("Highest GC123 Cache at 1660 m 1650 m"),
    element("Lowest GC234 -5 m"),
    element("Northernmost GC456 50 m"),
  ]);
  assert.deepEqual(
    Object.values(readCheckerRows({ kind: "extremes", value: "Sweden" }, page)),
    [
      { gccode: "GC123", elevation: 1650, country: "Sweden" },
      { gccode: "GC234", elevation: -5, country: "Sweden" },
    ],
  );
  assert.equal(
    Object.keys(readCheckerRows({ kind: "extremes", value: "Norway" }, page))
      .length,
    0,
  );
});

test("installed helper collects a requested list across pages and clears it after review", () => {
  const origin = "https://geo.example";
  const storage = new Map<string, string>();
  const root = new Map<string, string>();
  const handlers = new Map<string, () => void>();
  const gm = {
    GM_getValue: (k: string, f: string) => storage.get(k) ?? f,
    GM_setValue: (k: string, v: string) => storage.set(k, v),
    GM_listValues: () => [...storage.keys()],
    GM_deleteValue: (k: string) => storage.delete(k),
  };
  const script = userscript(origin);
  runInNewContext(script, {
    ...gm,
    location: { origin, pathname: "/challenge-checkers" },
    document: {
      documentElement: {
        getAttribute: (k: string) => root.get(k),
        setAttribute: (k: string, v: string) => root.set(k, v),
      },
      addEventListener: (name: string, fn: () => void) =>
        handlers.set(name, fn),
    },
    window: { setInterval: () => 0 },
  });
  function action(name: string) {
    root.set("data-checker-token", "12345678-1111-2222-3333-123456789abc");
    root.set("data-checker-action", name);
    root.set("data-checker-kind", "bookmarks");
    root.set("data-checker-value", "BMABC");
    handlers.get("geostats-checker")!();
  }
  function visit(list: string, code: string) {
    runInNewContext(script, {
      ...gm,
      location: {
        origin: "https://www.geocaching.com",
        pathname: "/plan/lists/" + list,
      },
      document: {
        ...fixture([
          element("link", {
            href: "/geocache/" + code + "_name?private=never",
          }),
        ]),
        createElement: () => ({ style: {} }),
        body: { appendChild: () => {} },
      },
      window: { setInterval: () => 0 },
    });
  }
  visit("BMABC", "GCBEFORE");
  assert.equal(storage.size, 0);
  action("start");
  visit("BMX", "GCOTHER");
  visit("BMABC", "GCA");
  visit("BMABC", "GCA");
  visit("BMABC", "GCB");
  action("progress");
  assert.deepEqual(JSON.parse(root.get("data-checker-answer")!).rows, {
    GCA: { gccode: "GCA" },
    GCB: { gccode: "GCB" },
  });
  action("stop");
  assert.equal(storage.size, 0);
});

function automatedSession(kind = "bookmarks", emptyRefresh = false) {
  const origin = "https://geo.example";
  const prefix = "geostats-checker:" + origin + ":";
  const token = "12345678-1111-2222-3333-123456789abc";
  const storage = new Map([
    [
      prefix + "active",
      JSON.stringify({
        token,
        kind,
        value: "BMABC",
        refresh: emptyRefresh,
        expires: Date.now() + 60000,
      }),
    ],
  ]);
  const tab = new Map<string, string>();
  let ticks = () => {};
  let clicks = 0,
    scrolls = 0;
  let mode = "next",
    code = emptyRefresh ? "" : "GCA";
  let blocked = false;
  const pathname =
    kind === "bookmarks" ? "/plan/lists/BMABC" : "/my/souvenirs.aspx";
  const location = {
    origin: "https://www.geocaching.com",
    pathname,
    href: "https://www.geocaching.com" + pathname,
    hash: "#geostats-collect=" + token,
  };
  const source = userscript(origin);
  function visit() {
    runInNewContext(source, {
      location,
      URL,
      history: {
        replaceState: () => {
          location.hash = "";
        },
      },
      sessionStorage: {
        getItem: (key: string) => tab.get(key),
        setItem: (key: string, value: string) => tab.set(key, value),
      },
      GM_getValue: (k: string, f: string) => storage.get(k) ?? f,
      GM_setValue: (k: string, v: string) => storage.set(k, v),
      GM_listValues: () => [...storage.keys()],
      GM_deleteValue: (k: string) => storage.delete(k),
      window: {
        setInterval: (cb: () => void) => {
          ticks = cb;
          return 1;
        },
        clearInterval: () => {
          ticks = () => {};
        },
        scrollTo: () => {
          scrolls++;
        },
      },
      document: {
        readyState: "complete",
        querySelector: () => (emptyRefresh ? element("0 of 0") : null),
        documentElement: { scrollHeight: 900 },
        createElement: () => ({ style: {}, remove: () => {} }),
        body: { appendChild: () => {} },
        querySelectorAll: (selector: string) => {
          if (selector.includes("password"))
            return blocked ? [element("Login")] : [];
          if (selector.includes("aria-busy")) return [];
          if (selector.startsWith("a,button")) {
            if (mode === "scroll") return [];
            const href =
              mode === "external"
                ? "https://elsewhere.test/plan/lists/BMABC"
                : mode === "wrong"
                  ? "/plan/lists/BMOTHER"
                  : mode === "more"
                    ? ""
                    : "?page=2";
            return [
              {
                ...element(mode === "more" ? "Load more" : "Next page", {
                  href,
                }),
                matches: () => false,
                closest: (selector: string) =>
                  mode === "last" && selector.includes(":disabled") ? {} : null,
                hasAttribute: () => false,
                click: () => {
                  clicks++;
                },
              },
            ];
          }
          return [
            kind === "bookmarks"
              ? element(code, { "data-gccode": code })
              : element("2025-01-02", { "data-title": code }),
          ];
        },
      },
    });
  }
  visit();
  return {
    visit,
    storage,
    tick: (n = 1) => {
      while (n-- > 0) ticks();
    },
    mode: (next: string) => {
      mode = next;
    },
    row: (next: string) => {
      code = next;
    },
    block: () => {
      blocked = true;
    },
    clicks: () => clicks,
    scrolls: () => scrolls,
    current: () => JSON.parse(storage.get(prefix + token)!),
  };
}

test("automatic collection stores each page before navigation, resumes after reload and stops on disabled next", () => {
  const s = automatedSession();
  s.tick(2);
  assert.equal(s.clicks(), 1);
  assert.ok(s.current().rows.GCA);
  assert.equal(s.current().ready, false);
  s.row("GCB");
  s.mode("last");
  s.visit();
  s.tick(8);
  assert.deepEqual(Object.keys(s.current().rows), ["GCA", "GCB"]);
  assert.equal(s.clicks(), 1);
  assert.equal(s.current().ready, true);
});

test("load more waits for new entries, then scrolls for lazy souvenir cards", () => {
  const s = automatedSession("souvenirs");
  s.mode("more");
  s.tick(5);
  assert.equal(s.clicks(), 1);
  s.row("GCB");
  s.mode("scroll");
  s.tick(3);
  assert.equal(s.scrolls(), 1);
  s.row("GCC");
  s.tick(7);
  assert.equal(s.scrolls(), 2);
  assert.equal(s.current().ready, true);
  assert.equal(Object.keys(s.current().rows).length, 3);
});

test("a stalled control pauses, and blocked or unrelated pages never advance", () => {
  const stalled = automatedSession();
  stalled.tick(25);
  assert.equal(stalled.clicks(), 1);
  assert.match(stalled.current().message, /Paused/);
  const blocked = automatedSession();
  blocked.block();
  blocked.tick(6);
  assert.equal(blocked.clicks(), 0);
  assert.equal(blocked.current().ready, false);
  for (const mode of ["external", "wrong"]) {
    const s = automatedSession();
    s.mode(mode);
    s.tick(6);
    assert.equal(s.clicks(), 0);
  }
  const canceled = automatedSession();
  canceled.storage.clear();
  canceled.tick(5);
  assert.equal(canceled.clicks(), 0);
});

test("refresh from the dashboard opens a background tab for the requested list and releases it on stop", () => {
  const origin = "https://geo.example";
  const storage = new Map<string, string>();
  const root = new Map<string, string>();
  const events = new Map<string, () => void>();
  const opens: string[] = [];
  let closed = 0;
  runInNewContext(userscript(origin), {
    location: { origin, pathname: "/dashboard" },
    document: {
      documentElement: {
        getAttribute: (key: string) => root.get(key),
        setAttribute: (key: string, value: string) => root.set(key, value),
      },
      addEventListener: (key: string, fn: () => void) => events.set(key, fn),
    },
    window: { setInterval: () => 0, setTimeout: () => 0 },
    GM_getValue: (key: string, f: string) => storage.get(key) ?? f,
    GM_setValue: (key: string, value: string) => storage.set(key, value),
    GM_deleteValue: (key: string) => storage.delete(key),
    GM_listValues: () => [...storage.keys()],
    GM_openInTab: (url: string, options: { active: boolean }) => {
      assert.equal(options.active, false);
      opens.push(url);
      return { close: () => closed++ };
    },
  });
  const token = "12345678-1111-2222-3333-123456789abc";
  root.set("data-checker-action", "refresh");
  root.set("data-checker-kind", "bookmarks");
  root.set("data-checker-token", token);
  root.set("data-checker-value", "BMABC");
  const invoke = events.get("geostats-checker")!;
  invoke();
  assert.equal(root.get("data-checker-answer"), "auto-ready");
  invoke();
  assert.equal(root.get("data-checker-answer"), "busy");
  assert.deepEqual(opens, [
    "https://www.geocaching.com/plan/lists/BMABC#geostats-collect=" + token,
  ]);
  root.set("data-checker-action", "stop");
  invoke();
  assert.equal(closed, 1);
  assert.equal(storage.size, 0);
});

test("two same-title souvenirs keep distinct GUIDs", () => {
  const ids = [
    "11111111-1111-1111-1111-111111111111",
    "22222222-2222-2222-2222-222222222222",
  ];
  const doc = fixture(
    ids.map((id) =>
      element("2024-01-01", {
        "data-title": "Event",
        "data-souvenir-guid": id,
      }),
    ),
  );
  assert.deepEqual(
    Object.values(readCheckerRows({ kind: "souvenirs", value: "" }, doc)).map(
      (row) => row.souvenir_guid,
    ),
    ids,
  );
});

test("a completed zero-count bookmark refresh returns a verified empty list", () => {
  const s = automatedSession("bookmarks", true);
  s.mode("last");
  s.tick(5);
  assert.equal(s.current().finished, true);
  assert.equal(s.current().verified, true);
  assert.deepEqual(s.current().rows, {});
});
