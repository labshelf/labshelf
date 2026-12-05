/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Insert symbol table writes the glossary's marked block at a safe place; a glossary edit marks it out of date and Update rewrites it;
// a block edited by hand offers Show differences and is never overwritten.
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { GlossaryTerm } from "../../../../src/glossary/entry";
import { buildSymbolTable, scanSymbolTables, symbolTableState } from "../../../../src/writing/glossaryLinks/index";
import { createSymbolTableLinks, type SymbolTableSource } from "../../../../src/writing/dom/sourceEditor/symbolTableLinks";

const logger = { log: async () => {}, error: async () => {} } as never;

const MANUSCRIPT = ["\\documentclass{article}", "\\begin{document}", "We train with $\\eta$ on $\\mathbf{x}$.", "\\end{document}"].join("\n");

const term = (id: string, symbol: string, definition: string): GlossaryTerm => ({ id, term: id, symbol, definition, extra: {} });

function setup(doc: string, packages: ReadonlySet<string> = new Set()) {
  const glossary = { entries: [term("eta", "\\eta", "learning rate"), term("x", "\\mathbf{x}", "input vector")] as GlossaryTerm[], none: false };
  const source: SymbolTableSource = {
    build: async () => {
      if (glossary.none) return null;
      const built = buildSymbolTable(glossary.entries, [MANUSCRIPT], packages);
      return { text: built.text, style: built.style };
    },
  };
  const links = createSymbolTableLinks({ language: "latex", source, logger });
  const view = new EditorView({ parent: document.body, state: EditorState.create({ doc, extensions: [links.extension] }) });
  return { glossary, links, view, actions: links.actionsFor(view) };
}

const blocks = (view: EditorView) => scanSymbolTables(view.state.doc.toString());
const marks = (view: EditorView) => [...view.dom.querySelectorAll(".ls-origin-mark")].map((mark) => mark.className);

afterEach(() => { document.body.replaceChildren(); });

describe("symbol table links", () => {
  it("inserts the marked block after the preamble when the cursor is in it", async () => {
    const { view, actions, links } = setup(MANUSCRIPT);
    view.dispatch({ selection: { anchor: 3 } });
    await actions.insert();
    const text = view.state.doc.toString();
    const found = blocks(view);
    expect(found).toHaveLength(1);
    expect(text.indexOf("% labshelf:glossary @")).toBeGreaterThan(text.indexOf("\\begin{document}"));
    expect(found[0]!.body).toContain("$\\eta$ & learning rate \\\\");
    expect(text).not.toContain("\\usepackage");
    await links.refresh(view);
    expect(marks(view)).toEqual([]);
    view.destroy();
  });

  it("adds the nomencl package and its setup for a nomencl table", async () => {
    const { view, actions } = setup(MANUSCRIPT, new Set(["nomencl"]));
    view.dispatch({ selection: { anchor: MANUSCRIPT.indexOf("We train") } });
    await actions.insert();
    const text = view.state.doc.toString();
    expect(text).toContain("\\usepackage{nomencl}\n\\makenomenclature");
    expect(text).toContain("\\printnomenclature");
    view.destroy();
  });

  it("marks the block out of date after a glossary edit, and Update rewrites it", async () => {
    const { view, actions, links, glossary } = setup(MANUSCRIPT);
    view.dispatch({ selection: { anchor: MANUSCRIPT.indexOf("We train") } });
    await actions.insert();
    glossary.entries = [term("eta", "\\eta", "step size"), glossary.entries[1]!];
    await links.refresh(view);
    expect(marks(view)).toEqual([expect.stringContaining("ls-origin-stale")]);
    view.dispatch({ selection: { anchor: blocks(view)[0]!.from + 3 } });
    await actions.update();
    expect(blocks(view)[0]!.body).toContain("$\\eta$ & step size \\\\");
    expect(symbolTableState(blocks(view)[0]!, (await setupBuild(glossary.entries)))).toBe("fresh");
    expect(marks(view)).toEqual([]);
    view.destroy();
  });

  it("never overwrites a hand-edited block and offers Show differences", async () => {
    const { view, actions, links, glossary } = setup(MANUSCRIPT);
    view.dispatch({ selection: { anchor: MANUSCRIPT.indexOf("We train") } });
    await actions.insert();
    const at = view.state.doc.toString().indexOf("learning rate");
    view.dispatch({ changes: { from: at, to: at + "learning rate".length, insert: "the step" } });
    glossary.entries = [term("eta", "\\eta", "step size"), glossary.entries[1]!];
    await links.refresh(view);
    expect(marks(view)).toEqual([expect.stringContaining("ls-origin-both")]);
    const before = view.state.doc.toString();
    view.dispatch({ selection: { anchor: blocks(view)[0]!.from + 3 } });
    await actions.update();
    expect(view.state.doc.toString()).toBe(before);
    await actions.showDifferences();
    const dialog = document.querySelector(".ls-origin-diff");
    expect(dialog?.textContent).toContain("the step");
    expect(dialog?.textContent).toContain("step size");
    expect([...document.querySelectorAll(".ls-dialog-actions button")].map((b) => b.textContent)).toEqual(["Close"]);
    expect(view.state.doc.toString()).toBe(before);
    view.destroy();
  });

  it("marks a block missing when the project has no glossary", async () => {
    const { view, actions, links, glossary } = setup(MANUSCRIPT);
    view.dispatch({ selection: { anchor: MANUSCRIPT.indexOf("We train") } });
    await actions.insert();
    glossary.none = true;
    await links.refresh(view);
    expect(marks(view)).toEqual([expect.stringContaining("ls-origin-missing")]);
    view.destroy();
  });
});

async function setupBuild(entries: readonly GlossaryTerm[]): Promise<string> {
  return buildSymbolTable(entries, [MANUSCRIPT], new Set()).text;
}
