/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// A paste of LabShelf's payload into the source editor writes the form the file needs.
import { EditorView } from "@codemirror/view";
import type { ILogger, PaperRecord } from "@labshelf/core";
import { CLIP_MIME, serializeClip, type ClipItem } from "../../../../src/clipboard/index";
import type { CitationScopeRecord } from "../../../../src/writing/citations/citationScopes";
import { mountSourceEditor, type SourceFileAccess } from "../../../../src/writing/dom/sourceEditor/editor";

const logger: ILogger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };

// jsdom measures no text; CodeMirror's measure after an async paste asks for the rects of a range.
const emptyRects = (): DOMRectList => Object.assign([], { item: () => null }) as unknown as DOMRectList;
beforeAll(() => { Range.prototype.getClientRects = emptyRects; Range.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) }); });
afterAll(() => { delete (Range.prototype as Partial<Range>).getClientRects; delete (Range.prototype as Partial<Range>).getBoundingClientRect; });

const paper = (id: string, citeKey: string): PaperRecord => ({ id, citeKey, title: `Title ${citeKey}`, authors: ["Ann"] }) as unknown as PaperRecord;
const clipPaper = (citeKey: string, id?: string) => ({ citeKey, title: `Title ${citeKey}`, authors: ["Ann"], ...(id ? { id } : {}) });

async function mount(text: string, options: { path?: string; library?: readonly PaperRecord[]; citation?: boolean } = {}) {
  const files: SourceFileAccess = { list: async () => [], read: async () => text, write: async () => undefined };
  const saved: CitationScopeRecord[] = [];
  const refreshed = jest.fn(async () => undefined);
  const host = document.createElement("div");
  const editor = await mountSourceEditor(host, {
    projectId: "p", path: options.path ?? "main.tex", files, papers: async () => options.library ?? [], helper: undefined, logger, onDirty: () => undefined,
    ...(options.citation === false ? {} : { libraryCitation: { saveScope: async (record: CitationScopeRecord) => { saved.push(record); }, refreshBibliography: refreshed } }),
  });
  const view = EditorView.findFromDOM(host)!;
  return { editor, view, saved, refreshed };
}

/** Dispatches a paste carrying the flavours on the editor's content, as the browser does. */
function paste(view: EditorView, flavours: Record<string, string>): Event {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: (type: string) => flavours[type] ?? "", setData: () => undefined, types: Object.keys(flavours) } });
  view.contentDOM.dispatchEvent(event);
  return event;
}

