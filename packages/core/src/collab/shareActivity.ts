// Records in a share's index who shared it and who made its newest edit, and reads both back for the project list.
// CONTRACT: documents/contracts/collaboration.md#docs
import type { Doc } from "yjs";
import type { ShareSession } from "./docSync.js";
import { INDEX_DOC_KEY } from "./docSync.js";
import { systemScheduler, type SessionScheduler } from "./channel.js";
import { DISK_ORIGIN } from "./mirror/fileReconcile.js";
import { readRelayList } from "./relays/relayList.js";

/** The newest edit a member made, as the index's `activity.lastEdit` holds it: their user name and epoch ms. */
export interface LastEdit {
  by: string;
  at: number;
}

/** What a share tells about itself: `owner` is absent when it is this user, `modifiedBy` when no edit is recorded. */
export interface ShareFacts {
  owner?: string;
  modifiedBy?: { name: string; self: boolean };
}

const LAST_EDIT_KEY = "lastEdit";
/** The origin of the activity writes, so they never count as an edit themselves. */
export const ACTIVITY_ORIGIN = Symbol("activity");
/** Each write is an update every member receives, so one share records at most one per this many ms. */
export const LAST_EDIT_THROTTLE_MS = 30_000;

export const readShareIndexDocActivity = (index: Doc) => index.getMap<unknown>("activity");

/** Writes `owner` into the `share` map unless one is there; true when it wrote. */
export function writeShareOwner(index: Doc, name: string): boolean {
  const share = index.getMap<unknown>("share");
  if (share.has("owner") || name === "") { return false; }
  share.set("owner", name);
  return true;
}

/** `share.owner`, else the member who offered the first relay, for shares made before `owner` was written. */
export function readShareOwner(index: Doc): string | undefined {
  const owner = index.getMap<unknown>("share").get("owner");
  if (typeof owner === "string" && owner !== "") { return owner; }
  return readRelayList(index)[0]?.addedBy || undefined;
}

/** Peers write the index, so a missing or malformed value reads as no edit. */
export function readLastEdit(index: Doc): LastEdit | undefined {
  const value = readShareIndexDocActivity(index).get(LAST_EDIT_KEY) as Partial<LastEdit> | null | undefined;
  if (typeof value !== "object" || value === null) { return undefined; }
  const { by, at } = value;
  return typeof by === "string" && by !== "" && typeof at === "number" && Number.isFinite(at) ? { by, at } : undefined;
}

/** Keeps the newest edit: an older one than the recorded one is not written. Unknown keys of the map stay. */
export function writeLastEdit(index: Doc, edit: LastEdit): boolean {
  const current = readLastEdit(index);
  if (current && current.at >= edit.at) { return false; }
  index.transact(() => readShareIndexDocActivity(index).set(LAST_EDIT_KEY, { by: edit.by, at: edit.at }), ACTIVITY_ORIGIN);
  return true;
}

export function readShareFacts(index: Doc, self: string): ShareFacts {
  const owner = readShareOwner(index);
  const edit = readLastEdit(index);
  return {
    ...(owner !== undefined && owner !== self ? { owner } : {}),
    ...(edit ? { modifiedBy: { name: edit.by, self: edit.by === self } } : {}),
  };
}

export interface LocalEditTrackerOptions {
  /** This user's name as the share shows it, read at each write. */
  self(): string;
  scheduler?: SessionScheduler;
  throttleMs?: number;
}

export interface LocalEditTracker {
  /** Writes a pending edit at once and stops tracking. */
  close(): void;
}

/**
 * Records this member's edits in `activity.lastEdit`: every file doc update that did not come from a peer (the mirror taking a disk
 * change in, a shared editor's edit, a restore), and the index changes the mirror makes from disk. At most one write per throttle
 * window; the edits in between are written once it ends, with the newest time.
 */
export function trackLocalEdits(session: Pick<ShareSession, "index" | "docs" | "onDoc" | "remoteOrigin">, options: LocalEditTrackerOptions): LocalEditTracker {
  const scheduler = options.scheduler ?? systemScheduler;
  const throttleMs = options.throttleMs ?? LAST_EDIT_THROTTLE_MS;
  let lastWrite: number | undefined;
  let pendingAt: number | undefined;
  let cancelTimer: (() => void) | undefined;
  let closed = false;
  const stops: (() => void)[] = [];

  const write = (): void => {
    cancelTimer = undefined;
    if (pendingAt === undefined) { return; }
    const at = pendingAt;
    pendingAt = undefined;
    lastWrite = scheduler.now();
    writeLastEdit(session.index, { by: options.self(), at });
  };
  const edited = (): void => {
    if (closed) { return; }
    const now = scheduler.now();
    pendingAt = Math.max(pendingAt ?? 0, now);
    if (cancelTimer) { return; }
    const wait = lastWrite === undefined ? 0 : lastWrite + throttleMs - now;
    if (wait <= 0) { write(); return; }
    cancelTimer = scheduler.after(wait, write);
  };
  const watch = (docKey: string, doc: Doc): void => {
    const isIndex = docKey === INDEX_DOC_KEY;
    const onUpdate = (_update: Uint8Array, origin: unknown): void => {
      if (isIndex ? origin === DISK_ORIGIN : origin !== session.remoteOrigin) { edited(); }
    };
    doc.on("update", onUpdate);
    stops.push(() => doc.off("update", onUpdate));
  };
  watch(INDEX_DOC_KEY, session.index);
  for (const [docKey, doc] of session.docs()) { if (docKey !== INDEX_DOC_KEY) { watch(docKey, doc); } }
  stops.push(session.onDoc((docKey, doc) => { if (docKey !== INDEX_DOC_KEY) { watch(docKey, doc); } }));
  return {
    close: () => {
      if (closed) { return; }
      closed = true;
      stops.forEach((stop) => stop());
      cancelTimer?.();
      write();
    },
  };
}
