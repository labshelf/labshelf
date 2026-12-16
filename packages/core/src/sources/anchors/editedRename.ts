/** Tells which file of the new version is an old one that was moved to another folder and edited on the way. */
import { splitLines } from "./textLines.js";

type ReadText = (path: string) => Promise<string | undefined>;

const SHARED_MIN = 0.5;
/** Past this many files of the same name (`index.ts`), comparing each one costs too much. */
const FILES_MAX = 50;

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

function countLines(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of splitLines(text)) {
    const key = line.trim();
    if (key !== "") { counts.set(key, (counts.get(key) ?? 0) + 1); }
  }
  return counts;
}

/** The share of lines two files have in common, indentation and blank lines apart. */
function compareFiles(one: string, other: string): number {
  const counts = [countLines(one), countLines(other)] as const;
  const total = [...counts[0].values(), ...counts[1].values()].reduce((sum, count) => sum + count, 0);
  let shared = 0;
  for (const [line, count] of counts[0]) { shared += Math.min(count, counts[1].get(line) ?? 0); }
  return total === 0 ? 0 : (2 * shared) / total;
}

/**
 * The only file of the same name, new in this version, that shares at least half of its lines with the old one.
 * @param path a path that is gone from the new version
 */
export async function findEditedRename(path: string, oldText: string, paths: readonly string[], files: ReadText, oldFiles: ReadText): Promise<string | undefined> {
  const named = paths.filter((each) => each !== path && nameOf(each) === nameOf(path));
  if (named.length > FILES_MAX) { return undefined; }
  const found: string[] = [];
  for (const each of named) {
    const text = await files(each);
    if (text === undefined || await oldFiles(each) !== undefined) { continue; }
    if (compareFiles(oldText, text) >= SHARED_MIN) { found.push(each); }
  }
  return found.length === 1 ? found[0] : undefined;
}
