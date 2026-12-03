/** A migration source over the bytes of a zip file. */
import { unzipSync } from "fflate";
import { missingSourceFile, resolveSourcePath, type MigrationEntry, type MigrationSource } from "./port.js";

const isJunk = (path: string): boolean => path.startsWith("__MACOSX/") || path === "__MACOSX" || path.split("/").pop() === ".DS_Store";

/** @returns the zip's files by root-relative path: junk entries dropped, and the single top folder stripped when every file lies under it. */
function readFiles(bytes: Uint8Array): Map<string, Uint8Array> {
  let archive: Record<string, Uint8Array>;
  try {
    archive = unzipSync(bytes);
  } catch (error) {
    throw new Error("Not a zip file", { cause: error });
  }
  const files = new Map<string, Uint8Array>();
  for (const [path, data] of Object.entries(archive)) {
    if (path.endsWith("/") || isJunk(path)) continue;
    files.set(path, data);
  }
  const tops = new Set([...files.keys()].map((path) => path.split("/")[0]));
  const stripped = tops.size === 1 && [...files.keys()].every((path) => path.includes("/"));
  if (!stripped) return files;
  const rooted = new Map<string, Uint8Array>();
  for (const [path, data] of files) rooted.set(path.slice(path.indexOf("/") + 1), data);
  return rooted;
}

/** @returns a source over a zip held in memory; `name` is the zip file name, shown without `.zip`. */
export function createZipSource(bytes: Uint8Array, name: string): MigrationSource {
  const files = readFiles(bytes);
  const directories = new Map<string, Map<string, MigrationEntry["kind"]>>([["", new Map()]]);
  for (const path of files.keys()) {
    const parts = path.split("/");
    for (let depth = 0; depth < parts.length; depth++) {
      const dir = parts.slice(0, depth).join("/");
      const kind = depth === parts.length - 1 ? "file" : "directory";
      const children = directories.get(dir) ?? new Map<string, MigrationEntry["kind"]>();
      children.set(parts[depth]!, kind);
      directories.set(dir, children);
    }
  }
  return {
    name: name.replace(/\.zip$/i, ""),
    async list(dir) {
      const children = directories.get(resolveSourcePath(dir));
      return children ? [...children].map(([entryName, kind]) => ({ name: entryName, kind })) : [];
    },
    async read(path) {
      const data = files.get(resolveSourcePath(path));
      if (!data) throw missingSourceFile(path);
      return data;
    },
    async stat(path) {
      const resolved = resolveSourcePath(path);
      const data = files.get(resolved);
      if (data) return { kind: "file", size: data.length };
      return directories.has(resolved) ? { kind: "directory", size: 0 } : undefined;
    },
  };
}
