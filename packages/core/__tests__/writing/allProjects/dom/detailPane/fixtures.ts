// Shares one project row and detail across the All projects detail pane tests.
import type { ProjectPaneContent, ProjectRow } from "../../../../../src/writing/allProjects/index";

export const NOW = new Date(2026, 9, 17, 12, 0).getTime();
const HOUR = 3_600_000;

export const row: ProjectRow = {
  id: "/lib/projects/attn", title: "Attention <is> all", format: "latex", main: "main.tex", place: "projects",
  modified: NOW - 2 * HOUR, target: { venue: "ICLR 2027", deadline: "2026-11-27" }, folder: "Thesis",
};

export const detail: ProjectPaneContent = {
  id: row.id, location: "/lib/projects/attn", engine: "xelatex", pages: 8,
  limits: { countUpTo: "references", pages: { counted: 8, limit: 9 }, words: { counted: 5120 } },
  build: { state: "warnings", at: NOW - HOUR, warnings: 2, errors: 0, first: { message: "Overfull hbox", file: "main.tex", line: 12 } },
  log: "main.log",
  bibliography: { file: "refs.bib", entries: 12, generated: true, written: NOW - 2 * HOUR },
  outline: [{
    title: "Introduction", level: 1, file: "sections/intro.tex", line: 0, words: 120,
    children: [{ title: "Motivation", level: 2, file: "sections/intro.tex", line: 6, words: 40, children: [] }],
  }],
  bibEntries: [
    { key: "knuth84", status: "cited", source: "bib", bibFile: "refs.bib", bibLine: 7, bibtex: "@book{knuth84,\n  title = {Literate programming}\n}", title: "Literate programming", year: "1984", uses: 1, firstUse: { file: "main.tex", line: 10 } },
    { key: "missing99", status: "missing", source: "none", uses: 2, firstUse: { file: "main.tex", line: 20 } },
    { key: "unused01", status: "unused", source: "bib", bibFile: "refs.bib", bibLine: 14, bibtex: "@misc{unused01}", title: "Never cited", uses: 0 },
    { key: "vaswani2017", status: "cited", source: "library", bibFile: "refs.bib", bibLine: 0, bibtex: "@article{vaswani2017}", title: "Attention is all you need", authors: "Vaswani et al.", year: "2017", uses: 3, firstUse: { file: "sections/intro.tex", line: 4 } },
  ],
  versions: [{ name: "v2-submitted", created: new Date(NOW - 3 * 24 * HOUR).toISOString() }],
  sources: ["main.tex", "sections/intro.tex"],
};
