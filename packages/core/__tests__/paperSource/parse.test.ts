import { parsePaperSource, MAX_SOURCE_FILE_CHARS } from "../../src/paperSource/index.js";

const MAIN = String.raw`%------------------------------------------------------------------------------
\documentclass[12pt]{amsart}
\usepackage[backend=biber,style=alphabetic]{biblatex}
\addbibresource{references.bib}
\newcommand{\R}{{\mathbb R}}
\newcommand{\bad}{see \ref{#1}}
\begin{document}
\title[Nonflatness]{Nonflatness of smooth submersions}
\begin{abstract}
Let \(p:X^{m+r}\to Y^m\) be a smooth submersion with \emph{nonempty} source.
% a comment \section{Hidden}
\end{abstract}
\maketitle
\section{Introduction}
Does a smooth submersion induce a flat homomorphism of ordinary smooth-function rings?
This answers a question of \cite[Proposition~4.0.2, pp.~153--154]{Steffens2023} and related it to
Theorem~\ref{thm:main}, where $x^2$ appears; see also \citep{Humphreys1972,Malgrange1966}.
\section[Short]{The algebraic flatness criterion}\label{sec:algebraic-criterion}
\begin{thm}[Main]\label{thm:main}
Pullback is nonflat.
\begin{equation}\label{eq:tor}
\Tor_1 \neq 0
\end{equation}
\end{thm}
By \eqref{eq:tor} and \Cref{sec:algebraic-criterion} the claim follows.
\input{sections/more}
\appendix
\section{Closed {\L}ojasiewicz ideals and $C^\infty$ tensor injectivity}\label{app:loj}
\section*{Acknowledgments}
\nocite{*}
\printbibliography
\end{document}
`;
const MORE = String.raw`\subsection{Faithfulness without flatness}
\subsubsection*{A remark}
Text~here.`;
const BIB = String.raw`@misc{Steffens2023,
  author = {Steffens, Pelle},
  title = {Derived {$C^\infty$}-Geometry {I}: Foundations},
  year = {2023},
  eprint = {2304.08671v2},
  archivePrefix = {arXiv}
}
@book{Humphreys1972,
  author = {Humphreys, James E. and Doe, Jane},
  title = {Introduction to Lie Algebras},
  journal = {GTM},
  year = {1972},
  doi = {10.1007/978-1-4612-6398-2}
}`;

const files = (entries: Record<string, string>): Map<string, string> => new Map(Object.entries(entries));
const facts = parsePaperSource(files({ "nonflatness.tex": MAIN, "sections/more.tex": MORE, "references.bib": BIB, "unused.sty": "x" }));

