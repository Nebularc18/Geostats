import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { MYSTERY_USERSCRIPT_VERSION, userscript, userscriptMetadata } from "./mystery-userscript.ts";

function runGeostatsScript(
  initialStorage: Record<string, string> = {},
  acceptedReceiptToken?: string,
  pathname = "/mysteries",
  GM_info?: { scriptWillUpdate: boolean }
) {
  const attributes = new Map<string, string>();
  const storage = new Map(Object.entries(initialStorage));
  const listeners = new Map<string, () => void>();
  const events: string[] = [];
  const receipts: string[] = [];
  const location = { origin: "https://geostats.example", pathname };
  let intervalCallback: (() => void) | null = null;
  runInNewContext(userscript("https://geostats.example"), {
    location,
    GM_info,
    document: {
      documentElement: {
        getAttribute: (key: string) => attributes.get(key),
        setAttribute: (key: string, value: string) =>
          attributes.set(key, value),
        removeAttribute: (key: string) => attributes.delete(key),
      },
      addEventListener: (name: string, callback: () => void) =>
        listeners.set(name, callback),
      dispatchEvent: (event: Event) => {
        events.push(event.type);
        if (event.type === "geostats-sync-receipt") {
          receipts.push(attributes.get("data-geostats-sync-receipt")!);
          if (acceptedReceiptToken) attributes.set("data-geostats-sync-receipt-accepted", acceptedReceiptToken);
        }
      },
    },
    window: {
      setInterval: (callback: () => void) => {
        intervalCallback = callback;
        return 0;
      }
    },
    Event,
    GM_getValue: (key: string, fallback: string) =>
      storage.get(key) ?? fallback,
    GM_setValue: (key: string, value: string) => storage.set(key, value),
    GM_deleteValue: (key: string) => storage.delete(key),
    GM_listValues: () => [...storage.keys()],
  });
  return {
    storage,
    attributes,
    events,
    receipts,
    navigate(nextPathname: string) {
      location.pathname = nextPathname;
      intervalCallback?.();
    },
    request(name: string, payload: unknown) {
      attributes.set(`data-${name}`, JSON.stringify(payload));
      const listener = listeners.get(name);
      assert.ok(listener, `Missing ${name} handler`);
      listener();
    },
  };
}

const coordinateRequest = {
  cacheId: "cache-1",
  attemptId: "attempt-1",
  gcCode: "GC123",
  latitude: 59,
  longitude: 18,
  coordinateText: "N 59 E 18",
  solved: true,
  issuedAt: 12345,
};

test("generated userscript queues a solved coordinate and acknowledges the exact request", () => {
  const script = runGeostatsScript();
  script.request("geostats-sync-request", coordinateRequest);
  assert.deepEqual(
    JSON.parse(script.storage.get("geostats-pending-coordinate-sync")!),
    [coordinateRequest],
  );
  assert.equal(
    script.attributes.get("data-geostats-sync-ready"),
    "attempt-1:12345",
  );
  assert.deepEqual(script.events, ["geostats-sync-ready"]);
});

test("coordinate batches are rejected atomically if any request is invalid", () => {
  for (const invalid of [
    { solved: false },
    { latitude: 91 },
    { longitude: NaN },
    { gcCode: "invalid" },
  ]) {
    const script = runGeostatsScript();
    script.request("geostats-sync-request", {
      batchId: "batch-1",
      requests: [coordinateRequest, { ...coordinateRequest, ...invalid }],
    });
    assert.equal(script.storage.size, 0);
    assert.deepEqual(script.events, []);
  }
  const script = runGeostatsScript();
  script.request("geostats-sync-request", {
    batchId: "batch-1",
    requests: [coordinateRequest],
  });
  assert.equal(script.attributes.get("data-geostats-sync-ready"), "batch-1");
});

test("note requests preserve content and reject oversized notes", () => {
  const script = runGeostatsScript();
  const request = {
    cacheId: "cache-1",
    gcCode: "GC123",
    noteTarget: "fieldNotes",
    notes: "Clue one\nClue two",
    issuedAt: 12345,
  };
  script.request("geostats-note-sync-request", request);
  assert.deepEqual(
    JSON.parse(script.storage.get("geostats-pending-note-sync")!),
    [request],
  );
  assert.equal(
    script.attributes.get("data-geostats-note-sync-ready"),
    "cache-1:12345",
  );
  script.request("geostats-note-sync-request", {
    ...request,
    notes: "x".repeat(100001),
  });
  assert.deepEqual(
    JSON.parse(script.storage.get("geostats-pending-note-sync")!),
    [request],
  );
  assert.deepEqual(script.events, ["geostats-note-sync-ready"]);
});

