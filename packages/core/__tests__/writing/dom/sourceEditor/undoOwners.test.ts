/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Undo of a LaTeX talk between the editor page and a host document that has its own undo stack, as VS Code's TextDocument does, with the
// real editor and source authority. The host double follows the rules of the VS Code document sync: a push is rebased by the authority,
// broadcast and applied to the document as one undo step; the document's own undo or redo is an outside edit, broadcast with `hostUndo`.
// One press undone by both the page and the host corrupts the file (the shape QA reported), which is why the keys stay in the page; undone
// by the page alone, a slide move and a slide delete come back byte for byte; and after the host's own undo the page's history is dropped,
// so a later press in the page re-applies nothing.
import { deleteSourceDeckNode, listTemplateSizes, moveSourceDeckNode, readSourceDeckBlocks, scaffoldDeckFromTemplate, type SourceDeckChange } from "../../../../src/decks/index";
import type { ILogger } from "../../../../src/ports";
import { createSourceAuthority, type SourceUpdate } from "../../../../src/writing/authority";
import type { SourceDocument } from "../../../../src/writing/dom/sourceEditor/documentMode";
import { mountSourceEditor, type SourceEditor } from "../../../../src/writing/dom/sourceEditor/editor";

interface Change { from: number; to: number; insert: string }

const ascending = (changes: readonly Change[]): Change[] => [...changes].sort((a, b) => a.from - b.from);
const applyChanges = (text: string, changes: readonly Change[]): string =>
  ascending(changes).reverse().reduce((out, change) => out.slice(0, change.from) + change.insert + out.slice(change.to), text);

/** The changes that take the text after `changes` back to `text`, in offsets of the changed text. */
function invert(text: string, changes: readonly Change[]): Change[] {
  let shift = 0;
  return ascending(changes).map((change) => {
    const from = change.from + shift;
    shift += change.insert.length - (change.to - change.from);
    return { from, to: from + change.insert.length, insert: text.slice(change.from, change.to) };
  });
}

type Listener = Parameters<SourceDocument["subscribe"]>[0];

/** The host of one document: its text with an undo stack of the edits applied to it, the authority, and the page's connection. */
function fakeHost(initial: string) {
  let text = initial;
  const done: Change[][] = [];
  const undone: Change[][] = [];
  const authority = createSourceAuthority({ text: initial, lineBreak: "\n" });
  let listener: Listener | undefined;
  const change = (changes: readonly Change[]): Change[] => {
    const inverse = invert(text, changes);
    text = applyChanges(text, changes);
    return inverse;
  };
  /** The host's own undo or redo: an outside edit to the authority, sent to the page marked as the host's. */
  const outside = (changes: readonly Change[]): Change[] => {
    const before = authority.version;
    const inverse = change(changes);
    authority.external(changes);
    listener?.updates(authority.version, authority.since(before), true);
    return inverse;
  };
  const document: SourceDocument = {
    text: initial, lineBreak: "\n", version: authority.version, dirty: false,
    push(version: number, updates: SourceUpdate[]) {
      const before = authority.version;
      const accepted = authority.receive(version, updates);
      if (!accepted) { listener?.resync(authority.text(), authority.version); return; }
      listener?.updates(authority.version, authority.since(before));
      for (const changes of accepted) { if (changes.length > 0) done.push(change(changes)); }
      undone.length = 0;
    },
    subscribe(next) { listener = next; return () => { listener = undefined; }; },
    save: () => undefined,
  };
  return {
    document,
    text: () => text,
    undo: (): void => { const step = done.pop(); if (step) undone.push(outside(step)); },
    redo: (): void => { const step = undone.pop(); if (step) done.push(outside(step)); },
    resync: (next: string): void => { authority.external([{ from: 0, to: text.length, insert: next }]); text = next; done.length = 0; undone.length = 0; listener?.resync(next, authority.version); },
  };
}

const logger: ILogger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };
const mounted: Array<() => Promise<void>> = [];

function talkSource(): string {
  const size = listTemplateSizes("talk", "latex")[0]!.size;
  return scaffoldDeckFromTemplate({ kind: "talk", format: "latex", template: "generic", title: "A talk", size, style: null }, "talk")[0]!.text;
}

const slidesOf = (text: string) => readSourceDeckBlocks("latex", "talk", text);
/** Slide 2 moved one place right, as Alt+Right does in Grid. */
const moveSecondSlide = (text: string): SourceDeckChange => moveSourceDeckNode(text, slidesOf(text), 1, 1)!;
/** Slide 2 deleted, as the Grid's Delete does. */
const deleteSecondSlide = (text: string): SourceDeckChange => deleteSourceDeckNode(text, slidesOf(text)[1]!);