describe("parsePaperSource", () => {
  it("lists headings in document order through \\input, with long titles in plain text and the appendix marked", () => {
    expect(facts.sections).toEqual([
      { title: "Introduction", level: 1 },
      { title: "The algebraic flatness criterion", level: 1 },
      { title: "Faithfulness without flatness", level: 2 },
      { title: "A remark", level: 3, starred: true },
      { title: "Closed Łojasiewicz ideals and C tensor injectivity", level: 1, appendix: true },
      { title: "Acknowledgments", level: 1, starred: true, appendix: true },
    ]);
  });

  it("reads the abstract as plain text, with math approximated (letters and digits kept, commands dropped) and comments dropped", () => {
    expect(facts.abstract).toBe("Let p X m r Y m be a smooth submersion with nonempty source.");
  });

  it("reads each label with its innermost environment, or the heading it follows", () => {
    expect(facts.labels).toEqual([
      { key: "sec:algebraic-criterion", env: "section" },
      { key: "thm:main", env: "thm" },
      { key: "eq:tor", env: "equation" },
      { key: "app:loj", env: "section" },
    ]);
  });

  it("lists cite and ref anchors in order with their keys, note and up to 8 plain words around them, math dropped", () => {
    expect(facts.anchors.map(({ kind, command, keys }) => [kind, command, keys.join(",")])).toEqual([
      ["cite", "cite", "Steffens2023"],
      ["ref", "ref", "thm:main"],
      ["cite", "citep", "Humphreys1972,Malgrange1966"],
      ["eqref", "eqref", "eq:tor"],
      ["cref", "Cref", "sec:algebraic-criterion"],
    ]);
    const [cite, ref, citep] = facts.anchors;
    expect(cite).toMatchObject({ note: "Proposition 4.0.2, pp. 153–154", before: "ordinary smooth-function rings This answers a question of", after: "and related it to Theorem where appears see" });
    expect(ref).toMatchObject({ before: "a question of and related it to Theorem", after: "where appears see also The algebraic flatness criterion" });
    expect(citep!.after).toBe("The algebraic flatness criterion Main Pullback is nonflat");
  });

  it("reads the .bib the source names through the BibTeX reader", () => {
    expect(facts.bibliography).toEqual([
      { key: "Steffens2023", title: "Derived $C^\\infty$-Geometry I: Foundations", authors: ["Pelle Steffens"], year: 2023, arxivId: "2304.08671" },
      { key: "Humphreys1972", title: "Introduction to Lie Algebras", authors: ["James E. Humphreys", "Jane Doe"], year: 1972, journal: "GTM", doi: "10.1007/978-1-4612-6398-2" },
    ]);
  });

  it("reads \\bibitem entries of a .bbl and of thebibliography, merged with the .bib by key", () => {
    const bbl = String.raw`\begin{thebibliography}{10}
\bibitem[Steffens(2023)]{Steffens2023}
P.~Steffens, \newblock \emph{Derived $C^\infty$-geometry}, arXiv:2304.08671v2.
\bibitem{Other}
A.~Author, Some paper, \url{https://doi.org/10.1000/xyz}.
\end{thebibliography}`;
    const withBbl = parsePaperSource(files({ "nonflatness.tex": MAIN, "nonflatness.bbl": bbl, "references.bib": BIB }));
    expect(withBbl.bibliography[0]).toEqual({
      key: "Steffens2023", label: "Steffens(2023)", text: "P. Steffens, Derived C -geometry, arXiv:2304.08671v2.", arxivId: "2304.08671",
      title: "Derived $C^\\infty$-Geometry I: Foundations", authors: ["Pelle Steffens"], year: 2023,
    });
    expect(withBbl.bibliography[1]).toMatchObject({ key: "Other", doi: "10.1000/xyz", url: "https://doi.org/10.1000/xyz" });
    const inline = parsePaperSource(files({ "main.tex": `\\documentclass{article}\\begin{document}See \\cite{a}.\n${bbl}\n\\end{document}` }));
    expect(inline.bibliography.map((entry) => entry.key)).toEqual(["Steffens2023", "Other"]);
  });

  it("reads a biblatex .bbl", () => {
    const bbl = String.raw`\entry{Malgrange1966}{book}{}
  \name{author}{1}{}{%
    {{hash=x}{%
       family={Malgrange},
       given={Bernard},
    }}%
  }
  \field{labelalpha}{Mal66}
  \field{title}{Ideals of differentiable functions}
  \field{year}{1966}
  \verb{doi}
  \verb 10.1000/mal
  \endverb
\endentry`;
    const parsed = parsePaperSource(files({ "main.tex": "\\documentclass{article}\\begin{document}x\\end{document}", "main.bbl": bbl }));
    expect(parsed.bibliography).toEqual([{ key: "Malgrange1966", label: "Mal66", title: "Ideals of differentiable functions", authors: ["Bernard Malgrange"], year: 1966, doi: "10.1000/mal" }]);
  });

  it("returns empty facts without a main file, skips oversized files and never throws on broken input", () => {
    expect(parsePaperSource(files({ "fig.tex": "no class", "other.tex": "none" }))).toEqual({ sections: [], bibliography: [], anchors: [], labels: [] });
    const big = parsePaperSource(files({ "main.tex": `\\documentclass{article}\\begin{document}\\section{A}${"x".repeat(MAX_SOURCE_FILE_CHARS)}\\end{document}` }));
    expect(big.sections).toEqual([]);
    const broken = parsePaperSource(files({ "main.tex": "\\documentclass{article}\\begin{document}\\section{Open \\cite[{a \\label{ \\begin{x} \\end{y}" }));
    expect(broken).toMatchObject({ anchors: [], labels: [] });
  });
});
