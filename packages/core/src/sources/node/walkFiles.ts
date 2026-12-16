/** Lists the regular files below a folder without following symbolic links. */
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { throwIfAborted } from "./env.js";

export interface WalkOptions {
  /** Entries left out, by name; a folder left out is not entered. */
  skip: (name: string) => boolean;
  /** The walk stops after this many files. */
  maxFiles: number;
  signal?: AbortSignal | undefined;
}

export interface WalkedFiles {
  /** "/"-separated and relative to the folder, in name order. */
  files: string[];
  /** Entries `skip` refused, links and special files. */
  skipped: string[];
  truncated: boolean;
}

export async function walkFiles(folder: string, { skip, maxFiles, signal }: WalkOptions): Promise<WalkedFiles> {
  const found: WalkedFiles = { files: [], skipped: [], truncated: false };
  const walk = async (relative: string): Promise<void> => {
    throwIfAborted(signal);
    const entries = await fs.readdir(path.join(folder, relative), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (found.truncated) { return; }
      const child = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (skip(entry.name) || !(entry.isDirectory() || entry.isFile())) { found.skipped.push(child); }
      else if (entry.isDirectory()) { await walk(child); }
      else if (found.files.length === maxFiles) { found.truncated = true; }
      else { found.files.push(child); }
    }
  };
  await walk("");
  return found;
}
