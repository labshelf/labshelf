// Keeps a TextDocument and the source authority in step for one LabShelf editor panel: client pushes become WorkspaceEdits applied one at a time in
// authority order, their echoes are swallowed, outside edits reach every panel on the same authority as host updates, a document that ends up
// different from the authority resyncs every panel to the document's text, a save waits for the queued batches, and save and dirty follow the document.
import * as vscode from "vscode";
import type { ILogger, SourceAuthority, SourceTextChange, SourceUpdate } from "@labshelf/core";

type Change = SourceTextChange;
type Update = SourceUpdate;
type Authority = SourceAuthority;
/** A webview message either way; the provider parses inbound ones before they reach the sync. */
type Message = { type: string; [key: string]: unknown };

interface DocumentSyncDeps {
  document: vscode.TextDocument;
  authority: Authority;
  applyEdit(edit: vscode.WorkspaceEdit): Thenable<boolean>;
  post(message: Message): void;
  logger: ILogger;
}

interface Member { post(message: Message): void }

/**
 * State shared by every sync on one authority: the panels, the edit in flight, the queue of accepted batches and the document listeners.
 * `pending` counts batches the authority accepted that have not reached the document yet; while it is above zero the document lags the
 * authority, so a change that is not the expected echo cannot be mapped onto the authority and is left to the check when the queue drains.
 */
interface Shared {
  document: vscode.TextDocument;
  authority: Authority;
  logger: ILogger;
  members: Set<Member>;
  expected: Change[][];
  listeners: vscode.Disposable[];
  queue: Promise<void>;
  pending: number;
}

const sharedByAuthority = new WeakMap<Authority, Shared>();

const byPosition = (a: Change, b: Change): number => a.from - b.from || a.to - b.to;

