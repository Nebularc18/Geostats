import test from "node:test";
import assert from "node:assert/strict";
import { pendingPrefix, pendingQueries, queryFile } from "./pending-queries.ts";
import { createTravelSessionBoundary } from "./travel-storage.ts";

test("pending jobs stay bound to the creating account and expire independently of form setup", () => {
  const boundary = createTravelSessionBoundary();
  const first = boundary.activate("https://geostats.example", "first");
  const prefix = pendingPrefix(first);
  const item = {
    id: "a".repeat(36),
    name: "Test route",
    job: "saved",
    line: [
      [1, 2],
      [3, 4],
    ],
    expires: Date.now() + 86400000,
  };
  const expired = { ...item, id: "b".repeat(36), expires: 1 };
  const data: Record<string, string> = {
    [prefix + item.id]: JSON.stringify(item),
    [prefix + expired.id]: JSON.stringify(expired),
    [prefix + "corrupt"]: "{",
  };
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: Object.assign(data, {
      getItem: (key: string) => data[key],
      removeItem: (key: string) => delete data[key],
    }),
  });
  try {
    assert.deepEqual(pendingQueries(first), [item]);
    assert.equal(data[prefix + expired.id], undefined);
    const second = boundary.activate("https://geostats.example", "second");
    assert.deepEqual(pendingQueries(first), []);
    assert.deepEqual(pendingQueries(second), []);
    assert.deepEqual(
      pendingQueries(boundary.activate("https://other.example", "first")),
      [],
    );
    assert.deepEqual(
      pendingQueries(boundary.activate("https://geostats.example", "first")),
      [item],
    );
  } finally {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("only GPX or ZIP results go to the cache-list importer", async () => {
  await assert.rejects(
    queryFile(new Blob(["<html>Sign in</html>"])),
    /sign-in/,
  );
  await assert.rejects(queryFile(new Blob([])), /25 MB/);
  const gpx = await queryFile(
    new Blob(['<?xml version="1.0"?>\n<gpx version="1.0"></gpx>']),
  );
  assert.equal(gpx.name, "route-query.gpx");
  const zip = await queryFile(new Blob([new Uint8Array([80, 75, 3, 4, 0])]));
  assert.equal(zip.name, "route-query.zip");
});

test("GPX exports may have comments before the root, but comments cannot hide an HTML response", async () => {
  const prolog = '<?xml version="1.0"?>\n<!-- exported by Geocaching -->\n<!-- another comment -->';
  const file = await queryFile(new Blob([prolog, '<gpx version="1.1"></gpx>']));
  assert.equal(file.name, "route-query.gpx");
  await assert.rejects(queryFile(new Blob(["<!-- <gpx> --><html>Sign in</html>"])), /sign-in/);
  await assert.rejects(queryFile(new Blob(["<!-- incomplete <gpx>"])), /sign-in/);
});
