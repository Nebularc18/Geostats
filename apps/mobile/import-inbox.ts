import { Directory, File, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import type { UploadAsset } from "./upload";

export async function openImportInbox(server: string, user: string) {
  const scope = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, JSON.stringify([server, user]));
  const directory = new Directory(Paths.document, "imports-" + scope);
  directory.create({ idempotent: true, intermediates: true });

  // A process exit during a copy must never make a partial document reviewable.
  for (const entry of directory.list()) {
    if (entry instanceof File && entry.name.endsWith(".partial") && entry.modificationTime != null &&
        entry.modificationTime < Date.now() - 3600000) entry.delete();
  }

  function list(): UploadAsset[] {
    return directory.list().filter((file): file is File => file instanceof File && /\.(zip|gpx)$/i.test(file.name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(file => ({ uri: file.uri, name: file.name.slice(file.name.indexOf("_") + 1) }));
  }

  async function add(assets: UploadAsset[]) {
    let used = list().reduce((sum, item) => sum + new File(item.uri).size, 0);
    for (const asset of assets) {
      const file = new File(asset.uri);
      const name = asset.name.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(-160);
      if (!/\.(gpx|zip)$/i.test(name)) throw new Error("Choose GPX or ZIP files only.");
      const limit = Math.min(50 * 1024 * 1024, 256 * 1024 * 1024 - used);
      if (file.size > limit) throw new Error("File too large or inbox full. Remove saved files and retry.");
      const id = Date.now() + "-" + Crypto.randomUUID();
      const temp = new File(directory, id + ".partial");
      try {
        await file.copy(temp);
        if (!temp.size || temp.size > limit) throw new Error("Cannot save this file. Check its size and available space.");
        used += temp.size;
        temp.rename(id + "_" + name);
      } catch (error) {
        if (temp.exists) temp.delete();
        throw error;
      }
    }
  }

  function remove(asset: UploadAsset) {
    if (list().some(item => item.uri === asset.uri)) new File(asset.uri).delete();
  }
  return { list, add, remove };
}
