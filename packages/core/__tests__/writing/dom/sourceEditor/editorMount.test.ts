/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// The source editor saves a file with the line endings it was read with, flushes on demand and reveals a line.
import { EditorView } from "@codemirror/view";
import { buildInsert, listNoteInsertables, type ILogger, type NoteInsertSource } from "@labshelf/core";
import type { HelperChange } from "../../../../src/helper/index";
import { mountSourceEditor, type SourceFileAccess } from "../../../../src/writing/dom/sourceEditor/editor";
import { reloadOpenEditor, showInOpenEditor } from "../../../../src/writing/dom/sourceEditor/openEditors";

const logger: ILogger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };

async function mount(text: string, write: SourceFileAccess["write"] = async () => undefined) {
  const written: string[] = [];
  const files: SourceFileAccess = {
    list: async () => ["main.tex"], read: async () => text,
    write: async (path, content) => { written.push(content); await write(path, content); },
  };
  const host = document.createElement("div");
  const dirty: boolean[] = [];
  const editor = await mountSourceEditor(host, { projectId: "p", path: "main.tex", files, papers: async () => [], helper: undefined, logger, onDirty: (d) => dirty.push(d) });
  const view = EditorView.findFromDOM(host)!;
  return { editor, view, written, dirty };
}

/** An editor over a file whose text on disk the test changes, as another page writing the file would. */
async function mountOverDisk(initial: string) {
  const disk = { text: initial };
  const written: string[] = [];
  const files: SourceFileAccess = {
    list: async () => ["main.tex"], read: async () => disk.text,
    write: async (_path, content) => { written.push(content); disk.text = content; },
  };
  const host = document.createElement("div");
  const editor = await mountSourceEditor(host, { projectId: "p", path: "main.tex", files, papers: async () => [], helper: undefined, logger, onDirty: () => undefined });
  return { editor, view: EditorView.findFromDOM(host)!, disk, written };
}

describe("reloading an open editor after another page wrote its file", () => {
  it("shows the file's new text when the editor has no unsaved edits, without writing it", async () => {
    const { editor, view, disk, written } = await mountOverDisk("Hello world");
    disk.text = "Hello [@smith2020] world";
    expect(await reloadOpenEditor("p", "main.tex")).toBe(true);
    expect(view.state.doc.toString()).toBe("Hello [@smith2020] world");
    expect(await editor.flush()).toBe(true);
    expect(written).toEqual([]);
    await editor.dispose();
  });

  it("merges the file's change into unsaved edits elsewhere in the text, and the next save keeps both", async () => {
    const { editor, view, disk, written } = await mountOverDisk("one\r\ntwo\r\nthree");
    view.dispatch({ changes: { from: view.state.doc.length, insert: "!" } });
    disk.text = "one [@a]\r\ntwo\r\nthree";
    expect(await reloadOpenEditor("p", "main.tex")).toBe(true);
    expect(view.state.doc.toString()).toBe("one [@a]\ntwo\nthree!");
    expect(await editor.flush()).toBe(true);
    expect(written).toEqual(["one [@a]\r\ntwo\r\nthree!"]);
    await editor.dispose();
  });

  it("keeps unsaved edits that overlap the file's change and reports it", async () => {
    const { editor, view, disk } = await mountOverDisk("Hello world");
    view.dispatch({ changes: { from: 3, to: 8, insert: "p" } });
    disk.text = "Hello [@a] world";
    expect(await reloadOpenEditor("p", "main.tex")).toBe(false);
    expect(view.state.doc.toString()).toBe("Helprld");
    await editor.dispose();
  });

  it("answers true when no editor of the file is open", async () => {
    expect(await reloadOpenEditor("p", "other.tex")).toBe(true);
  });
});

