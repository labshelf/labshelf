// Matches a reference entry read from the PDF to the bibliography entry of the paper's LaTeX source, conservatively: a wrong
// card is worse than the plain text popup, so an entry without one clear match keeps the plain text.
import { normalizeText } from "../library/index.js";
import { formatTexPlain } from "../latex/texPlain.js";
import type { SourceBibEntry } from "../paperSource/types.js";
import { foldCitationKey } from "./inTextReferences.js";

/** What the reader knows of one PDF reference entry. */
export interface PdfReferenceEntry {
  text: string;
  /** The printed alphabetic label ("Zen26"), when the entry starts with one. */
  key?: string | null;
  /** The number the citation asked for ("[3]" → 3), for numeric styles. */
  number?: number;
}

const INLINE_MATH = /\$([^$]+)\$|\\\(([\s\S]*?)\\\)/g;
const WORD = /[\p{L}\p{N}]+/gu;
const MIN_TITLE_WORDS = 3;
const TITLE_SHARE = 0.8;
// A numbered bibitem is only trusted when its own text agrees with the PDF entry this much.
const NUMBERED_SHARE = 0.5;

/** @returns a bib title as readable text: inline math becomes symbols (`Derived $C^\infty$-Geometry` → "Derived C∞-Geometry"). */
export function cleanBibTitle(title: string): string {
  const plain = title.replace(INLINE_MATH, (_, dollar: string | undefined, paren: string | undefined) =>
    formatTexPlain((dollar ?? paren ?? "").replace(/\^\{?([^{}\s\\])\}?|\^\{?(\\[A-Za-z]+)\}?/g, "$1$2")));
  return plain.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

// PLATFORM: pdf.js extracts a TeX accent as a spacing mark beside its letter ("Id´eaux"); it is dropped so the word stays whole.
const SPACING_ACCENTS = /\s?[\u00a8\u00b4`\u02c6\u02dc\u00b8\u02c7\u02d8\u02d9\u00af\u02da\u02dd]\s?/gu;

function foldWords(text: string): string[] {
  return normalizeText(text.replace(SPACING_ACCENTS, "")).match(WORD) ?? [];
}

/** @returns the share of `words` found in `pool`. */
function deriveShare(words: readonly string[], pool: ReadonlySet<string>): number {
  if (words.length === 0) { return 0; }
  return words.filter((word) => pool.has(word)).length / words.length;
}

/** @returns the source entry whose printed label is `key` ("Zen26", "B¨ac09"), or null when none or several are. */
export function findBibByLabel(key: string, bibliography: readonly SourceBibEntry[]): SourceBibEntry | null {
  const folded = foldCitationKey(key);
  const hits = bibliography.filter((entry) => entry.label !== undefined && foldCitationKey(entry.label) === folded);
  return hits.length === 1 ? hits[0]! : null;
}

/** The entry whose title is mostly contained in the PDF text; a tie for the best share is no match. */
function findBibByTitle(text: string, bibliography: readonly SourceBibEntry[]): SourceBibEntry | null {
  const pool = new Set(foldWords(text));
  let best: SourceBibEntry | null = null;
  let bestShare = 0;
  let tied = false;
  for (const entry of bibliography) {
    const words = entry.title === undefined ? [] : foldWords(cleanBibTitle(entry.title));
    if (words.length < MIN_TITLE_WORDS) { continue; }
    const share = deriveShare(words, pool);
    if (share < TITLE_SHARE) { continue; }
    if (share > bestShare) { best = entry; bestShare = share; tied = false; } else if (share === bestShare) { tied = true; }
  }
  return tied ? null : best;
}

/** The n-th `\bibitem`, when the source lists them (a .bbl or thebibliography) and its text agrees with the PDF entry. */
function findBibByNumber(entry: PdfReferenceEntry, bibliography: readonly SourceBibEntry[]): SourceBibEntry | null {
  if (entry.number === undefined) { return null; }
  // Only \bibitems carry text; an order known from a .bib file alone is not the printed order.
  const items = bibliography.filter((bib) => bib.text !== undefined);
  const candidate = items[entry.number - 1];
  if (!candidate?.text) { return null; }
  return deriveShare(foldWords(candidate.text), new Set(foldWords(entry.text))) >= NUMBERED_SHARE ? candidate : null;
}

/** @returns the source entry the PDF reference entry is, or null when no single entry clearly is. */
export function matchBibEntry(entry: PdfReferenceEntry, bibliography: readonly SourceBibEntry[]): SourceBibEntry | null {
  if (entry.key) {
    const byLabel = findBibByLabel(entry.key, bibliography);
    if (byLabel) { return byLabel; }
  }
  return findBibByTitle(entry.text, bibliography) ?? findBibByNumber(entry, bibliography);
}