function sameChanges(a: readonly Change[], b: readonly Change[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort(byPosition);
  const right = [...b].sort(byPosition);
  return left.every((change, i) => change.from === right[i]!.from && change.to === right[i]!.to && change.insert === right[i]!.insert);
}

function broadcast(shared: Shared, message: Message): void {
  for (const member of shared.members) member.post(message);
}

function postDirty(shared: Shared): void {
  broadcast(shared, { type: "dirty", dirty: shared.document.isDirty });
}

function resyncMessage(text: string, version: number): Message {
  return { type: "resync", text, version };
}

/**
 * Sends every panel the updates the authority accepted after `from`; a version outside the kept history resyncs them instead.
 * `hostUndo` marks the updates as VS Code's own undo or redo of the document, so each panel drops its undo history.
 */
function broadcastSince(shared: Shared, from: number, hostUndo = false): void {
  const { authority } = shared;
  try {
    const updates = authority.since(from);
    if (updates.length > 0) broadcast(shared, { type: "updates", version: authority.version, updates, ...(hostUndo ? { hostUndo: true } : {}) });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    broadcast(shared, resyncMessage(authority.text(), authority.version));
  }
}

function onDocumentChange(shared: Shared, event: vscode.TextDocumentChangeEvent): void {
  if (event.document.uri.toString() !== shared.document.uri.toString()) return;
  if (event.contentChanges.length === 0) return;
  const changes: Change[] = event.contentChanges
    .map((c) => ({ from: c.rangeOffset, to: c.rangeOffset + c.rangeLength, insert: c.text }))
    .sort(byPosition);
  const index = shared.expected.findIndex((expected) => sameChanges(expected, changes));
  if (index >= 0) {
    shared.expected.splice(index, 1);
  } else if (shared.pending === 0) {
    const before = shared.authority.version;
    shared.authority.external(changes);
    // INVARIANT: an edit has one owner of undo. VS Code's Edit > Undo and Redo revert edits the panels' histories also hold.
    const hostUndo = event.reason === vscode.TextDocumentChangeReason.Undo || event.reason === vscode.TextDocumentChangeReason.Redo;
    broadcastSince(shared, before, hostUndo);
  }
  postDirty(shared);
}

function joinShared(deps: DocumentSyncDeps, member: Member): Shared {
  let shared = sharedByAuthority.get(deps.authority);
  if (!shared) {
    const created: Shared = {
      document: deps.document,
      authority: deps.authority,
      logger: deps.logger,
      members: new Set(),
      expected: [],
      listeners: [],
      queue: Promise.resolve(),
      pending: 0,
    };
    created.listeners.push(
      vscode.workspace.onDidChangeTextDocument((event) => onDocumentChange(created, event)),
      // Every save (Cmd+S, autosave, the editor's save message) writes the document only after the batches accepted so far reach it.
      vscode.workspace.onWillSaveTextDocument((event) => {
        if (event.document.uri.toString() === created.document.uri.toString() && created.pending > 0) event.waitUntil(created.queue);
      }),
      vscode.workspace.onDidSaveTextDocument((saved) => {
        if (saved.uri.toString() === created.document.uri.toString()) postDirty(created);
      }),
    );
    sharedByAuthority.set(deps.authority, created);
    shared = created;
  }
  shared.members.add(member);
  return shared;
}

function leaveShared(shared: Shared, member: Member): void {
  shared.members.delete(member);
  if (shared.members.size > 0) return;
  for (const listener of shared.listeners) listener.dispose();
  shared.listeners = [];
  sharedByAuthority.delete(shared.authority);
}

function toWorkspaceEdit(document: vscode.TextDocument, changes: readonly Change[]): vscode.WorkspaceEdit {
  const edit = new vscode.WorkspaceEdit();
  for (const change of changes) {
    edit.replace(document.uri, new vscode.Range(document.positionAt(change.from), document.positionAt(change.to)), change.insert);
  }
  return edit;
}

/** When the document and the authority disagree, the document wins: the authority takes its text and every panel resyncs to that one text and version. */
function resyncIfDiverged(shared: Shared): void {
  const { document, authority, logger } = shared;
  const text = document.getText();
  const current = authority.text();
  if (text === current) return;
  void logger.log("WARN", "sourceEditor", "document and source authority diverged; resyncing every panel", { version: authority.version });
  authority.external([{ from: 0, to: current.length, insert: text }]);
  broadcast(shared, resyncMessage(authority.text(), authority.version));
}

/** Applies one accepted batch; its ranges resolve against the document now, which holds every earlier batch. Returns whether VS Code applied it. */
async function applyBatch(deps: DocumentSyncDeps, shared: Shared, changes: readonly Change[]): Promise<boolean> {
  const { document, logger } = deps;
  const own = [...changes];
  shared.expected.push(own);
  let applied = false;
  try {
    applied = await deps.applyEdit(toWorkspaceEdit(document, own));
  } catch (error) {
    void logger.log("ERROR", "sourceEditor", "applyEdit failed", { error: String(error) });
  }
  // The echo is normally swallowed during applyEdit; drop the expectation if it never came.
  const index = shared.expected.indexOf(own);
  if (index >= 0) shared.expected.splice(index, 1);
  return applied;
}

/**
 * Queues the accepted batches behind every earlier one on this authority, so they reach the document one at a time in authority order.
 * After a refused edit the remaining batches of this push are skipped; once the queue drains, a document that differs from the authority resyncs every panel.
 */
function applyAccepted(deps: DocumentSyncDeps, shared: Shared, accepted: readonly Change[][]): Promise<void> {
  const batches = accepted.filter((changes) => changes.length > 0);
  shared.pending += batches.length;
  const run = async (): Promise<void> => {
    let failed = false;
    for (const changes of batches) {
      if (!failed) failed = !(await applyBatch(deps, shared, changes));
      shared.pending -= 1;
    }
    if (shared.pending === 0) resyncIfDiverged(shared);
  };
  const done = shared.queue.then(run, run);
  shared.queue = done.catch((error: unknown) => {
    void deps.logger.log("ERROR", "sourceEditor", "applying edits failed", { error: String(error) });
  });
  return done;
}

async function pushUpdates(deps: DocumentSyncDeps, shared: Shared, member: Member, message: Message): Promise<void> {
  const { authority } = deps;
  const version = message["version"];
  const updates = message["updates"];
  if (typeof version !== "number" || !Array.isArray(updates)) return;
  const before = authority.version;
  const accepted = authority.receive(version, updates as Update[]);
  if (!accepted) {
    member.post(resyncMessage(authority.text(), authority.version));
    return;
  }
  broadcastSince(shared, before);
  await applyAccepted(deps, shared, accepted);
  postDirty(shared);
}

export function createDocumentSync(deps: DocumentSyncDeps): { receive(message: Message): Promise<void>; dispose(): void } {
  let disposed = false;
  const member: Member = { post: (message) => { if (!disposed) deps.post(message); } };
  const shared = joinShared(deps, member);
  const { document, logger } = deps;

  return {
    async receive(message) {
      if (disposed) return;
      try {
        if (message.type === "push") await pushUpdates(deps, shared, member, message);
        else if (message.type === "save") { await shared.queue; await document.save(); }
      } catch (error) {
        void logger.log("ERROR", "sourceEditor", `handling ${message.type} failed`, { error: String(error) });
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      leaveShared(shared, member);
    },
  };
}