const clip = (...items: ClipItem[]): Record<string, string> => ({ [CLIP_MIME]: serializeClip({ v: 1, items }), "text/plain": "plain" });
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("pasting LabShelf's payload into a LaTeX source", () => {
  it("writes a quote as Cite from Library writes a passage, saves its scope and refreshes the bibliography", async () => {
    const { editor, view, saved, refreshed } = await mount("As said ", { library: [paper("p1", "smith2020")] });
    view.dispatch({ selection: { anchor: 8 } });
    const event = paste(view, clip({ kind: "quote", paper: clipPaper("smith2020", "p1"), text: "the passage", page: 5 }));
    expect(event.defaultPrevented).toBe(true);
    await settle();
    expect(view.state.doc.toString()).toBe("As said ``the passage''~\\cite[p.~5]{smith2020}");
    expect(view.state.selection.main.head).toBe(view.state.doc.length);
    expect(saved).toEqual([expect.objectContaining({ key: "smith2020", file: "main.tex", scope: { kind: "passage", page: 5, text: "the passage" } })]);
    expect(refreshed).toHaveBeenCalledTimes(1);
    await editor.dispose();
  });

  it("uses the project's cite command and finds the paper by cite key", async () => {
    const { editor, view, saved } = await mount("\\citep{x} ", { library: [paper("other-id", "smith2020")] });
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    paste(view, clip({ kind: "quote", paper: clipPaper("smith2020", "p1"), text: "q", page: 2 }));
    await settle();
    expect(view.state.doc.toString()).toBe("\\citep{x} ``q''~\\citep[p.~2]{smith2020}");
    expect(saved).toHaveLength(1);
    await editor.dispose();
  });

  it("writes a quote of a paper the library lacks as text only", async () => {
    const { editor, view, saved, refreshed } = await mount("", { library: [] });
    paste(view, clip({ kind: "quote", paper: clipPaper("gone2019"), text: "q", page: 3 }));
    await settle();
    expect(view.state.doc.toString()).toBe("``q''~\\cite[p.~3]{gone2019}");
    expect(saved).toEqual([]);
    expect(refreshed).not.toHaveBeenCalled();
    await editor.dispose();
  });

  it("writes a quote as text only without citation ports", async () => {
    const { editor, view } = await mount("", { library: [paper("p1", "a")], citation: false });
    paste(view, clip({ kind: "quote", paper: clipPaper("a", "p1"), text: "q", page: 1 }));
    await settle();
    expect(view.state.doc.toString()).toBe("``q''~\\cite[p.~1]{a}");
    await editor.dispose();
  });

  it("writes pasted papers as one citation, saves a paper scope each and refreshes the bibliography", async () => {
    const { editor, view, saved, refreshed } = await mount("", { library: [paper("p1", "a"), paper("p2", "b")] });
    paste(view, clip({ kind: "paper", paper: clipPaper("a", "p1") }, { kind: "paper", paper: clipPaper("b", "p2") }));
    await settle();
    expect(view.state.doc.toString()).toBe("\\cite{a,b}");
    expect(saved.map((record) => [record.key, record.scope])).toEqual([["a", { kind: "paper" }], ["b", { kind: "paper" }]]);
    expect(refreshed).toHaveBeenCalledTimes(1);
    await editor.dispose();
  });

  it("writes an equation with its label in eq: form, renamed when the document has it, and where it came from", async () => {
    const { editor, view } = await mount("\\label{eq:energy}\n");
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    paste(view, clip({ kind: "equation", tex: "E = mc^2", label: "eq-energy", paper: clipPaper("einstein1905"), page: 3 }));
    expect(view.state.doc.toString()).toBe("\\label{eq:energy}\n\\begin{equation}\nE = mc^2\n\\label{eq:energy-2}\n\\end{equation}\n% From einstein1905, p. 3");
    await editor.dispose();
  });

  it("renames a clashing label of pasted LaTeX source and its \\eqref", async () => {
    const { editor, view } = await mount("\\label{eq:energy}\n");
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    paste(view, clip({ kind: "source", format: "latex", text: "\\label{eq:energy} see \\eqref{eq:energy}" }));
    expect(view.state.doc.toString()).toBe("\\label{eq:energy}\n\\label{eq:energy-2} see \\eqref{eq:energy-2}");
    await editor.dispose();
  });

  it("renames a clashing label of plain text that carries no payload", async () => {
    const { editor, view } = await mount("\\label{a}\n");
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    const event = paste(view, { "text/plain": "\\label{a} \\ref{a}" });
    expect(event.defaultPrevented).toBe(true);
    expect(view.state.doc.toString()).toBe("\\label{a}\n\\label{a-2} \\ref{a-2}");
    await editor.dispose();
  });

  it("writes a note fragment as LaTeX with the project's cite command", async () => {
    const { editor, view } = await mount("");
    paste(view, clip({ kind: "markdown", markdown: "## Results\n\n**Big** gain [@a; @b]." }));
    expect(view.state.doc.toString()).toBe("\\subsection{Results}\n\n\\textbf{Big} gain \\cite{a,b}.");
    await editor.dispose();
  });

  it("reads the payload carried on the HTML flavour", async () => {
    const { editor, view } = await mount("");
    const payload = encodeURIComponent(serializeClip({ v: 1, items: [{ kind: "markdown", markdown: "*x*" }] }));
    paste(view, { "text/html": `<div data-labshelf-clip="${payload}">x</div>`, "text/plain": "x" });
    expect(view.state.doc.toString()).toBe("\\emph{x}");
    await editor.dispose();
  });

  it("leaves plain text without labels to CodeMirror's paste", async () => {
    const { editor, view } = await mount("");
    paste(view, { "text/plain": "hello \\label{b}" });
    expect(view.state.doc.toString()).toBe("hello \\label{b}");
    expect(view.state.selection.main.head).toBe(view.state.doc.length);
    await editor.dispose();
  });

  it("goes after text typed while a quote waits for the library", async () => {
    const { editor, view } = await mount("", { library: [paper("p1", "a")] });
    paste(view, clip({ kind: "quote", paper: clipPaper("a", "p1"), text: "q", page: 1 }));
    view.dispatch({ changes: { from: 0, insert: "typed " } });
    await settle();
    expect(view.state.doc.toString()).toBe("typed ``q''~\\cite[p.~1]{a}");
    await editor.dispose();
  });
});

describe("pasting LabShelf's payload into a Typst source", () => {
  it("writes an equation as block math with a Typst label", async () => {
    const { editor, view } = await mount("", { path: "main.typ" });
    paste(view, clip({ kind: "equation", tex: "x", label: "eq:a" }));
    expect(view.state.doc.toString()).toBe("$ x $ <eq-a>");
    await editor.dispose();
  });

  it("writes pasted papers as @ citations", async () => {
    const { editor, view } = await mount("", { path: "main.typ", library: [paper("p1", "a"), paper("p2", "b")] });
    paste(view, clip({ kind: "paper", paper: clipPaper("a", "p1") }, { kind: "paper", paper: clipPaper("b", "p2") }));
    await settle();
    expect(view.state.doc.toString()).toBe("@a @b");
    await editor.dispose();
  });
});
