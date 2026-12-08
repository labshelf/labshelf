import { latexToMarkdown } from "../../src/qmd/latexToMarkdown.js";

describe("latexToMarkdown", () => {
  it("turns sections into headings", () => {
    expect(latexToMarkdown("\\section{Intro}\nText.\n\\subsection*{Detail}\nMore.")).toBe("# Intro\n\nText.\n\n## Detail\n\nMore.");
  });
  it("turns bold, emphasis and typewriter into Markdown marks", () => {
    expect(latexToMarkdown("A \\textbf{bold} and \\emph{soft \\texttt{x}} word")).toBe("A **bold** and *soft `x`* word");
  });
  it("turns a cite with a page into a page link and a plain cite into a citation", () => {
    expect(latexToMarkdown("As shown \\cite[p.~12]{smith2020}.")).toBe("As shown [smith2020, p. 12](labshelf:smith2020#p12).");
    expect(latexToMarkdown("Known \\citep{a, b}.")).toBe("Known [@a; @b].");
  });
  it("turns a labelled equation into a display block with its qmd label", () => {
    expect(latexToMarkdown("See\n\\begin{equation}\n  E = mc^2 \\label{eq:energy}\n\\end{equation}\nafter")).toBe("See\n\n$$\nE = mc^2\n$$ {#eq-energy}\n\nafter");
  });
  it("wraps an align environment and keeps an unlabelled one bare", () => {
    expect(latexToMarkdown("\\begin{align*}\na &= b \\\\\nc &= d\n\\end{align*}")).toBe("$$\n\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\n$$");
  });
  it("keeps inline math untouched", () => {
    expect(latexToMarkdown("Let $\\alpha_{i}$ and \\(x\\) be")).toBe("Let $\\alpha_{i}$ and $x$ be");
  });
  it("turns itemize and enumerate into lists, nested ones indented", () => {
    expect(latexToMarkdown("\\begin{itemize}\n  \\item one\n  \\item two\n  \\begin{enumerate}\n    \\item a\n    \\item b\n  \\end{enumerate}\n\\end{itemize}"))
      .toBe("- one\n- two\n  1. a\n  2. b");
  });
  it("turns references into qmd cross references", () => {
    expect(latexToMarkdown("Figure \\ref{fig:plot} and \\eqref{eq:energy}, Table \\ref{tab:t}")).toBe("Figure @fig-plot and @eq-energy, Table @tbl-t");
  });
  it("turns a quote environment into quote lines", () => {
    expect(latexToMarkdown("\\begin{quote}\nTo be\nor not\n\\end{quote}")).toBe("> To be\n> or not");
  });
  it("drops comments and keeps the text of unknown commands", () => {
    expect(latexToMarkdown("% a comment\nKeep \\foo{this} text % trailing\n50\\% done")).toBe("Keep this text\n50% done");
  });
  it("drops the fences of other environments and commands without arguments", () => {
    expect(latexToMarkdown("\\begin{center}\\noindent Centered\\end{center}")).toBe("Centered");
  });
});
