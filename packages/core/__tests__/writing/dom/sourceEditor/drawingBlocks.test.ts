/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Tests the figure blocks of a LaTeX source: their spans are found between readable markers, and the Edit figure button shows
// while the cursor is in one.
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { figureEditButton, findFigureSpans, newFigureChange, wrapNewFigure } from "../../../../src/writing/dom/sourceEditor/drawingBlocks";
import { emptyFigure } from "../../../../src/qmd/chart/figureModel";
import { chartTableAt } from "../../../../src/writing/dom/sourceEditor/tableCharts";

const TABLE = String.raw`\begin{table}
  \begin{tabular}{cc}
    t & v \\
    0 & 1 \\
  \end{tabular}
\end{table}`;

/** A source with a table and the data figure charted from it. */
function charted(): string {
  const view = new EditorView({ parent: document.body, state: EditorState.create({ doc: TABLE }) });
  chartTableAt(view, TABLE.indexOf("0 & 1"));
  const text = view.state.doc.toString();
  view.destroy();
  return text;
}

describe("findFigureSpans", () => {
  it("spans each block with a readable model and skips an unreadable one", () => {
    const text = charted();
    const from = text.indexOf("% labshelf-figure");
    expect(findFigureSpans(text)).toEqual([{ from, to: text.length }]);
    expect(findFigureSpans("% labshelf-drawing {oops\n\\begin{tikzpicture}\\end{tikzpicture}\n% end labshelf-drawing")).toEqual([]);
  });
});

describe("figureEditButton", () => {
  it("shows while the cursor is in a figure block and hides outside it", () => {
    const text = charted();
    const view = new EditorView({ parent: document.body, state: EditorState.create({ doc: text, extensions: [figureEditButton] }) });
    const button = document.querySelector<HTMLButtonElement>(".ls-figure-edit")!;
    expect(button.hidden).toBe(true);
    view.focus();
    view.dispatch({ selection: { anchor: text.indexOf("\\begin{axis}") } });
    expect(button.textContent).toBe("Edit figure");
    view.destroy();
    expect(document.querySelector(".ls-figure-edit")).toBeNull();
  });
});

describe("the preamble of a charted table", () => {
  it("loads pgfplots with its compat level once", () => {
    const doc = `\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n${TABLE}\n\\end{document}\n`;
    const view = new EditorView({ parent: document.body, state: EditorState.create({ doc }) });
    chartTableAt(view, doc.indexOf("0 & 1"));
    const text = view.state.doc.toString();
    view.destroy();
    expect(text.startsWith("\\documentclass{article}\n\\usepackage{amsmath}\n\\usepackage{pgfplots}\n\\pgfplotsset{compat=1.18}\n\\begin{document}")).toBe(true);
  });
});

describe("wrapNewFigure", () => {
  const BLOCK = "% labshelf-figure {}\n\\begin{tikzpicture}\\end{tikzpicture}\n% end labshelf-figure";

  it("puts a new figure in a figure environment with a caption and a label of its own", () => {
    const model = { ...emptyFigure("plot", "0a1b2c3d"), title: "Phase plot" };
    const text = wrapNewFigure(BLOCK, model, "", 0);
    expect(text).toBe(`\\begin{figure}[htbp]\n  \\centering\n${BLOCK}\n  \\caption{Phase plot}\n  \\label{fig:phase-plot}\n\\end{figure}`);
  });

  it("labels an untitled figure by its id and never repeats a label the document has", () => {
    expect(wrapNewFigure(BLOCK, emptyFigure("data", "0a1b2c3d"), "", 0)).toContain("\\label{fig:0a1b2c3d}");
    const model = { ...emptyFigure("plot", "0a1b2c3d"), title: "Phase plot" };
    expect(wrapNewFigure(BLOCK, model, "\\label{fig:phase-plot}", 0)).toContain("\\label{fig:phase-plot-0a1b2c3d}");
  });

  it("leaves a figure inserted inside a figure environment as it is", () => {
    const doc = "\\begin{figure}\n\n\\end{figure}";
    expect(wrapNewFigure(BLOCK, emptyFigure("plot", "0a1b2c3d"), doc, doc.indexOf("\n\n") + 1)).toBe(BLOCK);
  });
});

describe("newFigureChange", () => {
  const DOC = "\\documentclass{article}\n\\begin{document}\nText.\n\n\\end{document}\n";
  const apply = (doc: string, head: number): string => { const c = newFigureChange(doc, head, () => "FIG"); return doc.slice(0, c.from) + c.insert + doc.slice(c.to); };

  it("puts the figure on a blank line in its place and after a line of text", () => {
    expect(apply(DOC, DOC.indexOf("\n\n") + 1)).toBe(DOC.replace("Text.\n\n", "Text.\nFIG\n"));
    expect(apply(DOC, DOC.indexOf("Text."))).toBe(DOC.replace("Text.\n", "Text.\nFIG\n"));
  });

  it("never writes the figure after \\end{document}: the cursor on that line puts it just before", () => {
    const end = DOC.indexOf("\\end{document}");
    for (const head of [end, end + 4, end + "\\end{document}".length, DOC.length]) {
      const text = apply(DOC, head);
      expect(text.indexOf("FIG")).toBeLessThan(text.indexOf("\\end{document}"));
      expect(text).toContain("FIG\n\\end{document}");
    }
  });

  it("moves a figure out of the preamble to just after \\begin{document}", () => {
    expect(apply(DOC, 3)).toBe(DOC.replace("\\begin{document}\n", "\\begin{document}\nFIG\n"));
  });
});
