import { identityFingerprint } from "./mystery-storage";

function normalizedApiScope(apiBaseUrl: string) {
  const parsed = new URL(apiBaseUrl);
  const path = parsed.pathname.replace(/\/+$/, "");
  return {
    host: parsed.hostname.replace(/[^a-z0-9.-]/gi, "_").slice(0, 48) || "server",
    base: `${parsed.origin.toLowerCase()}${path}`,
  };
}

export function legacyOfflineFieldNotesFileName(userId: string, suffix = "") {
  const safeId = userId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "user";
  return `geostats-offline-field-notes-${safeId}.json${suffix}`;
}

export function offlineFieldNotesFileName(apiBaseUrl: string, userId: string, suffix = "") {
  const identity = userId.trim();
  if (!identity) throw new Error("A user ID is required for offline field notes");
  const { host, base } = normalizedApiScope(apiBaseUrl);
  const user = identity.replace(/[^a-z0-9_-]/gi, "_").slice(0, 32) || "user";
  return `geostats-offline-field-notes-${host}-${user}-${identityFingerprint(`${base}\0${identity}`)}.json${suffix}`;
}