test("queued receipts are delivered and removed without deleting unrelated userscript data", () => {
  const script = runGeostatsScript({
    "geostats-coordinate-sync-receipt:attempt-1": "coordinate receipt",
    "geostats-note-sync-receipt:cache-1": "note receipt",
    unrelated: "keep",
  });
  assert.deepEqual(script.receipts, ["coordinate receipt", "note receipt"]);
  assert.deepEqual([...script.storage], [["unrelated", "keep"]]);
});

test("a pending receipt stays queued until the initiating workspace acknowledges it", () => {
  const receiptToken = "pending-receipt";
  const key = "geostats-coordinate-sync-receipt:attempt-1";
  const receipt = JSON.stringify({ receiptToken, syncedAt: new Date().toISOString() });
  const otherTab = runGeostatsScript({ [key]: receipt });
  const initiatingTab = runGeostatsScript(Object.fromEntries(otherTab.storage), receiptToken);
  assert.equal(otherTab.storage.get(key), receipt);
  assert.equal(initiatingTab.storage.has(key), false);
  assert.deepEqual(initiatingTab.receipts, [receipt]);
});

const noteRequest = {
  cacheId: "cache-1",
  gcCode: "GC123",
  noteTarget: "fieldNotes",
  notes: "Bring a torch",
  issuedAt: 12345,
};

test("note batches queue every cache and reject invalid batches atomically", () => {
  const requests = [noteRequest, { ...noteRequest, cacheId: "cache-2", gcCode: "GC456" }];
  const script = runGeostatsScript();
  script.request("geostats-note-sync-request", { batchId: "notes-1", requests });
  assert.deepEqual(JSON.parse(script.storage.get("geostats-pending-note-sync")!), requests);
  assert.equal(script.attributes.get("data-geostats-note-sync-ready"), "notes-1");
  script.request("geostats-note-sync-request", {
    batchId: "invalid",
    requests: [noteRequest, { ...noteRequest, notes: "x".repeat(100001) }],
  });
  assert.deepEqual(JSON.parse(script.storage.get("geostats-pending-note-sync")!), requests);
  assert.deepEqual(script.events, ["geostats-note-sync-ready"]);
});

test("combined sync queues coordinates and all notes before acknowledging", () => {
  const script = runGeostatsScript();
  const noteRequests = [noteRequest, { ...noteRequest, cacheId: "cache-2", gcCode: "GC456" }];
  script.request("geostats-sync-request", { batchId: "combined", requests: [coordinateRequest], noteRequests });
  assert.deepEqual(JSON.parse(script.storage.get("geostats-pending-coordinate-sync")!), [coordinateRequest]);
  assert.deepEqual(JSON.parse(script.storage.get("geostats-pending-note-sync")!), noteRequests);
  assert.equal(script.attributes.get("data-geostats-sync-ready"), "combined");

  const invalid = runGeostatsScript();
  invalid.request("geostats-sync-request", {
    batchId: "invalid", requests: [coordinateRequest], noteRequests: [{ ...noteRequest, gcCode: "invalid" }],
  });
  assert.equal(invalid.storage.size, 0);
});

function generatedFunction(name: string) {
  const source = userscript("https://geostats.example");
  const start = source.indexOf(`  function ${name}(`);
  assert.ok(start >= 0);
  const end = source.indexOf("\n  }", start) + "\n  }".length;
  return source.slice(start, end);
}

test("completing a note preserves the remaining queue and visits the next cache before closing", () => {
  for (const legacySingle of [false, true]) {
    const next = { ...noteRequest, cacheId: "cache-2", gcCode: "GC456", receiptToken: "private-proof" };
    const storage = new Map([["notes", JSON.stringify(legacySingle ? noteRequest : [noteRequest, next])]]);
    const destinations: string[] = [];
    let closed = false;
    runInNewContext([
      generatedFunction("pendingNoteSyncPayloads"),
      generatedFunction("continueNoteSync"),
      generatedFunction("returnNoteSyncReceipt"),
      'returnNoteSyncReceipt("matched", noteSyncPayload.notes);',
    ].join("\n"), {
      PENDING_NOTE_SYNC_KEY: "notes",
      NOTE_SYNC_RECEIPT_PREFIX: "receipt:",
      noteSyncPayload: noteRequest,
      noteReceiptReturned: false,
      GM_getValue: (key: string, fallback: string) => storage.get(key) ?? fallback,
      GM_setValue: (key: string, value: string) => storage.set(key, value),
      GM_deleteValue: (key: string) => storage.delete(key),
      setNoteSyncPanelState: () => {},
      toast: () => {},
      window: {
        setTimeout: (callback: () => void) => callback(),
        location: { assign: (target: string) => destinations.push(target) },
        close: () => { closed = true; },
      },
    });
    assert.ok(storage.has("receipt:cache-1"));
    assert.equal(closed, legacySingle);
    if (legacySingle) assert.equal(storage.has("notes"), false);
    else {
      const refreshed = { ...next, issuedAt: JSON.parse(storage.get("notes")!)[0].issuedAt };
      assert.ok(refreshed.issuedAt > next.issuedAt);
      assert.deepEqual(JSON.parse(storage.get("notes")!), [refreshed]);
      assert.equal(destinations.length, 1);
      const target = new URL(destinations[0]);
      assert.equal(target.pathname, "/GC456");
      const { receiptToken, ...publicPayload } = refreshed;
      assert.equal(receiptToken, "private-proof");
      assert.deepEqual(JSON.parse(new URLSearchParams(target.hash.slice(1)).get("geostats-note-sync")!), publicPayload);
    }
  }
});


