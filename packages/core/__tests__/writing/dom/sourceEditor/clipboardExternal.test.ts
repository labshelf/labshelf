/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// A paste from another application into the source editor: Word HTML as LaTeX, an image as a figure, a DOI or arXiv id as a citation.
import { readFileSync } from "node:fs";
import { deserialize, serialize } from "node:v8";
import { join } from "node:path";
import { EditorView } from "@codemirror/view";
import type { ILogger, PaperRecord } from "@labshelf/core";
import type { CitationScopeRecord } from "../../../../src/writing/citations/citationScopes";
import { mountSourceEditor, type SourceEditorDeps, type SourceFileAccess } from "../../../../src/writing/dom/sourceEditor/editor";

const logger: ILogger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };
const fixture = (name: string): string => readFileSync(join(__dirname, "../../../clipboard/office/fixtures", name), "utf8");

const emptyRects = (): DOMRectList => Object.assign([], { item: () => null }) as unknown as DOMRectList;
// PLATFORM: jsdom has no structuredClone, which browsers and the office converter rely on.
beforeAll(() => { globalThis.structuredClone ??= <T>(value: T): T => deserialize(serialize(value)) as T; });
beforeAll(() => { Range.prototype.getClientRects = emptyRects; Range.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) }); });
afterAll(() => { delete (Range.prototype as Partial<Range>).getClientRects; delete (Range.prototype as Partial<Range>).getBoundingClientRect; });

const paper = (fields: Partial<PaperRecord> & { id: string; citeKey: string }): PaperRecord => ({ title: `Title ${fields.citeKey}`, authors: ["Ann"], ...fields }) as unknown as PaperRecord;

async function mount(text: string, options: { path?: string; library?: readonly PaperRecord[]; extra?: Partial<SourceEditorDeps> } = {}) {
  const files: SourceFileAccess = { list: async () => [], read: async () => text, write: async () => undefined };
  const saved: CitationScopeRecord[] = [];
  const refreshed = jest.fn(async () => undefined);
  const host = document.createElement("div");
  const editor = await mountSourceEditor(host, {
    projectId: "p", path: options.path ?? "main.tex", files, papers: async () => options.library ?? [], helper: undefined, logger, onDirty: () => undefined,
    libraryCitation: { saveScope: async (record: CitationScopeRecord) => { saved.push(record); }, refreshBibliography: refreshed }, ...options.extra,
  });
  const view = EditorView.findFromDOM(host)!;
  return { editor, view, saved, refreshed };
}

function paste(view: EditorView, flavours: Record<string, string>, files: File[] = []): Event {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: (type: string) => flavours[type] ?? "", setData: () => undefined, types: Object.keys(flavours), files } });
  view.contentDOM.dispatchEvent(event);
  return event;
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("pasting Word HTML into a LaTeX source", () => {
  it("nests the headings under the section, writes lists, tables and math, and cites a library paper by DOI", async () => {
    const library = [paper({ id: "p1", citeKey: "silva2020", doi: "10.1000/XYZ123" })];
    const { editor, view, saved, refreshed } = await mount("\\documentclass{article}\n\\section{Intro}\n", { library });
    view.contentDOM.dispatchEvent(new Event("focus"));
    await settle();
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    const event = paste(view, { "text/html": fixture("word-windows.html"), "text/plain": "plain" });
    expect(event.defaultPrevented).toBe(true);
    await settle();
    expect(logger.error).not.toHaveBeenCalled();
    const text = view.state.doc.toString();
    expect(text).toContain("\\subsection{");
    expect(text).not.toMatch(/\\section\{(?!Intro)/);
    expect(text).toMatch(/\\begin\{(itemize|enumerate)\}/);
    expect(text).toContain("\\begin{tabular}");
    expect(text).toContain("\\cite{silva2020}");
    expect(saved).toEqual([expect.objectContaining({ key: "silva2020", scope: { kind: "paper" } })]);
    expect(refreshed).toHaveBeenCalledTimes(1);
    await editor.dispose();
  });

  it("leaves HTML from elsewhere to CodeMirror", async () => {
    const { editor, view } = await mount("");
    paste(view, { "text/html": "<p>hi</p>", "text/plain": "hi" });
    await settle();
    expect(view.state.doc.toString()).toBe("hi");
    await editor.dispose();
  });
});

describe("pasting an image into a source", () => {
  it("saves it through saveAsset and writes a figure with the caret in its caption", async () => {
    const saveAsset = jest.fn(async (name: string) => `ch/figures/${name}`);
    const { editor, view } = await mount("", { path: "ch/one.tex", extra: { saveAsset } });
    const file = new File([new Uint8Array([1, 2, 3])], "image.png", { type: "image/png" });
    expect(paste(view, {}, [file]).defaultPrevented).toBe(true);
    await settle();
    await settle();
    expect(logger.error).not.toHaveBeenCalled();
    const name = saveAsset.mock.calls[0]![0];
    expect(name).toMatch(/^pasted-\d{8}-\d{6}\.png$/);
    const stem = name.replace(/\.png$/, "");
    expect(view.state.doc.toString()).toBe(`\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=\\linewidth]{figures/${name}}\n  \\caption{}\n  \\label{fig:${stem}}\n\\end{figure}`);
    expect(view.state.doc.sliceString(view.state.selection.main.head, view.state.selection.main.head + 1)).toBe("}");
    await editor.dispose();
  });
});

describe("pasting a DOI or arXiv id", () => {
  const wei = paper({ id: "w", citeKey: "wei2022", arxiv: "2201.11903" } as Partial<PaperRecord> & { id: string; citeKey: string });

  it.each(["10.48550/arXiv.2201.11903", "https://arxiv.org/abs/2201.11903"])("cites the library paper of %s", async (text) => {
    const importByIdentifier = jest.fn();
    const { editor, view, refreshed } = await mount("See ", { library: [wei], extra: { importByIdentifier } });
    view.dispatch({ selection: { anchor: 4 } });
    expect(paste(view, { "text/plain": text }).defaultPrevented).toBe(true);
    await settle();
    expect(view.state.doc.toString()).toBe("See \\cite{wei2022}");
    expect(importByIdentifier).not.toHaveBeenCalled();
    expect(refreshed).toHaveBeenCalledTimes(1);
    await editor.dispose();
  });

  it("imports an unknown DOI, then cites it", async () => {
    const added = paper({ id: "n", citeKey: "new2024", doi: "10.1000/new" });
    const importByIdentifier = jest.fn(async () => added);
    const { editor, view, refreshed } = await mount("", { extra: { importByIdentifier } });
    paste(view, { "text/plain": "10.1000/new" });
    await settle();
    await settle();
    expect(importByIdentifier).toHaveBeenCalledWith("10.1000/new");
    expect(view.state.doc.toString()).toBe("\\cite{new2024}");
    expect(refreshed).toHaveBeenCalledTimes(1);
    await editor.dispose();
  });

  it("writes the text as pasted when the import fails", async () => {
    const { editor, view } = await mount("", { extra: { importByIdentifier: async () => { throw new Error("offline"); } } });
    paste(view, { "text/plain": "10.1000/new" });
    await settle();
    await settle();
    expect(view.state.doc.toString()).toBe("10.1000/new");
    await editor.dispose();
  });
});
