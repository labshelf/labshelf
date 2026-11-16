// Derives the rows of the All projects detail pane's Bibliography tab: cited keys that resolve, cited keys found nowhere, and .bib entries never cited.
import { createBibtexEntry } from "../../import/bibtex/index.js";
import { formatAuthors } from "../../library/index.js";
import type { PaperRecord } from "../../model/index.js";
import { deriveLineOffsets, findLineOfOffset } from "../../text/index.js";
import type { ReadingOrderPiece } from "../checks/index.js";
import { derivePapersByCiteKey, findCiteKeyOccurrences, parseBibEntries, readBibField } from "../citations/index.js";
import type { ProjectFormat } from "../project/index.js";
import type { ProjectBibEntry, ProjectSourceLine } from "./projectModel.js";

/** A project .bib file: its project-relative path and its text. */
export interface ProjectBibFile {
  file: string;
  text: string;
}

interface BibFileEntry {
  file: string;
  line: number;
  bibtex: string;
  title?: string;
  authors?: string;
  year?: string;
}

const optional = <K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> =>
  (value ? { [key]: value } : {}) as Partial<Record<K, string>>;

/** The first entry of a key wins when several files hold it. */
function indexBibFiles(files: readonly ProjectBibFile[]): Map<string, BibFileEntry> {
  const byKey = new Map<string, BibFileEntry>();
  for (const { file, text } of files) {
    const starts = deriveLineOffsets(text);
    for (const entry of parseBibEntries(text)) {
      if (byKey.has(entry.key)) { continue; }
      const authors = formatAuthors(readBibField(entry, "author").split(/\s+and\s+/).filter(Boolean));
      byKey.set(entry.key, {
        file, line: findLineOfOffset(starts, entry.start), bibtex: text.slice(entry.start, entry.end),
        ...optional("title", readBibField(entry, "title")), ...optional("authors", authors), ...optional("year", readBibField(entry, "year")),
      });
    }
  }
  return byKey;
}

/** How often each key is cited and where first, in reading order. */
function countCiteUses(format: ProjectFormat, pieces: readonly ReadingOrderPiece[]): Map<string, { uses: number; firstUse: ProjectSourceLine }> {
  const uses = new Map<string, { uses: number; firstUse: ProjectSourceLine }>();
  for (const piece of pieces) {
    const starts = deriveLineOffsets(piece.text);
    for (const { key, start } of findCiteKeyOccurrences(format, piece.text)) {
      const seen = uses.get(key);
      if (seen) { seen.uses += 1; continue; }
      uses.set(key, { uses: 1, firstUse: { file: piece.path, line: piece.line + findLineOfOffset(starts, start) } });
    }
  }
  return uses;
}

function fromBibFile(entry: BibFileEntry): Partial<ProjectBibEntry> {
  return { bibFile: entry.file, bibLine: entry.line, bibtex: entry.bibtex, ...optional("title", entry.title), ...optional("authors", entry.authors), ...optional("year", entry.year) };
}

function fromLibrary(paper: PaperRecord, bib: BibFileEntry | undefined): Partial<ProjectBibEntry> {
  return {
    ...(bib ? { bibFile: bib.file, bibLine: bib.line } : {}),
    bibtex: bib?.bibtex ?? createBibtexEntry(paper, { includeFile: false }),
    title: paper.title, ...optional("authors", formatAuthors(paper.authors)), ...optional("year", paper.year === undefined ? undefined : String(paper.year)),
  };
}

/** One row per cited key and per .bib entry, in key order; a library paper wins over a .bib entry for the title, authors and year. */
export function deriveProjectBibEntries(
  format: ProjectFormat, pieces: readonly ReadingOrderPiece[], papers: readonly PaperRecord[], files: readonly ProjectBibFile[],
): ProjectBibEntry[] {
  const cited = countCiteUses(format, pieces);
  const library = derivePapersByCiteKey(papers);
  const bib = indexBibFiles(files);
  const keys = [...new Set([...cited.keys(), ...bib.keys()])].sort();
  return keys.map((key): ProjectBibEntry => {
    const use = cited.get(key);
    const paper = library.get(key);
    const entry = bib.get(key);
    if (!use) { return { key, status: "unused", source: "bib", uses: 0, ...fromBibFile(entry!) }; }
    const used = { uses: use.uses, firstUse: use.firstUse };
    if (paper) { return { key, status: "cited", source: "library", ...used, ...fromLibrary(paper, entry) }; }
    if (entry) { return { key, status: "cited", source: "bib", ...used, ...fromBibFile(entry) }; }
    return { key, status: "missing", source: "none", ...used };
  });
}
