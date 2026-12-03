/** A migration source over a folder on disk. */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { missingSourceFile, resolveSourcePath, type MigrationEntry, type MigrationSource } from "../source/port.js";

/** @returns a source over a folder on disk; it also reads absolute paths, which Zotero linked files and absolute `file` fields use. */
export function createFolderSource(root: string): MigrationSource {
  const locate = (target: string): string => (path.isAbsolute(target) ? target : path.join(root, ...resolveSourcePath(target).split("/")));
  const statOf = async (target: string) => await fs.stat(locate(target)).catch(() => undefined);
  return {
    name: path.basename(root),
    async list(dir) {
      const entries = await fs.readdir(locate(dir), { withFileTypes: true }).catch(() => []);
      const listed: MigrationEntry[] = [];
      for (const entry of entries) {
        const isDirectory = entry.isSymbolicLink() ? (await statOf(path.posix.join(dir, entry.name)))?.isDirectory() === true : entry.isDirectory();
        listed.push({ name: entry.name, kind: isDirectory ? "directory" : "file" });
      }
      return listed;
    },
    async read(target) {
      const file = locate(target);
      try {
        return new Uint8Array(await fs.readFile(file));
      } catch (error) {
        throw missingSourceFile(target, error);
      }
    },
    async stat(target) {
      const info = await statOf(target);
      if (!info) return undefined;
      return info.isDirectory() ? { kind: "directory", size: 0 } : { kind: "file", size: info.size };
    },
  };
}
