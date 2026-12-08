/** @jest-environment jsdom */
// A paste from another application into a note: Google Docs HTML as Markdown, a lone DOI or arXiv id as a citation.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deserialize, serialize } from "node:v8";
import { Slice } from "prosemirror-model";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { clipboardPlugin, type NoteLibraryPort } from "../../../src/qmd/dom/clipboardPlugin.js";
import { bodyToDoc, docToBody } from "../../../src/qmd/editor/index.js";

// PLATFORM: jsdom has no structuredClone, which browsers and the office converter rely on.
beforeAll(() => { globalThis.structuredClone ??= <T>(value: T): T => deserialize(serialize(value)) as T; });

const fixture = (name: string): string => readFileSync(join(__dirname, "../../clipboard/office/fixtures", name), "utf8");
const data = (types: Record<string, string>) => ({ getData: (type: string) => types[type] ?? "", setData: () => undefined, files: [] });

const mount = (body: string, library?: NoteLibraryPort) => {
  const doc = bodyToDoc(body);
  const plugin = clipboardPlugin({ editable: true, loadMathml: () => new Promise(() => {}), ...(library ? { library } : {}) });
  const state = EditorState.create({ doc, plugins: [plugin], selection: TextSelection.atEnd(doc) });
  return new EditorView(document.createElement("div"), { state });
};
const paste = (view: EditorView, types: Record<string, string>) => {
  const event = { clipboardData: data(types), preventDefault: jest.fn() } as unknown as ClipboardEvent;
  return view.someProp("handlePaste", (handle) => handle(view, event, Slice.empty)) ?? false;
};
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("pasting Google Docs HTML into a note", () => {
  it("inserts Markdown headings, lists and a table, nested under the heading before the caret", () => {
    const view = mount("## Part\n\ntext\n");
    expect(paste(view, { "text/html": fixture("google-docs.html"), "text/plain": "plain" })).toBe(true);
    const body = docToBody(view.state.doc);
    expect(body).toMatch(/^### /m);
    expect(body).not.toMatch(/^# /m);
    expect(body).toMatch(/^(?:- |1\. )/m);
    expect(body).toMatch(/^\|.*\|$/m);
  });

  it("leaves other HTML to the editor", () => {
    expect(paste(mount("x\n"), { "text/html": "<p>hi</p>", "text/plain": "hi" })).toBe(false);
  });
});

describe("pasting a DOI or arXiv id into a note", () => {
  it("cites the library paper it names", async () => {
    const library: NoteLibraryPort = { findByIdentifier: jest.fn(async () => ({ citeKey: "wei2022" })), importByIdentifier: jest.fn() };
    const view = mount("See\n");
    const withLibrary = mount("See \n", library);
    expect(paste(view, { "text/plain": "2201.11903" })).toBe(false);
    expect(paste(withLibrary, { "text/plain": "https://arxiv.org/abs/2201.11903" })).toBe(true);
    await settle();
    expect(docToBody(withLibrary.state.doc)).toBe("See [@wei2022]\n");
    expect(library.importByIdentifier).not.toHaveBeenCalled();
  });

  it("imports an unknown DOI, then cites it; on failure keeps the text", async () => {
    const importing: NoteLibraryPort = { findByIdentifier: async () => undefined, importByIdentifier: jest.fn(async () => ({ citeKey: "new2024" })) };
    const view = mount("A \n", importing);
    paste(view, { "text/plain": "10.1000/new" });
    await settle();
    await settle();
    expect(importing.importByIdentifier).toHaveBeenCalledWith("10.1000/new");
    expect(docToBody(view.state.doc)).toBe("A [@new2024]\n");
    const failing = mount("B \n", { findByIdentifier: async () => undefined, importByIdentifier: async () => { throw new Error("offline"); } });
    paste(failing, { "text/plain": "10.1000/new" });
    await settle();
    await settle();
    expect(docToBody(failing.state.doc)).toBe("B 10.1000/new\n");
  });
});
