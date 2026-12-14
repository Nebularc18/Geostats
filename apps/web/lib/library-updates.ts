import { API_URL } from "./api";

export function libraryUpdateKey(account: string) {
  return JSON.stringify(["geostats-library-update", API_URL, account]);
}

export function notifyLibraryUpdate(account: string) {
  try {
    localStorage.setItem(libraryUpdateKey(account), String(Date.now()));
  } catch {
    // Manual recalculation still works when browser storage is disabled.
  }
}
