import { File, Paths } from "expo-file-system";
import { legacyOfflineFieldNotesFileName, offlineFieldNotesFileName } from "./offline-store-paths";

export type OfflineFieldNote = {
  id: string;
  gcCode: string;
  note: string;
  createdAt: string;
};

function fieldNotesFile(apiBaseUrl: string, userId: string, suffix = "") {
  return new File(Paths.document, offlineFieldNotesFileName(apiBaseUrl, userId, suffix));
}

function legacyFieldNotesFile(userId: string, suffix = "") {
  return new File(Paths.document, legacyOfflineFieldNotesFileName(userId, suffix));
}

export async function loadOfflineFieldNotes(apiBaseUrl: string, userId: string): Promise<OfflineFieldNote[]> {
  const candidates = [
    fieldNotesFile(apiBaseUrl, userId),
    fieldNotesFile(apiBaseUrl, userId, ".previous"),
    // Read-only fallback so notes saved before server-scoped filenames remain visible after upgrade.
    legacyFieldNotesFile(userId),
    legacyFieldNotesFile(userId, ".previous"),
  ];
  const file = candidates.find((candidate) => candidate.exists);
  if (!file) return [];
  const parsed = JSON.parse(await file.text());
  if (!Array.isArray(parsed)) throw new Error("Invalid field notes file");
  return parsed;
}

export async function saveOfflineFieldNotes(apiBaseUrl: string, userId: string, notes: OfflineFieldNote[]): Promise<void> {
  const current = fieldNotesFile(apiBaseUrl, userId);
  const previous = fieldNotesFile(apiBaseUrl, userId, ".previous");
  const staged = fieldNotesFile(apiBaseUrl, userId, ".pending");
  staged.write(JSON.stringify(notes));
  const currentName = current.name;

  // Keep a readable copy even if the app stops between the two renames.
  if (current.exists) {
    if (previous.exists) previous.delete();
    current.rename(previous.name);
  }
  staged.rename(currentName);

  // After commit, cleanup can't make the save fail.
  try {
    if (previous.exists) previous.delete();
  } catch {
    // A later write can retry cleanup while the current file is intact.
  }
}
