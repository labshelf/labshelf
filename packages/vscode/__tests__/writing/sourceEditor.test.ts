// Burst typing through the SourceDocument chain of a consult code window and of the LabShelf editor: a collab client as the webview runs it
// (documentMode.ts: one push per frame, none while one is unconfirmed), the webview's host document, the extension host's document sync over the
// real source authority, and a TextDocument whose WorkspaceEdits land on the model a little after the webview hears its push confirmed.
import * as vscode from "vscode";

import { createSourceAuthority } from "@labshelf/core";
import { createDocumentSync } from "../../src/writing/sourceEditor/documentSync";
import { createHostDocument } from "../../src/writing/sourceEditor/webview/hostDocument";

// The vscode package has no @codemirror dependency of its own; the collab client runs on core's modules, the ones documentMode.ts uses.
const { ChangeSet, EditorState } = jest.requireActual("../../../core/node_modules/@codemirror/state");
const { collab, getSyncedVersion, receiveUpdates, sendableUpdates } = jest.requireActual("../../../core/node_modules/@codemirror/collab");

interface Change { from: number; to: number; insert: string }
interface Update { clientID: string; changes: Change[] }
type Message = { type: string; [key: string]: unknown };

const workspace = vscode.workspace as unknown as { _fireTextDocumentChange: (event: unknown) => void };
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The extension host's TextDocument of the file: offsets and positions over its current text, and the change event VS Code fires. */
function textDocument(file: string, initial: string) {
  const state = { text: initial };
  const document = {
    uri: vscode.Uri.file(file), languageId: "python", fileName: file, version: 1, isDirty: false, eol: 1,
    save: jest.fn(async () => true),
    getText: () => state.text,
    offsetAt: (position: vscode.Position): number => {
      const lines = state.text.split("\n");
      const line = Math.min(position.line, lines.length - 1);
      return lines.slice(0, line).reduce((sum, l) => sum + l.length + 1, 0) + Math.min(position.character, lines[line]!.length);
    },
    positionAt: (offset: number): vscode.Position => {
      const before = state.text.slice(0, offset).split("\n");
      return new vscode.Position(before.length - 1, before[before.length - 1]!.length);
    },
  };
  /** VS Code's main thread applying an edit to the model: the ranges resolve against the text it has now, then the ext host hears the change. */
  const apply = (edit: vscode.WorkspaceEdit): void => {
    const replacements = (edit as unknown as { replacements: Array<{ range: vscode.Range; text: string }> }).replacements;
    const changes: Change[] = replacements.map(({ range, text }) => ({ from: document.offsetAt(range.start), to: document.offsetAt(range.end), insert: text }));
    const contentChanges = changes.map((c) => ({ range: new vscode.Range(document.positionAt(c.from), document.positionAt(c.to)), rangeOffset: c.from, rangeLength: c.to - c.from, text: c.insert }));
    for (const c of [...changes].sort((a, b) => b.from - a.from)) { state.text = state.text.slice(0, c.from) + c.insert + state.text.slice(c.to); }
    document.version += 1;
    document.isDirty = true;
    workspace._fireTextDocumentChange({ document, contentChanges, reason: undefined });
  };
  return { document, apply };
}

const listChanges = (set: { iterChanges(f: (from: number, to: number, a: number, b: number, t: { toString(): string }) => void): void }): Change[] => {
  const out: Change[] = [];
  set.iterChanges((from, to, _a, _b, inserted) => out.push({ from, to, insert: inserted.toString() }));
  return out;
};

