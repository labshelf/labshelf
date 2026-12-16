/** Lists and reads the files of a repo item's checkout, never outside it. */
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { isBinaryContent } from "../../encoding/index.js";
import { findFileInside } from "../../files/node/index.js";
import { checkRelativePath } from "../../path/index.js";
import { isAmbiguousFile, readAmbiguousFiles } from "./ambiguousFiles.js";
import { limitsOf, type SourceReadEnv } from "./env.js";
import type { RepoActions, RepoItem, SourceUnavailable } from "./repos.js";
import { walkFiles } from "./walkFiles.js";

export interface SnapshotFile { path: string; bytes: number }

export type SnapshotListing = { status: "ready"; files: SnapshotFile[]; /** More files exist than were listed. */ truncated: boolean; /** Files this computer cannot show (ambiguousFiles.ts); absent when there are none. */ ambiguous?: string[] } | SourceUnavailable;

export type SnapshotRead =
  /** `firstLine` and `lastLine` are the 1-based lines `text` holds; 0 for both when the range is past the end. */
  | { status: "text"; text: string; firstLine: number; lastLine: number; totalLines: number }
  | { status: "binary" | "too-large"; bytes: number }
  | { status: "missing" }
  /** The commit has the file, but this computer cannot keep its name apart from another one's. */
  | { status: "ambiguous"; message: string }
  /** The path could leave the checkout. */
  | { status: "refused"; message: string }
  | SourceUnavailable;

export interface SnapshotReadOptions {
  /** 1-based and inclusive; `end` absent reads to the last line. */
  lines?: { start: number; end?: number } | undefined;
  signal?: AbortSignal;
}

const AMBIGUOUS = "This computer cannot keep the file apart from another one of the commit whose name differs only in upper and lower case or in how an accent is written, so neither is shown";

const isGitFolder = (name: string): boolean => name.toLowerCase() === ".git";

function pickLines(text: string, lines: SnapshotReadOptions["lines"]): Extract<SnapshotRead, { status: "text" }> {
  const all = text.split("\n");
  // A final line break ends the last line; it does not start another.
  if (all.length > 1 && all.at(-1) === "") { all.pop(); }
  const totalLines = all.length;
  if (!lines) { return { status: "text", text, firstLine: 1, lastLine: totalLines, totalLines }; }
  const first = Math.max(1, Math.floor(lines.start));
  const last = Math.min(totalLines, Math.floor(lines.end ?? totalLines));
  if (!(first <= last)) { return { status: "text", text: "", firstLine: 0, lastLine: 0, totalLines }; }
  return { status: "text", text: all.slice(first - 1, last).join("\n"), firstLine: first, lastLine: last, totalLines };
}

export interface SnapshotReaders {
  /** Every file of the item's checkout, `.git` and links left out; fetches the checkout when the cache has none. */
  listSnapshotFiles(env: SourceReadEnv, item: RepoItem, options?: { signal?: AbortSignal }): Promise<SnapshotListing>;
  /** One file as UTF-8 text, whole or some of its lines; fetches the checkout when the cache has none. */
  readSnapshotFile(env: SourceReadEnv, item: RepoItem, file: string, options?: SnapshotReadOptions): Promise<SnapshotRead>;
}

export function createSnapshotReaders(ensureSnapshot: RepoActions["ensureSnapshot"]): SnapshotReaders {
  return {
    async listSnapshotFiles(env, item, options = {}) {
      const snapshot = await ensureSnapshot(env, item, options);
      if (snapshot.status !== "ready") { return snapshot; }
      const { files, truncated } = await walkFiles(snapshot.dir, { skip: isGitFolder, maxFiles: limitsOf(env).repoFiles });
      const sized: SnapshotFile[] = [];
      for (const file of files) { sized.push({ path: file, bytes: (await fs.lstat(path.join(snapshot.dir, file))).size }); }
      const ambiguous = await readAmbiguousFiles(snapshot.dir);
      return { status: "ready", files: sized, truncated, ...(ambiguous.length ? { ambiguous } : {}) };
    },
    async readSnapshotFile(env, item, file, options = {}) {
      const problem = checkRelativePath(file) ?? (file.split("/").some(isGitFolder) ? "is inside .git" : undefined);
      if (problem !== undefined) { return { status: "refused", message: `The path ${problem}` }; }
      const snapshot = await ensureSnapshot(env, item, options.signal ? { signal: options.signal } : {});
      if (snapshot.status !== "ready") { return snapshot; }
      const found = await findFileInside(snapshot.dir, file);
      if (found === "outside") { return { status: "refused", message: "The path leads out of the repository" }; }
      if (found === undefined) { return await isAmbiguousFile(snapshot.dir, file) ? { status: "ambiguous", message: AMBIGUOUS } : { status: "missing" }; }
      const { size } = await fs.stat(found);
      if (size > limitsOf(env).readBytes) { return { status: "too-large", bytes: size }; }
      const content = new Uint8Array(await fs.readFile(found));
      return isBinaryContent(content) ? { status: "binary", bytes: size } : pickLines(new TextDecoder().decode(content), options.lines);
    },
  };
}