test("the last coordinate hands off to the field-note queue in the same tab", () => {
  const storage = new Map([
    ["coordinates", JSON.stringify([coordinateRequest])],
    ["notes", JSON.stringify([noteRequest])],
  ]);
  const destinations: string[] = [];
  let closed = false;
  runInNewContext([
    generatedFunction("pendingSyncPayloads"),
    generatedFunction("removePendingSyncPayload"),
    generatedFunction("pendingNoteSyncPayloads"),
    generatedFunction("continueNoteSync"),
    generatedFunction("returnSyncReceipt"),
    "returnSyncReceipt();",
  ].join("\n"), {
    PENDING_SYNC_KEY: "coordinates",
    PENDING_NOTE_SYNC_KEY: "notes",
    SYNC_RECEIPT_PREFIX: "receipt:",
    syncPayload: { ...coordinateRequest, includeNotes: true },
    syncReceiptReturned: false,
    GM_getValue: (key: string, fallback: string) => storage.get(key) ?? fallback,
    GM_setValue: (key: string, value: string) => storage.set(key, value),
    GM_deleteValue: (key: string) => storage.delete(key),
    setSyncPanelState: () => {},
    window: {
      setTimeout: (callback: () => void) => callback(),
      location: { assign: (target: string) => destinations.push(target) },
      close: () => { closed = true; },
    },
  });
  assert.equal(storage.has("coordinates"), false);
  assert.ok(storage.has("receipt:attempt-1"));
  assert.equal(closed, false);
  assert.equal(destinations.length, 1);
  assert.equal(new URL(destinations[0]).pathname, "/GC123");
  assert.ok(destinations[0].includes("#geostats-note-sync="));
});


test("the helper advertises support for note batches", () => {
  assert.equal(runGeostatsScript().attributes.get("data-geostats-note-batch-support"), "1");
});

test("coordinate-only requests leave an existing note batch untouched", () => {
  const requests = [noteRequest, { ...noteRequest, cacheId: "cache-2", gcCode: "GC456" }];
  const script = runGeostatsScript({ "geostats-pending-note-sync": JSON.stringify(requests) });
  script.request("geostats-sync-request", coordinateRequest);
  assert.deepEqual(JSON.parse(script.storage.get("geostats-pending-note-sync")!), requests);
  assert.equal(script.attributes.get("data-geostats-sync-ready"), "attempt-1:12345");
});

test("coordinate-only completion does not take over an active note batch", () => {
  const storage = new Map([
    ["coordinates", JSON.stringify([coordinateRequest])],
    ["notes", JSON.stringify([noteRequest])],
  ]);
  let closed = false;
  runInNewContext([
    generatedFunction("pendingSyncPayloads"),
    generatedFunction("removePendingSyncPayload"),
    generatedFunction("returnSyncReceipt"),
    "returnSyncReceipt();",
  ].join("\n"), {
    PENDING_SYNC_KEY: "coordinates",
    SYNC_RECEIPT_PREFIX: "receipt:",
    syncPayload: coordinateRequest,
    syncReceiptReturned: false,
    GM_getValue: (key: string, fallback: string) => storage.get(key) ?? fallback,
    GM_setValue: (key: string, value: string) => storage.set(key, value),
    GM_deleteValue: (key: string) => storage.delete(key),
    continueNoteSync: () => { assert.fail("A coordinate-only sync must not advance the note queue"); },
    setSyncPanelState: () => {},
    window: { close: () => { closed = true; } },
  });
  assert.equal(closed, true);
  assert.deepEqual(JSON.parse(storage.get("notes")!), [noteRequest]);
});


test("the installed helper reports the same version as its Tampermonkey metadata", () => {
  const source = userscript("https://geostats.example");
  assert.equal(runGeostatsScript().attributes.get("data-geostats-helper-version"), MYSTERY_USERSCRIPT_VERSION);
  assert.ok(source.includes(`// @version      ${MYSTERY_USERSCRIPT_VERSION}`));
  assert.ok(source.includes("// @match        https://geostats.example/*"));
  assert.ok(source.includes("// @include      https://geostats.example/*"));
});

