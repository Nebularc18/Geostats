import assert from "node:assert/strict";
import test from "node:test";
import { readCachedClerkSession, writeCachedClerkSession } from "./clerk-session-cache.ts";
import { syncClerkSession } from "./clerk-session-sync.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); }
  };
}

test("matching /auth/me reuses the existing local session and skips logout and exchange", async () => {
  const storage = memoryStorage();
  writeCachedClerkSession(storage, {
    sessionId: "sess_1",
    clerkUserId: "clerk_1",
    localUserId: "local_1"
  });
  const calls: string[] = [];

  const result = await syncClerkSession({
    activeSessionId: "sess_1",
    activeClerkUserId: "clerk_1",
    storage,
    isCurrent: () => true,
    fetchMe: async () => {
      calls.push("me");
      return { user: { id: "local_1" } };
    },
    logout: async () => {
      calls.push("logout");
    },
    getToken: async () => {
      calls.push("token");
      return "jwt-1";
    },
    exchange: async () => {
      calls.push("exchange");
      return { user: { id: "local_1" } };
    }
  });

  assert.deepEqual(result, { status: "reused", localUserId: "local_1" });
  assert.deepEqual(calls, ["me"]);
});

test("rejected /auth/me clears the cached session and falls back to logout and exchange", async () => {
  const storage = memoryStorage();
  writeCachedClerkSession(storage, {
    sessionId: "sess_1",
    clerkUserId: "clerk_1",
    localUserId: "local_1"
  });
  const calls: string[] = [];

  const result = await syncClerkSession({
    activeSessionId: "sess_1",
    activeClerkUserId: "clerk_1",
    storage,
    isCurrent: () => true,
    fetchMe: async () => {
      calls.push("me");
      throw new Error("401 Unauthorized");
    },
    logout: async () => {
      calls.push("logout");
    },
    getToken: async () => {
      calls.push("token");
      return "jwt-1";
    },
    exchange: async (token) => {
      calls.push(`exchange:${token}`);
      return { user: { id: "local_1" } };
    }
  });

  assert.deepEqual(result, { status: "exchanged", localUserId: "local_1" });
  assert.deepEqual(calls, ["me", "logout", "token", "exchange:jwt-1"]);
  assert.deepEqual(readCachedClerkSession(storage), {
    sessionId: "sess_1",
    clerkUserId: "clerk_1",
    localUserId: "local_1"
  });
});

test("different-user /auth/me clears the cached session and triggers a fresh exchange", async () => {
  const storage = memoryStorage();
  writeCachedClerkSession(storage, {
    sessionId: "sess_1",
    clerkUserId: "clerk_1",
    localUserId: "local_1"
  });
  const calls: string[] = [];

  const result = await syncClerkSession({
    activeSessionId: "sess_1",
    activeClerkUserId: "clerk_1",
    storage,
    isCurrent: () => true,
    fetchMe: async () => {
      calls.push("me");
      return { user: { id: "other_local_user" } };
    },
    logout: async () => {
      calls.push("logout");
    },
    getToken: async () => {
      calls.push("token");
      return "jwt-2";
    },
    exchange: async (token) => {
      calls.push(`exchange:${token}`);
      return { user: { id: "local_1" } };
    }
  });

  assert.deepEqual(result, { status: "exchanged", localUserId: "local_1" });
  assert.deepEqual(calls, ["me", "logout", "token", "exchange:jwt-2"]);
});

test("a late /auth/me response cannot unlock or overwrite a changed Clerk session", async () => {
  const storage = memoryStorage();
  writeCachedClerkSession(storage, {
    sessionId: "sess_1",
    clerkUserId: "clerk_1",
    localUserId: "local_1"
  });
  let current = true;
  let resolveMe!: (value: { user: { id: string } }) => void;
  const calls: string[] = [];

  const pending = syncClerkSession({
    activeSessionId: "sess_1",
    activeClerkUserId: "clerk_1",
    storage,
    isCurrent: () => current,
    fetchMe: () => new Promise((resolve) => {
      calls.push("me");
      resolveMe = resolve;
    }),
    logout: async () => {
      calls.push("logout");
    },
    getToken: async () => {
      calls.push("token");
      return "jwt-stale";
    },
    exchange: async () => {
      calls.push("exchange");
      return { user: { id: "local_1" } };
    }
  });

  // Clerk switches to another session before /auth/me resolves.
  current = false;
  writeCachedClerkSession(storage, {
    sessionId: "sess_2",
    clerkUserId: "clerk_2",
    localUserId: "local_2"
  });
  resolveMe({ user: { id: "local_1" } });

  const result = await pending;
  assert.deepEqual(result, { status: "stale" });
  assert.deepEqual(calls, ["me"]);
  assert.deepEqual(readCachedClerkSession(storage), {
    sessionId: "sess_2",
    clerkUserId: "clerk_2",
    localUserId: "local_2"
  });
});

test("a late /auth/me rejection does not clear a newer Clerk session's cache", async () => {
  const storage = memoryStorage();
  writeCachedClerkSession(storage, {
    sessionId: "sess_1",
    clerkUserId: "clerk_1",
    localUserId: "local_1"
  });
  let current = true;
  let rejectMe!: (reason: Error) => void;

  const pending = syncClerkSession({
    activeSessionId: "sess_1",
    activeClerkUserId: "clerk_1",
    storage,
    isCurrent: () => current,
    fetchMe: () => new Promise((_, reject) => {
      rejectMe = reject;
    }),
    logout: async () => {
      assert.fail("stale session must not log out");
    },
    getToken: async () => "jwt-stale",
    exchange: async () => ({ user: { id: "local_1" } })
  });

  current = false;
  writeCachedClerkSession(storage, {
    sessionId: "sess_2",
    clerkUserId: "clerk_2",
    localUserId: "local_2"
  });
  rejectMe(new Error("401"));

  const result = await pending;
  assert.deepEqual(result, { status: "stale" });
  assert.deepEqual(readCachedClerkSession(storage), {
    sessionId: "sess_2",
    clerkUserId: "clerk_2",
    localUserId: "local_2"
  });
});
