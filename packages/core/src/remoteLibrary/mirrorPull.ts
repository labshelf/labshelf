/** Brings a cloud-primary library down into the library folder when a computer turns Remote access on: under the writer
 * lease, every Mirror row missing locally is written (a `.labshelf-keep` marker row only creates its folder), an equal one
 * is left alone and a different local file is kept while the cloud version is written beside it as a conflict copy. Each
 * row on disk is recorded in the device's table, so the first sync neither re-uploads it nor deletes a row that is not on
 * disk. Only when every row is on disk is `cloudPrimary` turned off; nothing in the Mirror is deleted here. */
import { deriveTextSha256Hex } from "../hash/index.js";
import { conflictCopyPath } from "../library/conflicts/conflictCopy.js";
import type { MirrorEditFiles } from "./mirrorEdits.js";
import type { MirrorIndexRow, MirrorRelay } from "./mirrorRelay.js";
import { stateForMirror, type MirrorState, type MirrorStateStore } from "./mirrorState.js";

/** The library files a pull writes, by library-relative path; `makeDir` creates a folder with its parents. */
export interface MirrorPullFiles extends MirrorEditFiles {
  makeDir(path: string): Promise<void>;
}

export interface MirrorPullDeps {
  relay: Pick<MirrorRelay, "lease" | "status" | "index" | "readFile" | "setSettings">;
  files: MirrorPullFiles;
  state: MirrorStateStore;
}

export interface MirrorPullResult { written: number; unchanged: number; folders: number; conflicts: string[] }

// CONTRACT: documents/contracts/remote-library.md#switch — the page keeps an empty folder as this marker row.
export const FOLDER_MARKER = ".labshelf-keep";
/** Rows between lease renewals and table writes. */
const STEP = 50;

const BUSY_MESSAGE = "Another device is syncing your remote library. Try again in a minute.";

/** A library-relative path with no empty, `.` or `..` segment, no backslash and no hidden top folder (the device-local `.labshelf`). */
function isSafePath(path: string): boolean {
  const segments = path.split("/");
  return !path.includes("\\") && !segments[0]!.startsWith(".")
    && segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

const folderOfMarker = (path: string): string | undefined =>
  path.endsWith(`/${FOLDER_MARKER}`) ? path.slice(0, -FOLDER_MARKER.length - 1) : undefined;

type Outcome = "written" | "unchanged" | "folder" | { copy: string };

async function cloudBytes(deps: MirrorPullDeps, row: MirrorIndexRow): Promise<Uint8Array> {
  const bytes = await deps.relay.readFile(row.path);
  if ((await deriveTextSha256Hex(bytes)) !== row.hash) { throw new Error(`${row.path} changed in Cloudflare while LabShelf copied it.`); }
  return bytes;
}

async function pullRow(deps: MirrorPullDeps, row: MirrorIndexRow): Promise<Outcome> {
  if (!isSafePath(row.path)) { throw new Error(`${row.path} is not a library path.`); }
  const folder = folderOfMarker(row.path);
  if (folder !== undefined) {
    // INVARIANT: the marker only stands for an empty folder; it is never written as a file.
    await deps.files.makeDir(folder);
    return "folder";
  }
  const local = await deps.files.readBytes(row.path);
  if (local !== undefined && (await deriveTextSha256Hex(local)) === row.hash) { return "unchanged"; }
  const bytes = await cloudBytes(deps, row);
  if (local === undefined) {
    await deps.files.writeBytes(row.path, bytes);
    return "written";
  }
  const copy = conflictCopyPath(row.path);
  await deps.files.writeBytes(copy, bytes);
  return { copy };
}

async function pullRows(deps: MirrorPullDeps, rows: MirrorIndexRow[], state: MirrorState): Promise<{ result: MirrorPullResult; failed: string[] }> {
  const result: MirrorPullResult = { written: 0, unchanged: 0, folders: 0, conflicts: [] };
  const failed: string[] = [];
  for (const [at, row] of rows.entries()) {
    if (at > 0 && at % STEP === 0) {
      await deps.state.write(state);
      if (!await deps.relay.lease("renew")) { throw new Error(BUSY_MESSAGE); }
    }
    let outcome: Outcome;
    try {
      outcome = await pullRow(deps, row);
    } catch {
      // Left out of the table, so no sync deletes it from the Mirror; the next turn-on tries again.
      failed.push(row.path);
      continue;
    }
    if (outcome === "written") { result.written += 1; } else if (outcome === "unchanged") { result.unchanged += 1; }
    else if (outcome === "folder") { result.folders += 1; } else { result.conflicts.push(outcome.copy); }
    state.rows[row.path] = { hash: row.hash, size: row.size, kind: row.kind };
  }
  await deps.state.write(state);
  return { result, failed };
}

/** Throws, leaving `cloudPrimary` on, when the lease is held elsewhere or any row could not be brought to disk. */
export async function pullCloudLibrary(deps: MirrorPullDeps): Promise<MirrorPullResult> {
  if (!await deps.relay.lease("acquire")) { throw new Error(BUSY_MESSAGE); }
  try {
    const status = await deps.relay.status();
    const rows = await deps.relay.index();
    const state = stateForMirror(await deps.state.read(), status.generation);
    const { result, failed } = await pullRows(deps, rows, state);
    if (failed.length > 0) {
      throw new Error(`LabShelf could not copy ${failed.length} file${failed.length === 1 ? "" : "s"} from Cloudflare (${failed[0]}${failed.length > 1 ? ", ..." : ""}). `
        + "Your library stays in Cloudflare; turn Remote access on again to retry.");
    }
    // Still under the lease, so no sync runs between the pull and the switch to the computer as the source of truth.
    await deps.relay.setSettings({ cloudPrimary: false });
    return result;
  } finally {
    await deps.relay.lease("release").catch(() => undefined);
  }
}
