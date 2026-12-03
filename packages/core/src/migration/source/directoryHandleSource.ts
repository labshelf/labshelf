/** A migration source over a browser directory handle, typed structurally so core stays runtime-neutral. */
import { missingSourceFile, resolveSourcePath, type MigrationSource } from "./port.js";

/** The part of a File System Access directory handle the source uses, so core needs no DOM types and tests can pass fakes. */
export interface DirectoryHandleLike { readonly kind: "directory"; readonly name: string; entries(): AsyncIterable<[string, { kind: "file" | "directory" }]>; getDirectoryHandle(name: string): Promise<DirectoryHandleLike>; getFileHandle(name: string): Promise<{ getFile(): Promise<{ size: number; arrayBuffer(): Promise<ArrayBuffer> }> }> }

async function walk(root: DirectoryHandleLike, segments: string[]): Promise<DirectoryHandleLike | undefined> {
  let current = root;
  try {
    for (const segment of segments) current = await current.getDirectoryHandle(segment);
  } catch {
    return undefined;
  }
  return current;
}

/** @returns a source over a directory the user picked in the browser. */
export function createDirectoryHandleSource(handle: DirectoryHandleLike): MigrationSource {
  /** @returns the handle of the folder holding `path` and the entry's own name. */
  const locate = async (path: string): Promise<{ parent: DirectoryHandleLike | undefined; leaf: string }> => {
    const segments = resolveSourcePath(path).split("/").filter(Boolean);
    const leaf = segments.pop() ?? "";
    return { parent: await walk(handle, segments), leaf };
  };
  return {
    name: handle.name,
    async list(dir) {
      const folder = await walk(handle, resolveSourcePath(dir).split("/").filter(Boolean));
      if (!folder) return [];
      const entries = [];
      for await (const [name, entry] of folder.entries()) entries.push({ name, kind: entry.kind });
      return entries;
    },
    async read(path) {
      const { parent, leaf } = await locate(path);
      if (!parent || leaf === "") throw missingSourceFile(path);
      try {
        const file = await (await parent.getFileHandle(leaf)).getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch (error) {
        throw missingSourceFile(path, error);
      }
    },
    async stat(path) {
      const { parent, leaf } = await locate(path);
      if (leaf === "") return { kind: "directory", size: 0 };
      if (!parent) return undefined;
      try {
        return { kind: "file", size: (await (await parent.getFileHandle(leaf)).getFile()).size };
      } catch {
        return (await walk(parent, [leaf])) ? { kind: "directory", size: 0 } : undefined;
      }
    },
  };
}
