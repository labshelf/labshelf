/** The facts LabShelf reads from a paper's LaTeX source (an arXiv e-print) for the PDF reader: outline, bibliography, citation and reference anchors, labels. */
import type { SourceGlossaryFacts } from "./glossaryFacts.js";

/** One heading of the document, in document order. Levels follow the source scanner: part -1, chapter 0, section 1, subsection 2, subsubsection 3. */
export interface SourceSection {
  /** Plain text of the long title (the mandatory argument; a `[short]` title is ignored). */
  title: string;
  level: number;
  /** True for a starred heading (`\section*`), which LaTeX does not number. */
  starred?: true;
  /** True for a heading after `\appendix`. */
  appendix?: true;
}

/** One reference of the paper's bibliography, from its .bib entry, its `\bibitem` (.bbl or thebibliography) or both, merged by key. */
export interface SourceBibEntry {
  key: string;
  /** The optional `[label]` of `\bibitem[label]{key}` (natbib's author-year label, or a custom tag). */
  label?: string;
  title?: string;
  authors?: string[];
  year?: number;
  /** Journal, booktitle or biblatex journaltitle. */
  journal?: string;
  doi?: string;
  url?: string;
  /** Bare arXiv id, without version. */
  arxivId?: string;
  /** Plain text of the `\bibitem`, as the typeset bibliography reads; absent for an entry known only from a .bib file. */
  text?: string;
}

export type SourceAnchorKind = "cite" | "ref" | "eqref" | "autoref" | "cref";

/**
 * One `\cite`-family or `\ref`-family command of the body, in document order.
 * `before` and `after` are up to 8 plain words around the command, joined by single spaces, case kept; math is dropped
 * entirely (inline and display), and other anchors, labels and footnotes contribute no words.
 */
export interface SourceAnchor {
  kind: SourceAnchorKind;
  /** The command without backslash or star, e.g. "citep", "Cref", "pageref". */
  command: string;
  keys: string[];
  /** Plain text of the last optional argument, e.g. "Proposition 4.0.2" of `\cite[Proposition~4.0.2]{key}`. */
  note?: string;
  before: string;
  after: string;
}

/** One `\label` of the body, with the innermost environment around it; outside every environment, the last heading command ("section", "subsection"…) or "document". */
export interface SourceLabel {
  key: string;
  env: string;
}

export interface PaperSourceFacts {
  sections: SourceSection[];
  /** Plain text of the abstract environment, when the source has one. */
  abstract?: string;
  bibliography: SourceBibEntry[];
  anchors: SourceAnchor[];
  labels: SourceLabel[];
  /** Glossary facts (macros, glossary commands, defining sentences and formulae); absent in facts of a parser before version 2. */
  glossary?: SourceGlossaryFacts;
}