describe("source editor", () => {
  it("keeps CRLF line endings when the file is saved after an edit", async () => {
    const { editor, view, written } = await mount("one\r\ntwo\r\nthree\r\n");
    expect(view.state.doc.lines).toBe(4);
    view.dispatch({ changes: { from: 3, insert: "!" } });
    expect(await editor.flush()).toBe(true);
    expect(written).toEqual(["one!\r\ntwo\r\nthree\r\n"]);
    await editor.dispose();
  });

  it("keeps LF files as they are", async () => {
    const { editor, view, written } = await mount("one\ntwo\n");
    view.dispatch({ changes: { from: 0, insert: "x" } });
    await editor.flush();
    expect(written).toEqual(["xone\ntwo\n"]);
    await editor.dispose();
  });

  it("reports a failed write: the file stays dirty", async () => {
    const { editor, view, dirty } = await mount("a", async () => { throw new Error("disk full"); });
    view.dispatch({ changes: { from: 0, insert: "b" } });
    expect(await editor.flush()).toBe(false);
    expect(dirty).toEqual([true]);
    await editor.dispose();
  });

  it("selects the line an outline click asks for", async () => {
    const { editor, view } = await mount("a\nbb\nccc\n");
    showInOpenEditor("p", "main.tex", 1);
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("bb");
    await editor.dispose();
  });

  it("sends the helper the LF text of a CRLF file first, then edits at LF offsets", async () => {
    const edits: HelperChange[] = [];
    const helper = {
      status: () => ({ state: "ready" as const, helperVersion: "1", tex: { source: "none" as const, complete: false }, host: "helper" as const }),
      edit: jest.fn(async (_id: string, _path: string, _version: number, edit: HelperChange) => { edits.push(edit); }),
      save: jest.fn(async () => undefined),
    };
    const files: SourceFileAccess = { list: async () => ["main.tex"], read: async () => "one\r\ntwo\r\n", write: async () => undefined };
    const host = document.createElement("div");
    const editor = await mountSourceEditor(host, { projectId: "p", path: "main.tex", files, papers: async () => [], helper, logger, onDirty: () => undefined });
    const view = EditorView.findFromDOM(host)!;
    expect(edits).toEqual([{ text: "one\ntwo\n" }]);
    view.dispatch({ changes: { from: 4, insert: "!" } });
    expect(edits[1]).toEqual({ changes: [{ from: 4, to: 4, insert: "!" }] });
    await editor.dispose();
  });
});

describe("equations inserted from a note", () => {
  const note = (formula: string): string => `$$ ${formula} $$ {#eq-energy}\n`;

  async function mountWithNote() {
    const notes = { text: note("E = mc^2") };
    const source: NoteInsertSource = {
      listProjectNotes: async () => [{ path: "notes/energy.qmd", title: "Energy" }], readProjectNote: async () => notes.text,
      listCitedPaperIds: async () => [], readPaperNote: async () => undefined,
    };
    const [item] = await listNoteInsertables(source);
    const text = await buildInsert(item!, "latex");
    const files: SourceFileAccess = { list: async () => ["main.tex"], read: async () => text, write: async () => undefined };
    const host = document.createElement("div");
    const editor = await mountSourceEditor(host, { projectId: "p", path: "main.tex", files, papers: async () => [], helper: undefined, logger, onDirty: () => undefined, noteLinks: source });
    return { editor, view: EditorView.findFromDOM(host)!, notes };
  }

  const staleMark = async (view: EditorView): Promise<Element | null> => {
    for (let tries = 0; tries < 50 && !view.dom.querySelector(".ls-origin-stale"); tries++) await new Promise((resolve) => setTimeout(resolve, 2));
    return view.dom.querySelector(".ls-origin-stale");
  };

  it("marks the copy stale when the host says a note changed", async () => {
    const { editor, view, notes } = await mountWithNote();
    expect(await staleMark(view)).toBeNull();
    notes.text = note("E = mc^3");
    editor.refreshNoteLinks();
    expect(await staleMark(view)).not.toBeNull();
    await editor.dispose();
  });

  it("marks the copy stale when the page comes back after the note changed elsewhere", async () => {
    const { editor, view, notes } = await mountWithNote();
    notes.text = note("E = mc^3");
    window.dispatchEvent(new Event("focus"));
    expect(await staleMark(view)).not.toBeNull();
    await editor.dispose();
  });
});
