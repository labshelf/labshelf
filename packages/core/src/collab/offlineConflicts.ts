// Finds the lines of a shared text file that this member and another both changed without seeing each other's edit, such as
// two members editing one line while the relay was down. The CRDT merge keeps both edits character by character; this only tells.
// CONTRACT: documents/contracts/collaboration.md#offline-edits
import * as Y from "yjs";
import type { ShareSession } from "./docSync.js";
import { INDEX_DOC_KEY } from "./docSync.js";

/** Lines are 1-based and inclusive, in the merged text. */
interface LineRange {
  from: number;
  to: number;
}

export interface OfflineConflict {
  /** The shared file's relative POSIX path. */
  path: string;
  lines: LineRange[];
}

export interface OfflineConflictTracker {
  close(): void;
}

type ConflictSession = Pick<ShareSession, "docs" | "onDoc" | "remoteOrigin" | "peers" | "onPeerCatchUp">;

interface IdRange { client: number; from: number; to: number }

type DeleteSet = Y.Transaction["deleteSet"];
type SharedType = NonNullable<ReturnType<Y.Doc["share"]["get"]>>;

/** The edits this member made while no peer was connected, until a peer's catch-up shows the peers have them. */
interface UnsharedEdits {
  inserted: IdRange[];
  deleted: DeleteSet;
}

const TEXT_KEY = "content";

const insertedBy = (transaction: Y.Transaction, keep: (client: number) => boolean): IdRange[] =>
  [...transaction.afterState].flatMap(([client, to]) => {
    const from = transaction.beforeState.get(client) ?? 0;
    return to > from && keep(client) ? [{ client, from, to }] : [];
  });

function addInserted(ranges: IdRange[], added: readonly IdRange[]): void {
  for (const range of added) {
    const last = ranges.filter((each) => each.client === range.client).at(-1);
    if (last && last.to === range.from) { last.to = range.to; } else { ranges.push({ ...range }); }
  }
}

const inRanges = (ranges: readonly IdRange[], client: number, clock: number): boolean =>
  ranges.some((range) => range.client === client && clock >= range.from && clock < range.to);

/** The 1-based lines of the merged text that hold both an unshared local edit and an edit of this remote transaction. */
function findOfflineConflictLines(text: SharedType, unshared: UnsharedEdits, remote: Y.Transaction): LineRange[] {
  const remoteInserted = insertedBy(remote, (client) => client !== text.doc?.clientID);
  const local = new Set<number>();
  const theirs = new Set<number>();
  const mark = (line: number, client: number, clock: number): void => {
    const id = Y.createID(client, clock);
    if (inRanges(unshared.inserted, client, clock) || Y.isDeleted(unshared.deleted, id)) { local.add(line); }
    if (inRanges(remoteInserted, client, clock) || Y.isDeleted(remote.deleteSet, id)) { theirs.add(line); }
  };
  let line = 1;
  for (let item = text._start; item; item = item.right) {
    const { client, clock } = item.id;
    // A deleted run belongs to the line it sits in.
    if (item.deleted || !item.countable) {
      for (let offset = 0; offset < item.length; offset += 1) { mark(line, client, clock + offset); }
      continue;
    }
    const content = item.content instanceof Y.ContentString ? item.content.str : undefined;
    for (let offset = 0; offset < item.length; offset += 1) {
      mark(line, client, clock + offset);
      if (content?.[offset] === "\n") { line += 1; }
    }
  }
  return toRanges([...local].filter((each) => theirs.has(each)));
}

function toRanges(lines: number[]): LineRange[] {
  const ranges: LineRange[] = [];
  for (const line of lines.sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && last.to + 1 >= line) { last.to = Math.max(last.to, line); } else { ranges.push({ from: line, to: line }); }
  }
  return ranges;
}

/**
 * Watches every text file doc of the session. A local edit made while no peer is connected is unshared; a peer update that lands on a
 * line holding an unshared edit is reported. The unshared edits of a doc are dropped once a peer's catch-up of that doc has arrived,
 * since from then on both sides saw each other's edits.
 */
export function trackOfflineConflicts(session: ConflictSession, onConflict: (conflict: OfflineConflict) => void): OfflineConflictTracker {
  const unsharedByDoc = new Map<string, UnsharedEdits>();
  const stops: (() => void)[] = [];

  const watch = (docKey: string, doc: Y.Doc): void => {
    if (docKey === INDEX_DOC_KEY) { return; }
    const onTransaction = (transaction: Y.Transaction): void => {
      if (transaction.origin !== session.remoteOrigin) {
        if (session.peers.length > 0) { return; }
        const unshared = unsharedByDoc.get(docKey) ?? { inserted: [], deleted: Y.createDeleteSet() };
        addInserted(unshared.inserted, insertedBy(transaction, (client) => client === doc.clientID));
        unshared.deleted = Y.mergeDeleteSets([unshared.deleted, transaction.deleteSet]);
        unsharedByDoc.set(docKey, unshared);
        return;
      }
      const unshared = unsharedByDoc.get(docKey);
      const text = doc.share.get(TEXT_KEY);
      if (!unshared || !text || !transaction.changed.has(text)) { return; }
      const lines = findOfflineConflictLines(text, unshared, transaction);
      if (lines.length > 0) { onConflict({ path: docKey, lines }); }
    };
    doc.on("afterTransaction", onTransaction);
    stops.push(() => doc.off("afterTransaction", onTransaction));
  };

  for (const [docKey, doc] of session.docs()) { watch(docKey, doc); }
  stops.push(
    session.onDoc(watch),
    session.onPeerCatchUp((docKey) => { unsharedByDoc.delete(docKey); }),
  );
  return {
    close: () => {
      stops.forEach((stop) => stop());
      unsharedByDoc.clear();
    },
  };
}
