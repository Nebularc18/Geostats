import assert from "node:assert/strict";
import test from "node:test";
import {
  cachedSessionMatches,
  CLERK_SYNCED_SESSION_STORAGE_KEY,
  clearCachedClerkSession,
  readCachedClerkSession,
  writeCachedClerkSession
} from "./clerk-session-cache.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); }
  };
}

test("writes, reads, matches, and clears the cached Clerk session", () => {
  const storage = memoryStorage();
  assert.equal(readCachedClerkSession(storage), null);

  writeCachedClerkSession(storage, {
    sessionId: "sess_1",
    clerkUserId: "user_clerk_1",
    localUserId: "user_local_1"
  });

  const cached = readCachedClerkSession(storage);
  assert.deepEqual(cached, {
    sessionId: "sess_1",
    clerkUserId: "user_clerk_1",
    localUserId: "user_local_1"
  });
  assert.equal(cachedSessionMatches(cached, "sess_1", "user_clerk_1"), true);
  assert.equal(cachedSessionMatches(cached, "sess_2", "user_clerk_1"), false);
  assert.equal(cachedSessionMatches(cached, "sess_1", "user_clerk_2"), false);

  clearCachedClerkSession(storage);
  assert.equal(readCachedClerkSession(storage), null);
});

test("ignores malformed cached Clerk session payloads", () => {
  assert.equal(readCachedClerkSession(memoryStorage({ [CLERK_SYNCED_SESSION_STORAGE_KEY]: "not-json" })), null);
  assert.equal(
    readCachedClerkSession(memoryStorage({ [CLERK_SYNCED_SESSION_STORAGE_KEY]: JSON.stringify({ sessionId: "sess_1" }) })),
    null
  );
});
