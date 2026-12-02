export const CLERK_SYNCED_SESSION_STORAGE_KEY = "geostats:clerk-synced-session";

export type CachedClerkSession = {
  sessionId: string;
  clerkUserId: string;
  localUserId: string;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function readCachedClerkSession(storage: StorageLike | null | undefined): CachedClerkSession | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CLERK_SYNCED_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedClerkSession> | null;
    if (
      !parsed ||
      typeof parsed.sessionId !== "string" ||
      !parsed.sessionId ||
      typeof parsed.clerkUserId !== "string" ||
      !parsed.clerkUserId ||
      typeof parsed.localUserId !== "string" ||
      !parsed.localUserId
    ) {
      return null;
    }
    return {
      sessionId: parsed.sessionId,
      clerkUserId: parsed.clerkUserId,
      localUserId: parsed.localUserId
    };
  } catch {
    return null;
  }
}

export function writeCachedClerkSession(
  storage: StorageLike | null | undefined,
  session: CachedClerkSession
): void {
  if (!storage) return;
  try {
    storage.setItem(CLERK_SYNCED_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage access errors in restricted browser contexts.
  }
}

export function clearCachedClerkSession(storage: StorageLike | null | undefined): void {
  if (!storage) return;
  try {
    storage.removeItem(CLERK_SYNCED_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted browser contexts.
  }
}

export function cachedSessionMatches(
  cached: CachedClerkSession | null,
  sessionId: string,
  clerkUserId: string
): cached is CachedClerkSession {
  return Boolean(cached && cached.sessionId === sessionId && cached.clerkUserId === clerkUserId);
}
