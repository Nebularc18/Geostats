import { mysteryStorageNamespace } from "./mystery-storage";

export function offlineFieldNotesFileName(apiBaseUrl: string, userId: string, suffix = "") {
  return `geostats-offline-field-notes-${mysteryStorageNamespace(apiBaseUrl, userId)}.json${suffix}`;
}
