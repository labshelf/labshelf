/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// The glossary hover of the source editor: a whole-word own term or a symbol macro written in the source shows its entry; comments,
// hidden entries and citation keys show nothing; without deps.glossary no hover is mounted.
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { GlossaryTerm } from "../../../../src/glossary/entry";
import { createGlossaryHoverSource, findGlossaryHoverMatch } from "../../../../src/writing/dom/sourceEditor/glossaryHover";
import { glossaryExtensions } from "../../../../src/writing/dom/sourceEditor/editorParts";

const ENTRIES: GlossaryTerm[] = [
  { id: "eta", term: "learning rate", symbol: "\\eta", definition: "Step size of gradient descent.", extra: {} },
  { id: "moe", term: "mixture of experts", definition: "A routed set of sub-networks.", extra: {} },
  { id: "old", term: "momentum", definition: "Hidden.", hidden: true, extra: {} },
];

const at = (line: string, needle: string): number => line.indexOf(needle) + 1;

describe("findGlossaryHoverMatch", () => {
  it("finds a symbol macro as written and not a longer command", () => {
    const line = "With $\\eta = 0.1$ and $\\etaup$.";
    expect(findGlossaryHoverMatch("latex", line, at(line, "\\eta "), ENTRIES)?.entry.id).toBe("eta");
    expect(findGlossaryHoverMatch("latex", line, at(line, "\\etaup"), ENTRIES)).toBeUndefined();
  });

  it("finds a whole-word term in any case and skips hidden entries and parts of words", () => {
    const line = "A Mixture of Experts with momentum; mixture of expertsfoo.";
    expect(findGlossaryHoverMatch("latex", line, at(line, "Experts"), ENTRIES)?.entry.id).toBe("moe");
    expect(findGlossaryHoverMatch("latex", line, at(line, "momentum"), ENTRIES)).toBeUndefined();
    expect(findGlossaryHoverMatch("latex", line, line.lastIndexOf("expertsfoo") + 2, ENTRIES)).toBeUndefined();
  });

  it("shows nothing inside a comment, but does after an escaped percent", () => {
    const comment = "Text % the learning rate \\eta";
    expect(findGlossaryHoverMatch("latex", comment, at(comment, "\\eta"), ENTRIES)).toBeUndefined();
    expect(findGlossaryHoverMatch("latex", comment, at(comment, "learning"), ENTRIES)).toBeUndefined();
    const escaped = "50\\% of the learning rate";
    expect(findGlossaryHoverMatch("latex", escaped, at(escaped, "learning"), ENTRIES)?.entry.id).toBe("eta");
    const typst = "// learning rate";
    expect(findGlossaryHoverMatch("typst", typst, at(typst, "learning"), ENTRIES)).toBeUndefined();
  });

  it("leaves a citation key to the citation hover", () => {
    const line = "See \\cite{momentum2020, learning} for more.";
    expect(findGlossaryHoverMatch("latex", line, at(line, "learning"), [{ id: "l", term: "learning", definition: "d", extra: {} }])).toBeUndefined();
  });
});

describe("the glossary hover", () => {
  it("shows the learning-rate entry over \\eta, with its symbol and definition", async () => {
    const doc = "We set $\\eta$ small.\n% $\\eta$ here is a comment";
    const view = new EditorView({ parent: document.body, state: EditorState.create({ doc }) });
    const source = createGlossaryHoverSource({ language: "latex", entries: async () => ENTRIES, loadMath: async () => { throw new Error("no MathJax in tests"); } });
    const tooltip = await source(view, doc.indexOf("\\eta") + 2);
    expect(tooltip).not.toBeNull();
    expect(tooltip!.pos).toBe(doc.indexOf("\\eta"));
    expect(tooltip!.end).toBe(doc.indexOf("\\eta") + 4);
    const { dom } = tooltip!.create(view);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dom.querySelector(".ls-glossary-hover-term")?.textContent).toBe("learning rate");
    expect(dom.querySelector(".ls-glossary-hover-symbol")?.textContent).toBe("\\eta");
    expect(dom.querySelector(".ls-glossary-hover-definition")?.textContent).toBe("Step size of gradient descent.");
    expect(await source(view, doc.lastIndexOf("\\eta") + 2)).toBeNull();
    view.destroy();
  });

  it("is mounted only with deps.glossary", () => {
    const base = { path: "main.tex" } as never;
    expect(glossaryExtensions(base)).toEqual([]);
    expect(glossaryExtensions({ path: "main.tex", glossary: { entries: async () => [] } } as never)).not.toEqual([]);
  });
});
