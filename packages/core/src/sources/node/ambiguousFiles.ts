/**
 * The files of a commit whose names the file system of this computer takes for one name (README and readme, or two spellings of é).
 * Only one of them fits into a checkout, under either name, so none is kept there and their paths are written beside it.
 */
// CONTRACT: documents/contracts/library-format.md#device-local-files
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { isString } from "../../guards/index.js";
import { parseJsonObject } from "../../json/index.js";
import { readOptionalFile, writeFileAtomic } from "../../library/node/index.js";

const foldName = (name: string): string => name.normalize("NFD").toUpperCase().toLowerCase().normalize("NFD");

const listPrefixes = (file: string): string[] => file.split("/").map((_, index, parts) => parts.slice(0, index + 1).join("/"));

/** Groups the files that meet at one folded name where at least one of them is a file; folders that meet only merge. */
function groupSuspects(files: readonly string[]): string[][] {
  const nodes = new Map<string, { spellings: Set<string>; holdsFile: boolean }>();
  for (const file of files) {
    for (const prefix of listPrefixes(file)) {
      const key = foldName(prefix);
      const node = nodes.get(key) ?? { spellings: new Set(), holdsFile: false };
      node.spellings.add(prefix);
      node.holdsFile ||= prefix === file;
      nodes.set(key, node);
    }
  }
  const groups = new Map<string, string[]>();
  for (const file of files) {
    const meeting = listPrefixes(file).map(foldName).find((key) => nodes.get(key)!.holdsFile && nodes.get(key)!.spellings.size > 1);
    if (meeting !== undefined) { groups.set(meeting, [...groups.get(meeting) ?? [], file]); }
  }
  return [...groups.values()];
}

/** A file system that tells the names apart holds each of them as a file of its own. */
async function areKeptApart(dir: string, files: readonly string[]): Promise<boolean> {
  const stats = await Promise.all(files.map((file) => fs.lstat(path.join(dir, file), { bigint: true }).catch(() => undefined)));
  return stats.every((stat) => stat?.isFile()) && new Set(stats.map((stat) => stat!.ino)).size === files.length;
}

/**
 * Removes from a fresh checkout every file that stands there for several files of the commit.
 * @returns the paths in the commit that the checkout cannot hold
 */
export async function removeAmbiguousFiles(dir: string, files: readonly string[]): Promise<string[]> {
  const ambiguous: string[] = [];
  for (const group of groupSuspects(files)) {
    if (!await areKeptApart(dir, group)) { ambiguous.push(...group); }
  }
  for (const file of ambiguous) { await fs.rm(path.join(dir, file), { recursive: true, force: true }); }
  return ambiguous;
}

const recordFile = (snapshotDir: string): string => `${snapshotDir}.ambiguous.json`;

export async function saveAmbiguousFiles(snapshotDir: string, files: readonly string[]): Promise<void> {
  if (files.length === 0) { await fs.rm(recordFile(snapshotDir), { force: true }); return; }
  await writeFileAtomic(recordFile(snapshotDir), `${JSON.stringify({ version: 1, files }, null, 2)}\n`);
}

export async function readAmbiguousFiles(snapshotDir: string): Promise<string[]> {
  const files = parseJsonObject(await readOptionalFile(recordFile(snapshotDir)) ?? "")?.["files"];
  return Array.isArray(files) ? files.filter(isString) : [];
}

export async function isAmbiguousFile(snapshotDir: string, file: string): Promise<boolean> {
  const wanted = foldName(file);
  return (await readAmbiguousFiles(snapshotDir)).some((known) => foldName(known) === wanted);
}