/** The webview editor's document connection (documentMode.ts DocumentConnection) on a bare EditorState: push per 16 ms frame, one push in flight. */
function collabClient(document: ReturnType<typeof createHostDocument>["document"], clientID: string) {
  let state = EditorState.create({ doc: document.text, extensions: [collab({ startVersion: document.version, clientID })] });
  let inFlight = 0;
  let frame: ReturnType<typeof setTimeout> | undefined;
  const sendNow = (): void => {
    frame = undefined;
    if (inFlight > 0) return;
    const updates = sendableUpdates(state);
    if (updates.length === 0) return;
    inFlight = updates.length;
    document.push(getSyncedVersion(state), updates.map((u: { changes: unknown }) => ({ clientID, changes: listChanges(u.changes as never) })));
  };
  const schedule = (): void => { if (!frame && inFlight === 0 && sendableUpdates(state).length > 0) frame = setTimeout(sendNow, 16); };
  document.subscribe({
    updates(version: number, updates: Update[]) {
      const synced = getSyncedVersion(state);
      const start = version - updates.length;
      if (version <= synced || start > synced) return;
      const pending = sendableUpdates(state);
      let length = pending.length > 0 ? pending[0].changes.length : state.doc.length;
      const fresh = updates.slice(synced - start).map((u) => { const changes = ChangeSet.of(u.changes, length); length = changes.newLength; return { clientID: u.clientID, changes }; });
      state = receiveUpdates(state, fresh).state;
      inFlight = Math.max(0, inFlight - (pending.length - sendableUpdates(state).length));
      schedule();
    },
    resync(text: string, version: number) {
      state = EditorState.create({ doc: text, extensions: [collab({ startVersion: version, clientID })] });
      inFlight = 0;
    },
    dirty() { /* not under test */ },
  });
  return {
    text: (): string => state.doc.toString(),
    /** A key typed at `at`: one user transaction, as CodeMirror dispatches it. */
    type(at: number, ch: string): void { state = state.update({ changes: { from: at, insert: ch }, userEvent: "input.type" }).state; schedule(); },
  };
}

/**
 * One consult code window over one file: `hop` ms each way between the webview and the extension host, `land` ms for a WorkspaceEdit to reach
 * the model (VS Code resolves applyEdit only after the model changed and the ext host heard it).
 */
function consultWindow(initial: string, { hop, land }: { hop: number; land: number }) {
  const doc = textDocument("/p/code/simulate.py", initial);
  const authority = createSourceAuthority({ text: initial, lineBreak: "\n" });
  const applyEdit = (edit: vscode.WorkspaceEdit): Promise<boolean> => new Promise((resolve) => setTimeout(() => { doc.apply(edit); resolve(true); }, land));
  let toWebview: (message: Message) => void = () => undefined;
  const logger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };
  const sync = createDocumentSync({
    document: doc.document, authority, applyEdit, logger,
    post: (message: Message) => { setTimeout(() => toWebview(message), hop); },
  } as unknown as Parameters<typeof createDocumentSync>[0]);
  const host = createHostDocument(
    { text: authority.text(), lineBreak: "\n", version: authority.version, dirty: false },
    (message) => { setTimeout(() => { void sync.receive(message as Message); }, hop); },
  );
  toWebview = (message) => { if (message.type === "updates" || message.type === "resync" || message.type === "dirty") host.deliver(message as never); };
  const client = collabClient(host.document, "consult-a");
  /** Types `text` one key at a time from `at`, `gap` ms apart, as keyboard auto-repeat or a fast typist does. */
  const type = async (at: number, text: string, gap: number): Promise<void> => {
    let pos = at;
    for (const ch of text) { client.type(pos, ch); pos += 1; await sleep(gap); }
  };
  return { doc, authority, sync, client, type };
}

describe("SourceDocument sync under burst typing", () => {
  // Two keys a frame apart: the second push reaches the host while the first key's WorkspaceEdit is still on its way to the model.
  it("burst typing keeps every character", async () => {
    const window = consultWindow("hello", { hop: 1, land: 25 });
    await window.type(5, "ab", 20);
    await sleep(200);
    const seen = { webview: window.client.text(), disk: window.doc.document.getText(), authority: window.authority.text() };
    window.sync.dispose();
    expect(seen).toEqual({ webview: "helloab", disk: "helloab", authority: "helloab" });
  });
});
