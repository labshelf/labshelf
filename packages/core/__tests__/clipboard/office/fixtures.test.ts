// Tests that HTML pasted from Google Docs, Word for Windows and Word for Mac converts to the exact LaTeX and qmd Markdown expected.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { detectOfficeSource, officeHtmlToDocument, officeHtmlToLatex, officeHtmlToMarkdown } from "../../../src/clipboard";

const fixture = (name: string): string => readFileSync(join(__dirname, "fixtures", `${name}.html`), "utf8");
const KEYS: Record<string, string> = { "10.1000/xyz123": "silva2020", "10.2000/def": "souza2019", "Unknown book": "lima2021" };
const resolveCitation = (c: { doi?: string; title?: string }): string | undefined => KEYS[c.doi ?? ""] ?? KEYS[c.title ?? ""];

const DOCS_LATEX = String.raw`\section{Methods \& Data}

We measured \textbf{50\%} \emph{of the samples} \emph{twice}, see \href{https://example.org/data?id=7}{the data}.

\begin{itemize}
  \item First point
  \begin{itemize}
    \item \textbf{Nested} detail
  \end{itemize}
  \item Second point
\end{itemize}

\begin{tabular}{ll}
\hline
\textbf{Group} & \textbf{n\_total} \\
\hline
Control & 12 \\
\hline
\end{tabular}

\subsection{Results}

\begin{enumerate}
  \item Alpha
  \item Beta
\end{enumerate}`;

const DOCS_MARKDOWN = String.raw`# Methods & Data

We measured **50%** *of the samples* *twice*, see [the data](https://example.org/data?id=7).

- First point
  - **Nested** detail
- Second point

| **Group** | **n\_total** |
| --- | --- |
| Control | 12 |

## Results

1. Alpha
2. Beta`;

const WORD_LATEX = String.raw`\section{Introduction}

Energy is \textbf{conserved} and \emph{rest mass} matters: $E=mc^{2}$ as shown by Einstein\footnote{Annalen der Physik, \emph{1905}.} and later confirmed (Silva, 2020).

\subsection{Steps\_1 \& 2}

\begin{itemize}
  \item Prepare the \textbf{sample}
  \begin{itemize}
    \item Weigh it
  \end{itemize}
  \item Measure 100\% twice
\end{itemize}

\begin{enumerate}
  \item Heat
  \begin{enumerate}
    \item Slowly
  \end{enumerate}
  \item Cool
\end{enumerate}

\[
\frac{\sum_{i=1}^{n}x_{i}}{n}
\]

\begin{tabular}{ll}
\hline
\textbf{Group} & \textbf{Mean} \\
\hline
A & \$3.50 \\
\hline
\end{tabular}`;

const WORD_MARKDOWN = String.raw`# Introduction

Energy is **conserved** and *rest mass* matters: $E=mc^{2}$ as shown by Einstein[^1] and later confirmed (Silva, 2020).

## Steps\_1 & 2

- Prepare the **sample**
  - Weigh it
- Measure 100% twice

1. Heat
   1. Slowly
2. Cool

$$
\frac{\sum_{i=1}^{n}x_{i}}{n}
$$

| **Group** | **Mean** |
| --- | --- |
| A | \$3.50 |

[^1]: Annalen der Physik, *1905*.`;

const MAC_LATEX = String.raw`\section{Relatório final}

\subsection{Contexto}

Texto com \textbf{negrito}, \emph{sublinhado} e “aspas” — ver \url{https://doi.org/10.1000/abc}. Citação (Souza, 2019; Lima, 2021)

\begin{enumerate}
  \item Primeiro
  \begin{itemize}
    \item Sub item
  \end{itemize}
  \item Segundo
\end{enumerate}

Onde $\sqrt{x}\le\alpha$ vale.`;

const MAC_MARKDOWN = String.raw`# Relatório final

## Contexto

Texto com **negrito**, *sublinhado* e “aspas” — ver <https://doi.org/10.1000/abc>. Citação (Souza, 2019; Lima, 2021)

1. Primeiro
   - Sub item
2. Segundo

Onde $\sqrt{x}\le\alpha$ vale.`;

describe("detectOfficeSource", () => {
  it("D1 tells Google Docs, Word and other HTML apart", () => {
    expect(detectOfficeSource(fixture("google-docs"))).toBe("google-docs");
    expect(detectOfficeSource(fixture("word-windows"))).toBe("word");
    expect(detectOfficeSource(fixture("word-mac"))).toBe("word");
    expect(detectOfficeSource("<p>Hello <b>world</b></p>")).toBe("other");
  });
});

