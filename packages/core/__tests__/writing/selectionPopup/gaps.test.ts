/** Verifies where the source editor's insert strip goes: between blocks of a LaTeX or Typst file, never in a preamble or between lines of a paragraph. */
import { deriveBlockOffset, deriveInsertGaps } from "../../../src/index";

describe("deriveInsertGaps", () => {
  it("puts a gap on the blank line after a paragraph, none between its lines", () => {
    expect(deriveInsertGaps("latex", "One line.\nSame paragraph.\n\nNext paragraph.")).toEqual([
      { line: 2, blank: true }, { line: 4, blank: false },
    ]);
  });

  it("puts a gap after \\end{…} and a sectioning command even without a blank line", () => {
    const text = "\\section{R}\n\\begin{figure}\n  \\centering\n\\end{figure}\nText.";
    expect(deriveInsertGaps("latex", text)).toEqual([{ line: 1, blank: false }, { line: 4, blank: false }, { line: 5, blank: false }]);
  });

  it("skips the preamble and keeps the body between \\begin{document} and \\end{document}", () => {
    const text = "\\documentclass{article}\n\n\\usepackage{x}\n\\begin{document}\nHello.\n\\end{document}";
    expect(deriveInsertGaps("latex", text)).toEqual([{ line: 4, blank: false }, { line: 5, blank: false }]);
  });

  it("gives a run of blank lines one gap, on its first line", () => {
    expect(deriveInsertGaps("latex", "A.\n\n\n\nB.")).toEqual([{ line: 1, blank: true }, { line: 5, blank: false }]);
  });

  it("puts a gap after a Typst heading and after a paragraph", () => {
    expect(deriveInsertGaps("typst", "= Title\nText.\nMore.\n\nEnd.")).toEqual([
      { line: 1, blank: false }, { line: 3, blank: true }, { line: 5, blank: false },
    ]);
  });

  it("has no gap in an empty file", () => {
    expect(deriveInsertGaps("latex", "")).toEqual([]);
  });
});

describe("deriveBlockOffset", () => {
  const latex = "\\documentclass{article}\n\\usepackage{listings}\n\\begin{document}\nText.\n\\begin{lstlisting}\nx = 1 # edited here\n\\end{lstlisting}\nMore.\n\\end{document}\n";

  it("moves a block out of a code listing to the line after \\end{lstlisting} (qa_ins I10)", () => {
    const caret = latex.indexOf(" # edited here") + " # edited here".length;
    const end = latex.indexOf("\\end{lstlisting}") + "\\end{lstlisting}".length;
    expect(deriveBlockOffset("latex", latex, caret)).toEqual({ offset: end, moved: "a code listing" });
  });

  it("moves a block out of the preamble to the line of \\begin{document} (qa_ins I8)", () => {
    const at = latex.indexOf("\\usepackage");
    const begin = latex.indexOf("\\begin{document}") + "\\begin{document}".length;
    expect(deriveBlockOffset("latex", latex, at)).toEqual({ offset: begin, moved: "the preamble" });
  });

  it("moves a block out of an equation and a % comment, and keeps a caret in running text", () => {
    const math = "\\begin{document}\n\\begin{align}\n a &= b\n\\end{align}\nText. % note here\n\\end{document}";
    expect(deriveBlockOffset("latex", math, math.indexOf("&="))).toEqual({ offset: math.indexOf("\\end{align}") + 11, moved: "an equation" });
    expect(deriveBlockOffset("latex", math, math.indexOf("here"))).toEqual({ offset: math.indexOf("here") + 4, moved: "a comment" });
    expect(deriveBlockOffset("latex", math, math.indexOf("Text."))).toEqual({ offset: math.indexOf("Text.") });
  });

  it("moves a Typst block out of a table cell of a figure to after the figure (qa_cons2 G7)", () => {
    const typst = "Intro (see below).\n#figure(\n  table(columns: 2, [a], [], [c]),\n  caption: [Table],\n) <tab:x>\nAfter.";
    const cell = typst.indexOf("[]") + 1;
    expect(deriveBlockOffset("typst", typst, cell)).toEqual({ offset: typst.indexOf(") <tab:x>") + 9, moved: "a function call" });
    expect(deriveBlockOffset("typst", typst, typst.indexOf("see"))).toEqual({ offset: typst.indexOf("see") });
    expect(deriveBlockOffset("typst", typst, typst.indexOf("After"))).toEqual({ offset: typst.indexOf("After") });
  });

  it("keeps a Typst block inside a content block such as #align(center)[…]", () => {
    const typst = "#align(center)[\n  Text\n]";
    expect(deriveBlockOffset("typst", typst, typst.indexOf("Text"))).toEqual({ offset: typst.indexOf("Text") });
  });
});