test("origin-scoped helper holds sync receipts until the user navigates to /mysteries", () => {
  const receipt = JSON.stringify({
    cacheId: "cache-1",
    attemptId: "attempt-1",
    receiptToken: "token-1",
    syncedAt: new Date().toISOString()
  });
  const script = runGeostatsScript({ "geostats-coordinate-sync-receipt:token-1": receipt }, "token-1", "/dashboard");
  assert.equal(script.receipts.length, 0);
  assert.equal(script.storage.has("geostats-coordinate-sync-receipt:token-1"), true);

  script.navigate("/mysteries");
  assert.deepEqual(script.receipts, [receipt]);
  assert.equal(script.storage.has("geostats-coordinate-sync-receipt:token-1"), false);
});

test("helper runs on the search landing page, redirected results and map", () => {
  const script = userscript("https://geostats.example");
  for (const page of ["search", "results", "map"]) {
    assert.ok(script.includes(`// @match        https://www.geocaching.com/play/${page}*`));
  }
});

test("map helper only reads visible cards after a click and transfers no notes or cookies",()=>{
  const visible={
    getClientRects:()=>[{}],getBoundingClientRect:()=>({left:1,top:2,right:80,bottom:40}),
    closest:()=>null
  };
  const coords={...visible,innerText:"N 60° 30.000 E 015° 15.000"};
  function link(code:string,field:typeof coords|null){
    const row={...visible,innerText:"Cache "+code,pathname:"/geocache/"+code+"_test",notes:"Private",
      closest:(selector:string):unknown=>selector.startsWith("tr")?{querySelector:()=>field,querySelectorAll:()=>[row]}:null};
    return row;
  }
  const links=[link("GCONE",coords),link("GCONE",null),link("GCTWO",null),{...link("GCHIDDEN",coords),getClientRects:()=>[]}];
  let click=()=>{},opened="";
  runInNewContext(userscript("https://geostats.example"),{
    location:{origin:"https://www.geocaching.com",pathname:"/play/map",hash:""},URLSearchParams,
    innerHeight:800,innerWidth:1000,getComputedStyle:()=>({visibility:"visible",opacity:"1"}),
    window:{open:(url:string)=>{opened=url}},
    document:{
      get cookie(){throw Error("cookie access")},
      getElementById:()=>null,querySelectorAll:()=>links,
      createElement:()=>({style:{},addEventListener:(_:string,handler:()=>void)=>{click=handler}}),
      body:{appendChild:()=>{}}
    }
  });
  assert.equal(opened,"");click();
  assert.ok(opened.startsWith("https://geostats.example/library#capture="));
  assert.deepEqual(JSON.parse(decodeURIComponent(new URL(opened).hash.slice(9))),[
    {gcCode:"GCONE",name:"Cache GCONE",latitude:60.5,longitude:15.25},
    {gcCode:"GCTWO",name:"Cache GCTWO"}
  ]);
});

test("route handoff requires Travel and stores independent expiring drafts", () => {
  const script = runGeostatsScript();
  const token = "12345678-0000-0000-0000-000000000000";
  const draft = {name:"Drive",kml:"<kml/>",radiusKm:2,cacheType:"",includeFound:false};
  script.request("geostats-route",{token,draft});
  assert.equal(script.storage.size,0);
  script.navigate("/travel");
  script.request("geostats-route",{token,draft});
  assert.equal(script.attributes.get("data-geostats-route-ready"),token);
  const key = "geostats-route:https://geostats.example:" + token;
  assert.deepEqual(JSON.parse(script.storage.get(key)!).draft,draft);
  script.storage.set(key, JSON.stringify({draft,expires:1}));
  script.request("geostats-route",{token:token.replace("1","a"),draft});
  assert.equal(script.storage.has(key), false);
});

test("Tampermonkey checks the same metadata served with the installable script", () => {
  const origin = "https://geo.example:8443";
  const metadata = userscriptMetadata(origin);
  assert.ok(userscript(origin).startsWith(metadata));
  assert.ok(metadata.endsWith("// ==/UserScript==\n"));
  assert.equal(metadata.match(/@version\s+(\S+)/)?.[1], MYSTERY_USERSCRIPT_VERSION);
  assert.equal(metadata.match(/@updateURL\s+(\S+)/)?.[1], origin + "/mysteries/tampermonkey.meta.js");
  assert.equal(metadata.match(/@downloadURL\s+(\S+)/)?.[1], origin + "/mysteries/tampermonkey.user.js");
});

test("helper reports the manager's update status only when known", () => {
  const name = "data-geostats-helper-auto-update";
  assert.equal(runGeostatsScript().attributes.has(name), false);
  for (const scriptWillUpdate of [true, false]) {
    const script = runGeostatsScript({}, undefined, "/imports", { scriptWillUpdate });
    assert.equal(script.attributes.get(name), String(scriptWillUpdate));
  }
});
