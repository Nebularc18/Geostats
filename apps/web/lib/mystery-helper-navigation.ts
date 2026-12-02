import { helperUpdateAvailable } from "./mystery-sync-policy.ts";

export const ORIGIN_SCOPED_HELPER_VERSION = "2.13.0";
export const MYSTERY_LEGACY_HELPER_STORAGE_KEY = "geostats:mystery-helper:requires-document-nav";

const LEGACY_REQUIRED = "1";
const SOFT_NAVIGATION_VERIFIED = "0";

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
      storage.setItem(MYSTERY_LEGACY_HELPER_STORAGE_KEY, LEGACY_REQUIRED);
    } else {
      storage.setItem(MYSTERY_LEGACY_HELPER_STORAGE_KEY, SOFT_NAVIGATION_VERIFIED);
    }
  } catch {
    // Ignore storage access errors in restricted browser contexts.
  }
}

export function recordNoLegacyHelperOnMysteries(
  root: HelperRoot | null | undefined,
  storage: StorageLike | null | undefined
): void {
  if (!storage || hasAttachedMysteryHelper(root)) return;
  try {
    storage.setItem(MYSTERY_LEGACY_HELPER_STORAGE_KEY, SOFT_NAVIGATION_VERIFIED);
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
    // Probe once on first visit when no helper state is recorded yet so an
    // existing <= 2.12.0 helper scoped to /mysteries* can attach and show
    // its update banner. Once /mysteries confirms either no helper or an
    // origin-scoped helper, store "0" and stay on client-side navigation.
    return storage.getItem(MYSTERY_LEGACY_HELPER_STORAGE_KEY) !== SOFT_NAVIGATION_VERIFIED;
  } catch {
    return false;
  }
}
