import { helperUpdateAvailable } from "./mystery-sync-policy.ts";

export const ORIGIN_SCOPED_HELPER_VERSION = "2.13.0";
export const MYSTERY_LEGACY_HELPER_STORAGE_KEY = "geostats:mystery-helper:requires-document-nav";

type HelperRoot = {
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function hasAttachedMysteryHelper(root: HelperRoot | null | undefined): boolean {
  if (!root) return false;
  return Boolean(root.getAttribute("data-geostats-helper-version") || root.hasAttribute("data-geostats-note-batch-support"));
}

export function recordMysteryHelperScope(
  installedVersion: string | null,
  storage: StorageLike | null | undefined
): void {
  if (!storage || installedVersion === null) return;
  try {
    if (helperUpdateAvailable(installedVersion, ORIGIN_SCOPED_HELPER_VERSION)) {
      storage.setItem(MYSTERY_LEGACY_HELPER_STORAGE_KEY, "1");
    } else {
      storage.removeItem(MYSTERY_LEGACY_HELPER_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted browser contexts.
  }
}

export function shouldUseDocumentNavigationForMysteries(
  root: HelperRoot | null | undefined,
  storage: StorageLike | null | undefined
): boolean {
  if (hasAttachedMysteryHelper(root)) return false;
  if (!storage) return false;
  try {
    return storage.getItem(MYSTERY_LEGACY_HELPER_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}