/** One editor page on a new Generic LaTeX talk and its host. */
async function open(): Promise<{ original: string; doc: ReturnType<typeof fakeHost>; editor: SourceEditor; page(): string; settle(): Promise<void> }> {
  const original = talkSource();
  const doc = fakeHost(original);
  const element = document.createElement("div");
  document.body.append(element);
  const editor = await mountSourceEditor(element, {
    projectId: "p", path: "talk.tex", files: { list: async () => ["talk.tex"], read: async () => original, write: async () => undefined },
    papers: async () => [], helper: undefined, logger, onDirty: () => undefined, document: doc.document,
  });
  mounted.push(async () => { await editor.dispose(); element.remove(); });
  return {
    original, doc, editor,
    page: () => editor.deck!.text(),
    /** Sends what the page has not sent and waits until the host confirmed it. */
    async settle() { await editor.flush(); },
  };
}

afterEach(async () => { for (const stop of mounted.splice(0)) await stop(); });

describe("one press undone by both the page and the host (what a key that reaches VS Code does)", () => {
  it("restores a deleted slide twice", async () => {
    const { original, doc, editor, page, settle } = await open();
    const frame = original.slice(...slidesOf(original)[1]!.range);
    editor.deck!.apply(deleteSecondSlide(page()));
    await settle();
    expect(doc.text()).not.toContain(frame);

    editor.deck!.undo!();
    doc.undo();
    await settle();

    expect(doc.text()).toBe(page());
    expect(doc.text().split(frame).length - 1).toBe(2);
  });

  it("fuses lines after a slide move", async () => {
    const { original, doc, editor, page, settle } = await open();
    editor.deck!.apply(moveSecondSlide(page()));
    await settle();

    editor.deck!.undo!();
    doc.undo();
    await settle();

    const text = doc.text();
    expect(text).toBe(page());
    expect(text).not.toBe(original);
    // The line QA found in the saved file: the end of one frame's columns run into the next frame's title.
    const known = new Set(original.split("\n"));
    expect(text.split("\n").filter((line) => !known.has(line))).toEqual(["  \\end{columnsMotivation}"]);
  });
});

describe("undo and redo owned by the page", () => {
  it.each([["a slide move", moveSecondSlide], ["a slide delete", deleteSecondSlide]])("restores %s byte for byte", async (_name, edit) => {
    const { original, doc, editor, page, settle } = await open();
    editor.deck!.apply(edit(page()));
    await settle();
    const edited = doc.text();
    expect(edited).not.toBe(original);
    expect(edited).toBe(page());

    editor.deck!.undo!();
    await settle();
    expect(page()).toBe(original);
    expect(doc.text()).toBe(original);

    editor.deck!.redo!();
    await settle();
    expect(page()).toBe(edited);
    expect(doc.text()).toBe(edited);

    editor.deck!.undo!();
    await settle();
    expect(doc.text()).toBe(original);
  });
});

describe("the host's own undo and redo (VS Code's Edit > Undo and Redo)", () => {
  it.each([["a slide move", moveSecondSlide], ["a slide delete", deleteSecondSlide]])("undoes %s once, and a later undo in the page re-applies nothing", async (_name, edit) => {
    const { original, doc, editor, page, settle } = await open();
    editor.deck!.apply(edit(page()));
    await settle();

    doc.undo();
    await settle();
    expect(page()).toBe(original);

    editor.deck!.undo!();
    await settle();
    expect(page()).toBe(original);
    expect(doc.text()).toBe(original);
    editor.deck!.redo!();
    await settle();
    expect(doc.text()).toBe(original);
  });

  it("keeps the page's history out of the way through undo, redo and a new edit", async () => {
    const { original, doc, editor, page, settle } = await open();
    editor.deck!.apply(deleteSecondSlide(page()));
    await settle();
    const edited = doc.text();

    doc.undo();
    doc.redo();
    await settle();
    expect(page()).toBe(edited);
    editor.deck!.undo!();
    await settle();
    expect(doc.text()).toBe(edited);

    // An edit made after the host's undo is the page's to undo again.
    editor.deck!.apply(moveSecondSlide(page()));
    await settle();
    expect(doc.text()).not.toBe(edited);
    editor.deck!.undo!();
    await settle();
    expect(page()).toBe(edited);
    expect(doc.text()).toBe(edited);
    expect(original).not.toBe(edited);
  });
});

describe("a resync", () => {
  it("leaves no step of the old text to undo", async () => {
    const { doc, editor, page, settle } = await open();
    editor.deck!.apply(deleteSecondSlide(page()));
    await settle();
    const replaced = "\\documentclass{beamer}\n\\begin{document}\n\\end{document}\n";
    doc.resync(replaced);
    expect(page()).toBe(replaced);

    editor.deck!.undo!();
    await settle();
    expect(page()).toBe(replaced);
    expect(doc.text()).toBe(replaced);
  });
});
