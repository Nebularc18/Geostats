import type { UploadAsset } from "./upload";

export type InboxEntry = {
  uri: string;
  name: string;
  size: number;
  modificationTime?: number | null;
};

export type InboxFileHandle = {
  uri: string;
  size: number;
  exists: boolean;
  rename(name: string): void;
  delete(): void;
};

export type InboxStorage = {
  listEntries(): InboxEntry[];
  sourceSize(uri: string): number;
  createTemp(fileName: string): InboxFileHandle;
  copyTo(sourceUri: string, target: InboxFileHandle): Promise<void>;
  openSaved(fileName: string): InboxFileHandle;
  deleteUri(uri: string): void;
  newId(): string;
  now?: () => number;
};

export const MAX_INBOX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_INBOX_TOTAL_BYTES = 256 * 1024 * 1024;

export function createImportInbox(storage: InboxStorage) {
  const now = storage.now ?? Date.now;

  // A process exit during a copy must never make a partial document reviewable.
  for (const entry of storage.listEntries()) {
    if (entry.name.endsWith(".partial") && entry.modificationTime != null && entry.modificationTime < now() - 3600000) {
      storage.deleteUri(entry.uri);
    }
  }

  function list(): UploadAsset[] {
    return storage.listEntries()
      .filter((file) => /\.(zip|gpx)$/i.test(file.name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((file) => ({ uri: file.uri, name: file.name.slice(file.name.indexOf("_") + 1) }));
  }

  async function add(assets: UploadAsset[]) {
    let used = storage.listEntries()
      .filter((file) => /\.(zip|gpx)$/i.test(file.name))
      .reduce((sum, item) => sum + item.size, 0);
    const created: InboxFileHandle[] = [];
    try {
      for (const asset of assets) {
        const name = asset.name.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(-160);
        if (!/\.(gpx|zip)$/i.test(name)) throw new Error("Choose GPX or ZIP files only.");
        const limit = Math.min(MAX_INBOX_FILE_BYTES, MAX_INBOX_TOTAL_BYTES - used);
        if (storage.sourceSize(asset.uri) > limit) throw new Error("File too large or inbox full. Remove saved files and retry.");
        const id = storage.newId();
        const temp = storage.createTemp(id + ".partial");
        try {
          await storage.copyTo(asset.uri, temp);
          if (!temp.size || temp.size > limit) throw new Error("Cannot save this file. Check its size and available space.");
          used += temp.size;
          const savedName = id + "_" + name;
          temp.rename(savedName);
          created.push(storage.openSaved(savedName));
        } catch (error) {
          if (temp.exists) temp.delete();
          throw error;
        }
      }
    } catch (error) {
      for (const saved of created) {
        try {
          if (saved.exists) saved.delete();
        } catch {
          // Best-effort rollback of earlier files in the failed batch.
        }
      }
      throw error;
    }
  }

  function remove(asset: UploadAsset) {
    if (list().some((item) => item.uri === asset.uri)) storage.deleteUri(asset.uri);
  }

  return { list, add, remove };
}