describe("Google Docs fragment", () => {
  it("D1 converts to LaTeX without making the wrapper bold", () => { expect(officeHtmlToLatex(fixture("google-docs"))).toBe(DOCS_LATEX); });
  it("D1 converts to Markdown", () => { expect(officeHtmlToMarkdown(fixture("google-docs"))).toBe(DOCS_MARKDOWN); });
  it("D1 shifts headings by baseLevel", () => {
    expect(officeHtmlToLatex(fixture("google-docs"), { baseLevel: 1 })).toBe(DOCS_LATEX.replace("\\subsection{Results}", "\\subsubsection{Results}").replace("\\section{Methods", "\\subsection{Methods"));
    expect(officeHtmlToMarkdown(fixture("google-docs"), { baseLevel: 1 })).toBe(DOCS_MARKDOWN.replace("## Results", "### Results").replace("# Methods", "## Methods"));
  });
  it("D1 writes h1 as \\chapter in a book", () => {
    expect(officeHtmlToLatex(fixture("google-docs"), { documentClass: "book" })).toMatch(/^\\chapter\{Methods \\& Data\}[\s\S]*\\section\{Results\}/);
  });
});

describe("Word for Windows fragment", () => {
  it("D1 converts to LaTeX: lists, OMML, footnote, table, Zotero field", () => { expect(officeHtmlToLatex(fixture("word-windows"))).toBe(WORD_LATEX); });
  it("D1 converts to Markdown", () => { expect(officeHtmlToMarkdown(fixture("word-windows"))).toBe(WORD_MARKDOWN); });
  it("D1 cites a Zotero item the resolver knows", () => {
    expect(officeHtmlToLatex(fixture("word-windows"), { resolveCitation })).toContain("later confirmed \\cite{silva2020}.");
    expect(officeHtmlToMarkdown(fixture("word-windows"), { resolveCitation })).toContain("later confirmed [@silva2020].");
  });
  it("D1 keeps the CSL data on the citation inline", () => {
    const paragraph = officeHtmlToDocument(fixture("word-windows"))[1];
    expect(paragraph?.type === "paragraph" ? paragraph.inlines.find((inline) => inline.type === "citation") : undefined)
      .toEqual({ type: "citation", items: [{ id: "412", doi: "10.1000/xyz123", title: "Mass and energy revisited" }], text: "(Silva, 2020)" });
  });
});

describe("Word for Mac fragment", () => {
  it("D1 converts to LaTeX: MsoTitle, mso-outline-level, revealed list markers, downlevel equation", () => { expect(officeHtmlToLatex(fixture("word-mac"))).toBe(MAC_LATEX); });
  it("D1 converts to Markdown", () => { expect(officeHtmlToMarkdown(fixture("word-mac"))).toBe(MAC_MARKDOWN); });
  it("D1 cites every Mendeley item when all resolve", () => {
    expect(officeHtmlToLatex(fixture("word-mac"), { resolveCitation })).toContain("Citação \\cite{souza2019,lima2021}");
    expect(officeHtmlToMarkdown(fixture("word-mac"), { resolveCitation })).toContain("Citação [@souza2019; @lima2021]");
  });
});

describe("robustness", () => {
  it.each(["", "<", "<p", "<!--[if gte msEquation 12]><m:oMath><m:f>", "<table><tr><td>x", "<ul><li>a<li>b", "<a href=#_ftn9>[9]</a>"])("never throws on %j", (html) => {
    expect(() => officeHtmlToLatex(html)).not.toThrow();
    expect(() => officeHtmlToMarkdown(html)).not.toThrow();
  });
  it("escapes LaTeX specials in text and turns &nbsp; into one space", () => {
    expect(officeHtmlToLatex("<p>a&nbsp;&nbsp;b #1 ~x^2 {y} \\z</p>")).toBe("a b \\#1 \\textasciitilde{}x\\textasciicircum{}2 \\{y\\} \\textbackslash{}z");
  });
  it("drops soft hyphens and unknown tags keep their text", () => {
    expect(officeHtmlToMarkdown("<p>hy\u00adphen <foo:bar>kept</foo:bar></p>")).toBe("hyphen kept");
  });
});
