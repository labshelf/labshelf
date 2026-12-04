/**
 * The one writer of a new citation into a LaTeX or Typst source, used by every insert path (Cite from Library, consult
 * windows, the reader's Cite in a project): the project's own cite command, a space or `~` before it, and a merge into an
 * adjacent citation of the same key.
 */

import { createCitationSnippet, derivePageSupplement } from "./citeKeys.js";
import type { ProjectFormat } from "../project/index.js";

/** What a citation cites: the key, the page and the quotation placed before it. */
export interface CitationSpec {
  key: string;
  page?: number | undefined;
  quotation?: string | undefined;
}

/** The edit that writes a citation: replace `from`..`to` of the text by `insert`; `command` is the citation command's range after the edit. */
export interface PlacedCitation {
  from: number;
  to: number;
  insert: string;
  command: { start: number; end: number };
}

// Commands that cite in parentheses (or a footnote), the kind a new citation takes; \citet, \citeauthor and \nocite are not.
const PARENTHETICAL = /\\(cite|citep|parencite|autocite|footcite|supercite|Citep|Parencite|Autocite)\*?\s*(?:\[[^\]]*\]\s*){0,2}\{/g;
const COMMENT = /(?<!\\)%.*$/gm;

/**
 * The cite command a new LaTeX citation uses in a project: the parenthetical command its sources use most, else `\citep`
 * when they load natbib, `\autocite` for biblatex, else `\cite`. Typst always writes `@`.
 * @param texts the project's sources to read, e.g. the file written into and the main file
 */
export function deriveCiteCommand(format: ProjectFormat, texts: readonly string[]): string {
  if (format === "typst") { return "@"; }
  const counts = new Map<string, number>();
  const source = texts.map((text) => text.replace(COMMENT, "")).join("\n");
  for (const match of source.matchAll(PARENTHETICAL)) { counts.set(match[1]!, (counts.get(match[1]!) ?? 0) + 1); }
  const used = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (used) { return `\\${used[0]}`; }
  if (/\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\bnatbib\b/.test(source)) { return "\\citep"; }
  if (/\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\bbiblatex\b/.test(source)) { return "\\autocite"; }
  return "\\cite";
}

// The citation that ends right before the insert point, after spaces or a `~`: its command, page argument and key list.
const LATEX_BEFORE = /(\\[A-Za-z]*[Cc]ite[A-Za-z]*\*?)\s*(?:\[([^\]]*)\]\s*)?\{([^{}]*)\}([ \t~]*)$/;
const TYPST_BEFORE = /(?<![\p{L}\p{N}_])@([\p{L}\p{N}_][\p{L}\p{N}_:.-]*?)(?:\[([^\]]*)\])?([ \t]*)$/u;
const PAGES = /^\s*pp?\.~?\s*(\d+(?:\s*,\s*\d+)*)\s*$/;

/** The pages a page argument names (`p.~4`, `pp.~4, 9`); undefined for any other argument. */
function readPages(supplement: string): number[] | undefined {
  const list = PAGES.exec(supplement)?.[1];
  return list === undefined ? undefined : list.split(",").map((page) => Number(page.trim()));
}

function writePages(format: ProjectFormat, pages: readonly number[]): string {
  if (pages.length === 1) { return derivePageSupplement(format, pages[0]!); }
  return `${format === "latex" ? "pp.~" : "pp. "}${pages.join(", ")}`;
}

interface Adjacent { start: number; end: number; command: string; supplement: string | undefined; keys: string[] }

function findAdjacent(format: ProjectFormat, before: string): Adjacent | undefined {
  if (format === "latex") {
    const match = LATEX_BEFORE.exec(before);
    if (!match) { return undefined; }
    const end = before.length - match[4]!.length;
    return { start: match.index, end, command: match[1]!, supplement: match[2], keys: match[3]!.split(",").map((key) => key.trim()).filter(Boolean) };
  }
  const match = TYPST_BEFORE.exec(before);
  if (!match) { return undefined; }
  return { start: match.index, end: before.length - match[3]!.length, command: "@", supplement: match[2], keys: [match[1]!] };
}

/** The citation that `adjacent` becomes with `spec` merged in, or undefined when the two stay separate citations. */
function merge(format: ProjectFormat, adjacent: Adjacent, spec: CitationSpec): string | undefined {
  const { keys, supplement, command } = adjacent;
  const write = (pages: readonly number[] | undefined, list: readonly string[]): string => {
    const argument = pages === undefined || pages.length === 0 ? undefined : writePages(format, pages);
    if (format === "typst") { return `@${list[0]!}${argument === undefined ? "" : `[${argument}]`}`; }
    return `${command}${argument === undefined ? "" : `[${argument}]`}{${list.join(", ")}}`;
  };
  if (keys.length === 1 && keys[0] === spec.key) {
    const pages = supplement === undefined ? [] : readPages(supplement);
    if (pages === undefined) { return undefined; }
    if (spec.page === undefined || pages.includes(spec.page)) { return write(pages, keys); }
    return write([...pages, spec.page].sort((a, b) => a - b), keys);
  }
  // Another paper cited without a page: LaTeX lists both keys in one command.
  if (format === "latex" && supplement === undefined && spec.page === undefined) {
    return write(undefined, keys.includes(spec.key) ? keys : [...keys, spec.key]);
  }
  return undefined;
}

/**
 * The edit that writes a citation of `spec` over `from`..`to` of `text`. A citation of the same key right before the
 * range takes the new page instead (`\citep[pp.~1, 6]{k}`), and a LaTeX citation of another key without a page takes the
 * key; otherwise a `~` (LaTeX, before a bare command) or a space goes between the previous word and the citation.
 * @param options.command the cite command, as `deriveCiteCommand` gives it; `\cite` when absent
 * @param options.merge false for a host that can only insert, which never rewrites the citation before
 */
export function placeCitation(
  format: ProjectFormat, text: string, range: { from: number; to: number }, spec: CitationSpec, options: { command?: string; merge?: boolean } = {},
): PlacedCitation {
  const { command, merge: merging = true } = options;
  const { from, to } = range;
  const before = text.slice(0, from);
  const quotation = spec.quotation !== undefined && spec.quotation.trim() !== "" ? spec.quotation : undefined;
  const adjacent = merging && quotation === undefined && from === to ? findAdjacent(format, before) : undefined;
  const merged = adjacent && merge(format, adjacent, spec);
  if (adjacent && merged !== undefined) {
    return { from: adjacent.start, to: adjacent.end, insert: merged, command: { start: adjacent.start, end: adjacent.start + merged.length } };
  }
  const citation = createCitationSnippet(format, spec.key, { ...(spec.page === undefined ? {} : { page: spec.page }), ...(command === undefined ? {} : { command }) });
  const full = createCitationSnippet(format, spec.key, {
    ...(spec.page === undefined ? {} : { page: spec.page }), ...(quotation === undefined ? {} : { quotation }), ...(command === undefined ? {} : { command }),
  });
  const previous = before.at(-1);
  const glued = previous !== undefined && !/[\s~([{]/.test(previous);
  const separator = !glued ? "" : format === "latex" && quotation === undefined ? "~" : " ";
  const insert = `${separator}${full}`;
  const end = from + insert.length;
  return { from, to, insert, command: { start: end - citation.length, end } };
}
