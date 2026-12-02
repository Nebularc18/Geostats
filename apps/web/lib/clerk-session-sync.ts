import {
  cachedSessionMatches,
  clearCachedClerkSession,
  readCachedClerkSession,
  writeCachedClerkSession
} from "./clerk-session-cache.ts";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type ClerkSessionSyncDeps = {
  activeSessionId: string;
  activeClerkUserId: string;
  migrationPassword?: string;
  storage: StorageLike | null | undefined;
  isCurrent: () => boolean;
  fetchMe: () => Promise<{ user?: { id?: unknown } }>;
  logout: () => Promise<unknown>;
  getToken: () => Promise<string | null>;
  exchange: (token: string, migrationPassword?: string) => Promise<{ user?: { id?: unknown } }>;
};

export type ClerkSessionSyncResult =
  | { status: "stale" }
  | { status: "reused"; localUserId: string }
  | { status: "exchanged"; localUserId: string };

export async function syncClerkSession(deps: ClerkSessionSyncDeps): Promise<ClerkSessionSyncResult> {
  const {
    activeSessionId,
    activeClerkUserId,
    migrationPassword,
    storage,
    isCurrent,
    fetchMe,
    logout,
    getToken,
    exchange
  } = deps;

  if (!isCurrent()) return { status: "stale" };

  if (migrationPassword === undefined) {
    const cached = readCachedClerkSession(storage);
    if (cachedSessionMatches(cached, activeSessionId, activeClerkUserId)) {
      try {
        const existing = await fetchMe();
        if (!isCurrent()) return { status: "stale" };
        if (typeof existing.user?.id === "string" && existing.user.id === cached.localUserId) {
          return { status: "reused", localUserId: cached.localUserId };
        }
      } catch {
        // Existing session cookie expired or was revoked; fall back to full exchange.
      }
      if (!isCurrent()) return { status: "stale" };
      clearCachedClerkSession(storage);
    }
    await logout();
  }

  if (!isCurrent()) return { status: "stale" };
  const token = await getToken();
  if (!token) {
    throw new Error("Clerk did not return a session token");
  }
  if (!isCurrent()) return { status: "stale" };

  const exchanged = await exchange(token, migrationPassword);
  if (!isCurrent()) return { status: "stale" };

  const localUserId = typeof exchanged.user?.id === "string" ? exchanged.user.id : activeClerkUserId;
  writeCachedClerkSession(storage, {
    sessionId: activeSessionId,
    clerkUserId: activeClerkUserId,
    localUserId
  });
  return { status: "exchanged", localUserId };
}
