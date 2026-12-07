/** Keeps the library folders a paired site may reach: random ids mapped to absolute paths in an owner-only JSON file of the Helper data folder; the site only ever sees ids and names. */
// CONTRACT: documents/contracts/helper.md#messages
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { KeyedQueue } from "../../async/index.js";
import { isRecord } from "../../guards/index.js";
import { writeFileAtomic } from "../../library/node/index.js";
import type { LibraryFolderInfo } from "../fsMessages.js";

export interface FolderRegistry {
  list(): Promise<LibraryFolderInfo[]>;
  /** Registers `folder` (absolute) and returns its id; a folder already registered keeps its id. */
  add(folder: string): Promise<LibraryFolderInfo>;
  /** @returns whether the id was registered */
  remove(id: string): Promise<boolean>;
  /** The absolute path of `id`, or undefined when it is not registered. */
  resolve(id: string): Promise<string | undefined>;
}

interface FolderEntry { id: string; name: string; path: string }
interface RegistryFile { version: 1; folders: FolderEntry[] }

const OWNER_ONLY = 0o600;

function readEntries(text: string): FolderEntry[] {
  const data: unknown = JSON.parse(text);
  if (!isRecord(data) || !Array.isArray(data["folders"])) { return []; }
  return data["folders"].filter((entry): entry is FolderEntry =>
    isRecord(entry) && typeof entry["id"] === "string" && typeof entry["name"] === "string" && typeof entry["path"] === "string" && path.isAbsolute(entry["path"]));
}

/** The registry backed by `file`; a missing or unreadable file reads as no folders. */
export function createFolderRegistry(file: string): FolderRegistry {
  // INVARIANT: every change runs after the previous one, so two adds never lose each other.
  const queue = new KeyedQueue();
  const serial = <T>(work: () => Promise<T>): Promise<T> => queue.run(file, work);
  const load = async (): Promise<FolderEntry[]> => {
    try {
      return readEntries(await fs.readFile(file, "utf8"));
    } catch {
      return [];
    }
  };
  const save = async (folders: FolderEntry[]): Promise<void> => {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const data: RegistryFile = { version: 1, folders };
    await writeFileAtomic(file, `${JSON.stringify(data, null, 2)}\n`, undefined, OWNER_ONLY);
    await fs.chmod(file, OWNER_ONLY);
  };
  return {
    list: () => serial(async () => (await load()).map(({ id, name }) => ({ id, name }))),
    add: (folder) => serial(async () => {
      const folders = await load();
      const known = folders.find((entry) => entry.path === folder);
      if (known) { return { id: known.id, name: known.name }; }
      const entry = { id: randomBytes(16).toString("base64url"), name: path.basename(folder) || folder, path: folder };
      await save([...folders, entry]);
      return { id: entry.id, name: entry.name };
    }),
    remove: (id) => serial(async () => {
      const folders = await load();
      const kept = folders.filter((entry) => entry.id !== id);
      if (kept.length === folders.length) { return false; }
      await save(kept);
      return true;
    }),
    resolve: async (id) => (await load()).find((entry) => entry.id === id)?.path,
  };
}
