import assert from "node:assert/strict";
import test from "node:test";
import { legacyOfflineFieldNotesFileName, offlineFieldNotesFileName } from "./offline-store-paths";

test("offline field notes filenames differ for users sharing a 64-char normalized prefix", () => {
  const prefix = "a".repeat(64);
  const first = offlineFieldNotesFileName("https://geostats.example/api", `${prefix}-user-one`);
  const second = offlineFieldNotesFileName("https://geostats.example/api", `${prefix}-user-two`);

  assert.notEqual(first, second);
  assert.notEqual(
    offlineFieldNotesFileName("https://geostats.example/api", "user/a"),
    offlineFieldNotesFileName("https://geostats.example/api", "user:a")
  );
});

test("offline field notes filenames differ across server origins and base paths", () => {
  const serverA = offlineFieldNotesFileName("https://server-a.example/api", "user-1");
  const serverB = offlineFieldNotesFileName("https://server-b.example/api", "user-1");
  const serverAPort = offlineFieldNotesFileName("https://server-a.example:3001/api", "user-1");
  const serverAOtherPath = offlineFieldNotesFileName("https://server-a.example/staging/api", "user-1");

  assert.notEqual(serverA, serverB);
  assert.notEqual(serverA, serverAPort);
  assert.notEqual(serverA, serverAOtherPath);
  assert.equal(
    serverA,
    offlineFieldNotesFileName("https://SERVER-A.example/api/", "user-1")
  );
  assert.equal(
    offlineFieldNotesFileName("https://server-a.example/api", "user-1", ".previous"),
    `${serverA}.previous`
  );
});

test("legacy offline field notes filename preserves pre-upgrade format", () => {
  assert.equal(
    legacyOfflineFieldNotesFileName("user:1"),
    "geostats-offline-field-notes-user_1.json"
  );
  assert.equal(
    legacyOfflineFieldNotesFileName("user:1", ".previous"),
    "geostats-offline-field-notes-user_1.json.previous"
  );
});
