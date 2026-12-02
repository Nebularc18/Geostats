import assert from "node:assert/strict";
import test from "node:test";
import {
  hasAttachedMysteryHelper,
  MYSTERY_LEGACY_HELPER_STORAGE_KEY,
  ORIGIN_SCOPED_HELPER_VERSION,
  recordMysteryHelperScope,
  shouldUseDocumentNavigationForMysteries
} from "./mystery-helper-navigation.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); }
  };
}

function fakeRoot(attrs: Record<string, string> = {}) {
  const map = new Map(Object.entries(attrs));
  return {
    getAttribute: (name: string) => map.get(name) ?? null,
    hasAttribute: (name: string) => map.has(name)
  };
}

test("soft navigation is used when no helper is installed", () => {
  assert.equal(shouldUseDocumentNavigationForMysteries(fakeRoot(), memoryStorage()), false);
});

test("recording a legacy helper enables document navigation fallback until updated", () => {
  const storage = memoryStorage();
  recordMysteryHelperScope("2.12.0", storage);
  assert.equal(storage.getItem(MYSTERY_LEGACY_HELPER_STORAGE_KEY), "1");
  assert.equal(shouldUseDocumentNavigationForMysteries(fakeRoot(), storage), true);

  recordMysteryHelperScope(ORIGIN_SCOPED_HELPER_VERSION, storage);
  assert.equal(storage.getItem(MYSTERY_LEGACY_HELPER_STORAGE_KEY), null);
  assert.equal(shouldUseDocumentNavigationForMysteries(fakeRoot(), storage), false);
});

test("an attached helper always uses soft navigation even if a legacy flag was stored", () => {
  const storage = memoryStorage({ [MYSTERY_LEGACY_HELPER_STORAGE_KEY]: "1" });
  const root = fakeRoot({ "data-geostats-helper-version": ORIGIN_SCOPED_HELPER_VERSION });
  assert.equal(hasAttachedMysteryHelper(root), true);
  assert.equal(shouldUseDocumentNavigationForMysteries(root, storage), false);
});

test("pre-version unknown helpers are treated as legacy", () => {
  const storage = memoryStorage();
  recordMysteryHelperScope("unknown", storage);
  assert.equal(storage.getItem(MYSTERY_LEGACY_HELPER_STORAGE_KEY), "1");
});
