import assert from "node:assert/strict";
import test from "node:test";
import { createImportInbox, MAX_INBOX_FILE_BYTES, type InboxFileHandle, type InboxStorage } from "./import-inbox-store";

function memoryInboxStorage(sources: Record<string, number>) {
  const files = new Map<string, { name: string; size: number }>();
  let seq = 0;

  function makeHandle(uri: string): InboxFileHandle {
    let currentUri = uri;
    return {
      get uri() { return currentUri; },
      get size() { return files.get(currentUri)?.size ?? 0; },
      get exists() { return files.has(currentUri); },
      rename(name: string) {
        const record = files.get(currentUri);
        if (!record) return;
        files.delete(currentUri);
        currentUri = "inbox://" + name;
        files.set(currentUri, { name, size: record.size });
      },
      delete() {
        files.delete(currentUri);
      }
    };
  }

  const storage: InboxStorage = {
    listEntries() {
      return [...files.entries()].map(([uri, entry]) => ({ uri, name: entry.name, size: entry.size }));
    },
    sourceSize(uri: string) {
      return sources[uri] ?? 0;
    },
    createTemp(fileName: string) {
      return makeHandle("inbox://" + fileName);
    },
    async copyTo(sourceUri: string, target: InboxFileHandle) {
      const size = sources[sourceUri];
      if (size == null) throw new Error("Source missing");
      files.set(target.uri, { name: target.uri.replace("inbox://", ""), size });
    },
    openSaved(fileName: string) {
      return makeHandle("inbox://" + fileName);
    },
    deleteUri(uri: string) {
      files.delete(uri);
    },
    newId() {
      return `1000-id-${++seq}`;
    }
  };

  return { storage, files };
}

test("failed second file rolls back earlier files saved in the same batch", async () => {
  const { storage, files } = memoryInboxStorage({
    "content://one": 1024,
    "content://bad": 512,
    "content://oversized": MAX_INBOX_FILE_BYTES + 1
  });
  const inbox = createImportInbox(storage);

  await assert.rejects(
    () => inbox.add([
      { uri: "content://one", name: "first.gpx" },
      { uri: "content://bad", name: "notes.txt" }
    ]),
    /Choose GPX or ZIP files only/
  );
  assert.deepEqual(inbox.list(), []);
  assert.equal(files.size, 0);

  await assert.rejects(
    () => inbox.add([
      { uri: "content://one", name: "first.gpx" },
      { uri: "content://oversized", name: "huge.zip" }
    ]),
    /File too large or inbox full/
  );
  assert.deepEqual(inbox.list(), []);
  assert.equal(files.size, 0);

  await inbox.add([{ uri: "content://one", name: "first.gpx" }]);
  assert.deepEqual(inbox.list().map((item) => item.name), ["first.gpx"]);
});
