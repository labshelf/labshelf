/** @jest-environment jsdom */
/**
 * Tests the Format tab's editor side on a real editor of the note schema: the review (each rule and its fix, Fix all in one go, the caret's empty
 * line spared), the sections (siblings, moving, promoting and demoting, renaming, dropping before another), and adding a box empty or around the
 * selected blocks through the editor handle.
 */
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { bodyToDoc, docToBody } from "../../../src/qmd/editor/qmdDoc";
import { fixDoc, reviewDoc, slugOf } from "../../../src/qmd/dom/formatReview";
import { moveSection, moveSectionBefore, renameHeading, sectionsOf, shiftSection } from "../../../src/qmd/dom/noteStructure";
import { mountQmdEditor, type QmdEditorHandle } from "../../../src/qmd/dom/qmdEditor";

let views: EditorView[] = [];
afterEach(() => { for (const view of views) view.destroy(); views = []; document.body.replaceChildren(); });

/** An editor over `body` with the caret at the very end. */
function editor(body: string): EditorView {
  const doc = bodyToDoc(body);
  const state = EditorState.create({ doc, selection: TextSelection.atEnd(doc) });
  const view = new EditorView(document.body.appendChild(document.createElement("div")), { state });
  views.push(view);
  return view;
}
const body = (view: EditorView): string => docToBody(view.state.doc);
const rules = (view: EditorView): string[] => reviewDoc(view).map((issue) => issue.rule);

describe("the review", () => {
  it("flags a heading that skips a level and fixes it one level under the one before, cascading", () => {
    const view = editor("# Title\n\n### Deep\n\n#### Deeper\n\nText\n");
    expect(reviewDoc(view).map((issue) => [issue.rule, issue.text])).toEqual([["heading-skip", "Deep"], ["heading-skip", "Deeper"]]);
    expect(fixDoc(view)).toBe(2);
    expect(body(view)).toBe("# Title\n\n## Deep\n\n### Deeper\n\nText\n");
    expect(rules(view)).toEqual([]);
  });

  it("labels an equation after its section, never repeating a label", () => {
    const view = editor("# Movimento harmônico\n\n$$x = A\\cos t$$ {#eq-movimento-harmonico}\n\n$$v = -A\\sin t$$\n\nEnd\n");
    const [issue] = reviewDoc(view);
    expect(issue!.rule).toBe("equation-label");
    fixDoc(view, [issue!.id]);
    expect(body(view)).toContain("$$v = -A\\sin t$$ {#eq-movimento-harmonico-2}");
  });

  it("labels a code cell by its language and section, and leaves a labelled one alone", () => {
    const view = editor("# Definições\n\n```{python}\nx = 1\n```\n\n```{r}\n#| label: r-ok\ny <- 2\n```\n\nEnd\n");
    expect(reviewDoc(view).map((issue) => [issue.rule, issue.text])).toEqual([["cell-label", "x = 1"]]);
    fixDoc(view);
    expect(body(view)).toContain("```{python}\n#| label: py-definicoes\nx = 1\n```");
  });

  it("turns LaTeX typed as text into inline math, leaving code and file names alone", () => {
    const view = editor("We have x^2 and \\alpha here, `a_b` in code and file_name.\n\nEnd\n");
    expect(reviewDoc(view).map((issue) => issue.text)).toEqual(["x^2", "\\alpha"]);
    fixDoc(view);
    expect(body(view)).toBe("We have $x^2$ and $\\alpha$ here, `a_b` in code and file_name.\n\nEnd\n");
  });

  it("keeps a formula in one piece when only spaces or operators lie between its parts", () => {
    const view = editor("Energy E_0 e^{-2t/\\tau} and x^2 + y^2 here.\n\nEnd\n");
    expect(reviewDoc(view).map((issue) => issue.text)).toEqual(["E_0 e^{-2t/\\tau}", "x^2 + y^2"]);
    fixDoc(view);
    expect(body(view)).toBe("Energy $E_0 e^{-2t/\\tau}$ and $x^2 + y^2$ here.\n\nEnd\n");
  });

  it("finds math typed as text inside a box too", () => {
    const view = editor("::: {.callout-note}\nThe time \\tau matters.\n:::\n\nEnd\n");
    expect(reviewDoc(view).map((issue) => issue.text)).toEqual(["\\tau"]);
    fixDoc(view);
    expect(body(view)).toBe("::: {.callout-note}\nThe time $\\tau$ matters.\n:::\n\nEnd\n");
  });

  it("deletes empty lines and headings, but not the empty line the caret is on", () => {
    const view = editor("Text\n\n#\n\nMore\n\nEnd\n");
    const { tr } = view.state;
    const paragraph = view.state.schema.nodes.paragraph!;
    // One empty line after Text holds the caret; one more before End does not.
    const afterText = view.state.doc.child(0).nodeSize;
    tr.insert(afterText, paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, afterText + 1));
    const beforeEnd = tr.doc.content.size - tr.doc.lastChild!.nodeSize;
    tr.insert(beforeEnd, paragraph.create());
    view.dispatch(tr);
    expect(reviewDoc(view).map((issue) => [issue.rule, issue.text])).toEqual([["empty-block", "Empty heading"], ["empty-block", "Empty line"]]);
    fixDoc(view);
    expect(view.state.doc.content.content.map((node) => node.textContent)).toEqual(["Text", "", "More", "End"]);
  });

  it("slugs accented words to ASCII", () => {
    expect(slugOf("Equações a partir de LaTeX")).toBe("equacoes-a-partir-de-lat");
  });
});

