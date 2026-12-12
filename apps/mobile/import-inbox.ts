import { Directory, File, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import { createImportInbox, type InboxFileHandle } from "./import-inbox-store";

export async function openImportInbox(server: string, user: string) {
  const scope = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, JSON.stringify([server, user]));
  const directory = new Directory(Paths.document, "imports-" + scope);
  directory.create({ idempotent: true, intermediates: true });

  const fileHandles = new WeakMap<InboxFileHandle, File>();

  function wrapFile(file: File): InboxFileHandle {
    const handle: InboxFileHandle = {
      get uri() { return file.uri; },
      get size() { return file.size; },
      get exists() { return file.exists; },
      rename(name: string) { file.rename(name); },
      delete() { file.delete(); }
    };
    fileHandles.set(handle, file);
    return handle;
  }

  return createImportInbox({
    listEntries() {
      return directory.list()
        .filter((entry): entry is File => entry instanceof File)
        .map((file) => ({
          uri: file.uri,
          name: file.name,
          size: file.size,
          modificationTime: file.modificationTime
        }));
    },
    sourceSize(uri: string) {
      return new File(uri).size;
    },
    createTemp(fileName: string) {
      return wrapFile(new File(directory, fileName));
    },
    async copyTo(sourceUri: string, target: InboxFileHandle) {
      const targetFile = fileHandles.get(target);
      if (!targetFile) throw new Error("Invalid temporary inbox file.");
      await new File(sourceUri).copy(targetFile);
    },
    openSaved(fileName: string) {
      return wrapFile(new File(directory, fileName));
    },
    deleteUri(uri: string) {
      new File(uri).delete();
    },
    newId() {
      return Date.now() + "-" + Crypto.randomUUID();
    }
  });
}
