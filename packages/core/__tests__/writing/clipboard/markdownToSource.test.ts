// A note fragment pasted into a manuscript is written as LaTeX or Typst.
import { markdownToLatex, markdownToTypst } from "../../../src/writing/clipboard/index";

describe("markdownToLatex", () => {
  it.each([
    ["# Intro", "\\section{Intro}"],
    ["## Methods", "\\subsection{Methods}"],
    ["### Data", "\\subsubsection{Data}"],
    ["#### Detail", "\\paragraph{Detail}"],
    ["## Results {#sec-results}", "\\subsection{Results}\\label{sec:results}"],
  ])("writes the heading %j", (markdown, latex) => {
    expect(markdownToLatex(markdown)).toBe(latex);
  });

  it("writes bold, emphasis and code", () => {
    expect(markdownToLatex("a **b** *c* _d_ `e_f`")).toBe("a \\textbf{b} \\emph{c} \\emph{d} \\texttt{e\\_f}");
  });

  it("nests emphasis inside bold", () => {
    expect(markdownToLatex("**a *b* c**")).toBe("\\textbf{a \\emph{b} c}");
  });

  it("does not read underscores inside a word as emphasis", () => {
    expect(markdownToLatex("snake_case_name")).toBe("snake\\_case\\_name");
  });

  it("escapes LaTeX's special characters in the text", () => {
    expect(markdownToLatex("50% of R&D costs $5 and #1 ~ ^ {x}")).toBe("50\\% of R\\&D costs \\$5 and \\#1 \\textasciitilde{} \\textasciicircum{} \\{x\\}");
  });

  it("keeps inline math as it is, unescaped", () => {
    expect(markdownToLatex("energy $E = mc^2$ holds")).toBe("energy $E = mc^2$ holds");
  });

  it("keeps display math without a label", () => {
    expect(markdownToLatex("$$\nx_1 + y\n$$")).toBe("$$\nx_1 + y\n$$");
    expect(markdownToLatex("$$x$$")).toBe("$$x$$");
  });

  it("writes labelled display math as an equation", () => {
    expect(markdownToLatex("$$\nE = mc^2\n$$ {#eq-energy}")).toBe("\\begin{equation}\nE = mc^2\n\\label{eq:energy}\n\\end{equation}");
    expect(markdownToLatex("$$ a=b $$ {#eq-ab}")).toBe("\\begin{equation}\na=b\n\\label{eq:ab}\n\\end{equation}");
  });

  it("writes bullet and ordered lists, nested by indent", () => {
    expect(markdownToLatex("- a\n- b\n  1. c\n  2. d\n- e")).toBe([
      "\\begin{itemize}", "  \\item a", "  \\item b", "  \\begin{enumerate}", "    \\item c", "    \\item d", "  \\end{enumerate}", "  \\item e", "\\end{itemize}",
    ].join("\n"));
  });

  it("writes an ordered list", () => {
    expect(markdownToLatex("1. one\n2. **two**")).toBe("\\begin{enumerate}\n  \\item one\n  \\item \\textbf{two}\n\\end{enumerate}");
  });

  it("writes a citation group as one citation with the given command", () => {
    expect(markdownToLatex("as shown [@a; @b].")).toBe("as shown \\cite{a,b}.");
    expect(markdownToLatex("as shown [@a; @b].", { citeCommand: "\\citep" })).toBe("as shown \\citep{a,b}.");
  });

  it("writes a citation's page locator and prefix", () => {
    expect(markdownToLatex("[see @a, p. 4]")).toBe("see \\cite[p.~4]{a}");
    expect(markdownToLatex("[@a, pp. 4-6]")).toBe("\\cite[pp.~4--6]{a}");
  });

  it("writes a labshelf page link as a citation of the page", () => {
    expect(markdownToLatex("[Smith](labshelf:smith2020#p5:0.1,0.2,0.3,0.4)")).toBe("\\cite[p.~5]{smith2020}");
    expect(markdownToLatex("[Smith](labshelf:smith2020#p5)", { citeCommand: "\\parencite" })).toBe("\\parencite[p.~5]{smith2020}");
  });

  it("writes other links as \\href", () => {
    expect(markdownToLatex("[the *site*](https://x.org/a#b%20c)")).toBe("\\href{https://x.org/a\\#b\\%20c}{the \\emph{site}}");
  });

  it("writes a quote", () => {
    expect(markdownToLatex("> one\n> two")).toBe("\\begin{quote}\none\ntwo\n\\end{quote}");
  });

  it("writes an image line as a figure", () => {
    expect(markdownToLatex("![A plot](figs/a.png){#fig-a}")).toBe(
      "\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics{figs/a.png}\n  \\caption{A plot}\n  \\label{fig:a}\n\\end{figure}",
    );
  });

  it("writes a pipe table as tabular", () => {
    expect(markdownToLatex("| A | B |\n|:--|--:|\n| 1 | 2 |")).toBe(
      "\\begin{tabular}{lr}\n  \\hline\n  A & B \\\\\n  \\hline\n  1 & 2 \\\\\n  \\hline\n\\end{tabular}",
    );
  });

  it("wraps a captioned table in a table float", () => {
    expect(markdownToLatex("| A |\n|---|\n| 1 |\n\n: Counts {#tbl-counts}")).toBe(
      "\\begin{table}[htbp]\n\\centering\n\\caption{Counts}\n\\label{tbl:counts}\n\\begin{tabular}{l}\n  \\hline\n  A \\\\\n  \\hline\n  1 \\\\\n  \\hline\n\\end{tabular}\n\\end{table}",
    );
  });

  it("writes cross-references", () => {
    expect(markdownToLatex("see @fig-a, @eq-b and @tbl-c.")).toBe("see \\ref{fig:a}, \\eqref{eq:b} and \\ref{tbl:c}.");
  });

  it("keeps an e-mail address as text", () => {
    expect(markdownToLatex("mail a@b.org")).toBe("mail a@b.org");
  });

  it("keeps paragraphs apart and unknown constructs as text", () => {
    expect(markdownToLatex("one\ntwo\n\n::: note\nthree\n:::")).toBe("one\ntwo\n\n::: note\nthree\n:::");
  });

  it("keeps escaped Markdown characters as text", () => {
    expect(markdownToLatex("\\*not em\\*")).toBe("*not em*");
  });

  it("writes a code block as verbatim", () => {
    expect(markdownToLatex("```python\nx = 1\n```")).toBe("\\begin{verbatim}\nx = 1\n\\end{verbatim}");
  });

  it("writes a heading, a paragraph and a list together", () => {
    expect(markdownToLatex("# A\n\ntext\n- x")).toBe("\\section{A}\n\ntext\n\n\\begin{itemize}\n  \\item x\n\\end{itemize}");
  });
});

describe("markdownToTypst", () => {
  it("writes headings, emphasis and lists", () => {
    expect(markdownToTypst("## A {#sec-a}\n\n**b** *c*\n\n- d\n  1. e")).toBe("== A <sec-a>\n\n*b* _c_\n\n- d\n  + e");
  });

  it("writes citations, page links and references", () => {
    expect(markdownToTypst("[@a; @b] [x](labshelf:k#p3) @fig-a")).toBe("@a @b @k[p. 3] @fig-a");
  });

  it("keeps math and writes labelled display math with its label", () => {
    expect(markdownToTypst("$x$\n\n$$ y $$ {#eq-y}")).toBe("$x$\n\n$ y $ <eq-y>");
  });

  it("escapes Typst markup in the text", () => {
    expect(markdownToTypst("a #b <c>")).toBe("a \\#b \\<c\\>");
  });
});
