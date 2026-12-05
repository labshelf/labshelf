// Stores the paper glossary (glossary.json in the paper's own folder) and holds the read-modify-write shared with the project glossary store.
// CONTRACT: documents/contracts/library-format.md#layout
import { KeyedQueue } from "../async/index.js";
import type { GlossaryReadResult } from "./entry.js";
import { parseGlossaryFile, serializeGlossaryFile } from "./glossaryFile.js";

/** Reads and writes one glossary file; readText gives undefined when the file does not exist. */
export interface GlossaryFileDeps { readText(path: string): Promise<string | undefined>; writeText(path: string, text: string): Promise<void> }

export interface GlossaryStore<K> { read(key: K): Promise<import("./entry.js").GlossaryReadResult>; update(key: K, change: (glossary: import("./entry.js").Glossary) => import("./entry.js").Glossary): Promise<import("./entry.js").Glossary> }

/** Thrown by update when the file must not be written (unreadable or a newer version) or the key has no file. */
class GlossaryWriteError extends Error {
  constructor(readonly path: string | undefined, reason: string) {
    super(path === undefined ? reason : `${reason} (${path})`);
    this.name = "GlossaryWriteError";
  }
}

const EMPTY_READ = parseGlossaryFile(undefined);

/** A missing file is an empty writable glossary; an unreadable or newer-version file, or one that cannot be read at all, is empty and read-only. */
async function readGlossaryAt(deps: GlossaryFileDeps, path: string): Promise<GlossaryReadResult> {
  let result: GlossaryReadResult;
  try {
    result = parseGlossaryFile(await deps.readText(path));
  } catch (error) {
    return { ...EMPTY_READ, readOnlyReason: `glossary.json could not be read: ${error instanceof Error ? error.message : String(error)}` };
  }
  return result.readOnlyReason === undefined ? result : { glossary: EMPTY_READ.glossary, warnings: result.warnings, readOnlyReason: result.readOnlyReason };
}

/**
 * Builds a glossary store over files found by `pathOf`. Updates run one at a time per file and each change sees the
 * file the previous update wrote; an update whose bytes equal the current file's writes nothing.
 * @param missing the reason update rejects for a key that has no file path
 */
export function createGlossaryFileStore<K>(deps: GlossaryFileDeps, pathOf: (key: K) => Promise<string | undefined>, missing: (key: K) => string): GlossaryStore<K> {
  const queue = new KeyedQueue();
  return {
    async read(key) {
      const path = await pathOf(key);
      return path === undefined ? EMPTY_READ : readGlossaryAt(deps, path);
    },
    async update(key, change) {
      const path = await pathOf(key);
      if (path === undefined) { throw new GlossaryWriteError(undefined, missing(key)); }
      return queue.run(path, async () => {
        const current = await readGlossaryAt(deps, path);
        if (current.readOnlyReason !== undefined) { throw new GlossaryWriteError(path, current.readOnlyReason); }
        const next = change(current.glossary);
        const text = serializeGlossaryFile(next);
        if (text !== serializeGlossaryFile(current.glossary)) { await deps.writeText(path, text); }
        return next;
      });
    },
  };
}

/** The paper glossary store, keyed by paper id; `pathOf` gives the paper folder's glossary.json, or undefined for a paper without a folder. */
export function createPaperGlossaryStore(deps: GlossaryFileDeps & { pathOf(paperId: string): Promise<string | undefined> }): GlossaryStore<string> {
  return createGlossaryFileStore(deps, (paperId) => deps.pathOf(paperId), (paperId) => `Paper ${paperId} has no folder to hold its glossary.`);
}