describe("the sections", () => {
  const NOTE = "# A\n\nA text\n\n## A1\n\nA1 text\n\n## A2\n\nA2 text\n\n# B\n\nB text\n";

  it("know their siblings and how far they can shift", () => {
    const view = editor(NOTE);
    expect(sectionsOf(view.state.doc).map((s) => [s.text, s.canUp, s.canDown, s.canPromote, s.canDemote])).toEqual([
      ["A", false, true, false, true], ["A1", false, true, true, true], ["A2", true, false, true, true], ["B", true, false, false, true],
    ]);
  });

  it("move whole, past a sibling, either way", () => {
    const view = editor(NOTE);
    const b = sectionsOf(view.state.doc).find((s) => s.text === "B")!;
    expect(moveSection(view, b.pos, -1)).toBe(true);
    expect(body(view)).toBe("# B\n\nB text\n\n# A\n\nA text\n\n## A1\n\nA1 text\n\n## A2\n\nA2 text\n");
    const a1 = sectionsOf(view.state.doc).find((s) => s.text === "A1")!;
    expect(moveSection(view, a1.pos, 1)).toBe(true);
    expect(body(view)).toContain("## A2\n\nA2 text\n\n## A1\n\nA1 text\n");
  });

  it("promote and demote every heading inside", () => {
    const view = editor(NOTE);
    const a = sectionsOf(view.state.doc)[0]!;
    expect(shiftSection(view, a.pos, -1)).toBe(false);
    expect(shiftSection(view, a.pos, 1)).toBe(true);
    expect(body(view)).toContain("## A\n\nA text\n\n### A1\n\nA1 text\n\n### A2");
  });

  it("drop before another section and rename", () => {
    const view = editor(NOTE);
    const [a, , a2] = sectionsOf(view.state.doc);
    expect(moveSectionBefore(view, a2!.pos, a!.pos)).toBe(true);
    expect(body(view).startsWith("## A2\n\nA2 text\n\n# A")).toBe(true);
    renameHeading(view, sectionsOf(view.state.doc)[0]!.pos, "Second part");
    expect(body(view).startsWith("## Second part\n")).toBe(true);
  });
});

describe("insertBox", () => {
  function handle(text: string): { handle: QmdEditorHandle; changes: string[] } {
    const changes: string[] = [];
    const root = document.body.appendChild(document.createElement("div"));
    return { handle: mountQmdEditor(root, { body: text, onChange: (next) => changes.push(next) }), changes };
  }

  it("adds an empty callout at the end and writes Quarto's fence", () => {
    const { handle: h, changes } = handle("Intro\n");
    expect(h.insertBox("warning", "end")).toBe(true);
    h.flush();
    expect(changes.at(-1)).toBe("Intro\n\n::: {.callout-warning}\n:::\n");
    h.destroy();
  });

  it("adds two columns and a numbered theorem with an id", () => {
    const { handle: h, changes } = handle("Intro\n");
    h.insertBox("columns", "end");
    h.flush();
    expect(changes.at(-1)).toContain(":::: {.columns}\n::: {.column width=\"50%\"}\n:::\n\n::: {.column width=\"50%\"}\n:::\n::::\n");
    h.insertBox("theorem", "end");
    h.flush();
    expect(changes.at(-1)).toMatch(/::: \{#thm-[a-z0-9]+\}\n:::\n$/);
    h.destroy();
  });
});
