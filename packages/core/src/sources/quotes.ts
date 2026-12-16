/**
 * Checks whether a quote really stands in a text: exactly for code and stored texts, and for the extracted text of a PDF apart
 * from white space, ligatures and line-break hyphens. When it does not, finds the real text closest to it.
 */
// CONTRACT: documents/contracts/sources-mcp.md#sources_cite
import { isCutAt } from "./quoteBoundary.js";

/** Where the quote stands, as offsets into the text it was looked for in. */
export interface QuoteHit {
  start: number;
  end: number;
  /** The characters are the same; false when only the PDF rules make them match. */
  exact: boolean;
  /** The quote matches only after adding or dropping a space that may carry meaning ("x 1" and "x1"), so it is not verified. */
  uncertain?: true;
}

/** "cut": every place the quote stands at starts or ends inside a word, a number or another unit (see quoteBoundary.ts). */
export type QuoteResult = QuoteHit | "cut" | undefined;

export const isFound = (result: QuoteResult): result is QuoteHit => typeof result === "object";

export const CITED_QUOTE_MAX_LENGTH = 2000;

// A hostile text can repeat a quote millions of times inside longer words; the check gives up after this many places.
const MAX_CUT_PLACES = 20_000;

const isCut = (text: string, start: number, end: number): boolean => isCutAt(text, start) || isCutAt(text, end);

/**
 * Finds the quote character by character.
 * @returns the first place it stands without cutting a word or number, "cut" when every place cuts one, undefined when there is none
 */
export function findExactQuote(text: string, quote: string): QuoteResult {
  if (quote === "") { return undefined; }
  let cut = 0;
  for (let start = text.indexOf(quote); start >= 0 && cut < MAX_CUT_PLACES; start = text.indexOf(quote, start + 1)) {
    const end = start + quote.length;
    if (!isCut(text, start, end)) { return { start, end, exact: true }; }
    cut += 1;
  }
  return cut > 0 ? "cut" : undefined;
}

// ---- PDF text ----

const LIGATURES: ReadonlyMap<string, string> = new Map([["ﬀ", "ff"], ["ﬁ", "fi"], ["ﬂ", "fl"], ["ﬃ", "ffi"], ["ﬄ", "ffl"], ["ﬅ", "ſt"], ["ﬆ", "st"]]);
const SOFT_HYPHEN = "\u00ad";

interface Folded { text: string; /** The offset in the original of each UTF-16 unit of `text`. */ offsets: number[] }

/** Runs of white space become one space, ligatures their letters, and a soft hyphen inside a line disappears. */
function foldPdfText(text: string): Folded {
  let folded = "";
  const offsets: number[] = [];
  const push = (chars: string, at: number): void => { folded += chars; for (let unit = 0; unit < chars.length; unit += 1) { offsets.push(at); } };
  let at = 0;
  for (const char of text) {
    const next = text[at + char.length];
    if (/\s/.test(char)) {
      if (folded !== "" && !folded.endsWith(" ")) { push(" ", at); }
    } else if (char !== SOFT_HYPHEN || (next !== undefined && /\s/.test(next))) {
      push(LIGATURES.get(char) ?? char, at);
    }
    at += char.length;
  }
  return { text: folded.trimEnd(), offsets };
}

// "pre- and postwar" is not one word broken in two.
const NOT_SUSPENDED = "(?!(?:and|or|to|und|oder|bis|et|ou|y|o|e) )";
// A hyphen that ends a line inside a word. Two letters on each side, so "a- b" never becomes "ab"; never a minus, a dash or a digit.
const LINE_BREAK = `(?:(?<=\\p{L}\\p{L})[-‐\u00ad] (?=\\p{Ll}\\p{Ll})${NOT_SUSPENDED})?`;
const AFTER_HYPHEN = `(?:(?<=\\p{L}\\p{L}[-‐]) (?=\\p{Ll}\\p{Ll})${NOT_SUSPENDED})?`;

const isLetter = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{M}]/u.test(char);
const isDigit = (char: string | undefined): boolean => char !== undefined && /\p{N}/u.test(char);
// Around these a space says nothing. Every other sign ("-", "±", "/", "^", …) may bind to what stands next to it.
const FREE = /[\p{Ps}\p{Pe}\p{Pi}\p{Pf}"'.,;:?!=<>≤≥≈%°]/u;
const isFree = (char: string): boolean => FREE.test(char);

/** One character of the quote that is not white space. */
interface Glyph { char: string; /** White space stands before it in the quote. */ spaced: boolean }

function listGlyphs(folded: string): Glyph[] {
  const glyphs: Glyph[] = [];
  let spaced = false;
  for (const char of folded) {
    if (char === " ") { spaced = true; continue; }
    glyphs.push({ char, spaced });
    spaced = false;
  }
  return glyphs;
}

/** Whether a space between two glyphs may be added or dropped without another reading: not in "1 .5", "of .5", "n != 5" or "a -5". */
function isSpaceFree(left: string, right: string, before: string | undefined, after: string | undefined): boolean {
  if (left === "!" && right === "=") { return false; }
  if (isDigit(left) && /[.,:]/.test(right)) { return !isDigit(after); }
  if (isDigit(right) && /[.,:]/.test(left)) { return left !== "." && !isDigit(before); }
  return isFree(left) || (isFree(right) && (isLetter(left) || isDigit(left)));
}

/** What may stand between glyph `at - 1` and glyph `at`. `loose` also lets the spaces differ that may carry meaning, and is never verified. */
function gapPattern(glyphs: readonly Glyph[], at: number, loose: boolean): string {
  const [left, { char: right, spaced }] = [glyphs[at - 1]!.char, glyphs[at]!];
  const same = spaced ? " " : "";
  if (isLetter(left) && isLetter(right)) { return spaced ? " " : LINE_BREAK; }
  if (isDigit(left) && isDigit(right)) { return same; }
  if (/[-‐]/.test(left) && isLetter(right) && !spaced) { return loose ? " ?" : AFTER_HYPHEN; }
  return loose || isSpaceFree(left, right, glyphs[at - 2]?.char, glyphs[at + 1]?.char) ? " ?" : same;
}

const escapePattern = (char: string): string => char.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

const quotePattern = (glyphs: readonly Glyph[], loose: boolean): RegExp =>
  new RegExp(glyphs.map(({ char }, at) => (at === 0 ? "" : gapPattern(glyphs, at, loose)) + escapePattern(char)).join(""), "gu");

function findPattern(text: string, folded: Folded, pattern: RegExp): { start: number; end: number } | "cut" | undefined {
  let cut = 0;
  for (let match = pattern.exec(folded.text); match && cut < MAX_CUT_PLACES; match = pattern.exec(folded.text)) {
    const start = folded.offsets[match.index]!;
    const lastAt = folded.offsets[match.index + match[0].length - 1]!;
    const end = lastAt + String.fromCodePoint(text.codePointAt(lastAt)!).length;
    if (!isCut(text, start, end) && !cutsLigature(folded, match.index, match.index + match[0].length)) { return { start, end }; }
    cut += 1;
    // Places may overlap.
    pattern.lastIndex = match.index + String.fromCodePoint(folded.text.codePointAt(match.index)!).length;
  }
  return cut > 0 ? "cut" : undefined;
}

/** The letters of one ligature share an offset, so a place that takes only some of them would show letters the quote lacks. */
const cutsLigature = ({ text, offsets }: Folded, from: number, to: number): boolean =>
  [from, to].some((at) => at > 0 && at < text.length && offsets[at - 1] === offsets[at]);

/** Finds a quote in the extracted text of PDF pages. @returns undefined when the words, their order or their case differ */
export function findPdfQuote(text: string, quote: string): QuoteResult {
  const glyphs = listGlyphs(foldPdfText(quote).text);
  if (glyphs.length === 0) { return undefined; }
  const folded = foldPdfText(text);
  const strict = findPattern(text, folded, quotePattern(glyphs, false));
  if (strict === "cut") { return "cut"; }
  if (strict) { return { ...strict, exact: text.slice(strict.start, strict.end) === quote }; }
  const loose = findPattern(text, folded, quotePattern(glyphs, true));
  return typeof loose === "object" ? { ...loose, exact: false, uncertain: true } : loose;
}

/** The words of a matched PDF text that a line break splits at a hyphen and the quote holds in one piece: whether the hyphen belongs to the word is a guess. */
export function listJoinedWords(sourceText: string, quote: string): string[] {
  return [...new Set(sourceText.match(/[\p{L}\p{M}]+[-‐\u00ad]\s+[\p{L}\p{M}]+/gu) ?? [])].filter((word) => !quote.includes(word));
}

// ---- the sentence around a quote ----

const SENTENCE_REACH = 1000;
const ABBREVIATION = /(?:^|[^\p{L}])(?:\p{L}|al|approx|cf|ch|dr|eq|eqs|etc|fig|figs|mr|mrs|ms|no|prof|ref|refs|resp|sec|st|vol|vs)\.$/iu;

/** Offsets in `text` at which a sentence or paragraph starts. */
function listSentenceStarts(text: string): number[] {
  return [...text.matchAll(/\n\s*\n\s*|[.!?…][)\]"'”’]*\s+(?=[\p{Lu}\p{N}"'“‘([])/gu)]
    .filter((match) => !(match[0].startsWith(".") && ABBREVIATION.test(text.slice(Math.max(0, match.index - 8), match.index + 1))))
    .map((match) => match.index + match[0].length);
}

/** The whole sentences that a place of the text lies in, so a negation or condition before the quote is seen; `…` marks a side that is cut. */
export function surroundingSentence(text: string, { start, end }: Pick<QuoteHit, "start" | "end">): string {
  const [from, to] = [Math.max(0, start - SENTENCE_REACH), Math.min(text.length, end + SENTENCE_REACH)];
  const starts = listSentenceStarts(text.slice(from, to)).map((at) => from + at);
  const first = starts.filter((at) => at <= start).at(-1);
  const last = starts.find((at) => at >= end);
  return `${first === undefined && from > 0 ? "…" : ""}${text.slice(first ?? from, last ?? to).trim()}${last === undefined && to < text.length ? "…" : ""}`;
}

// ---- the closest text ----

export interface ClosestText {
  text: string;
  start: number;
  end: number;
  /** The share of the quote's words that the text holds, 0 to 1. */
  similarity: number;
  /** Words of the quote the text lacks, and words of the text the quote lacks. */
  onlyInQuote: string[];
  onlyInSource: string[];
}

const MIN_SIMILARITY = 0.4;
const MAX_DIFFERENCES = 12;

interface Word { word: string; start: number; end: number }

const listWords = (text: string): Word[] =>
  [...text.matchAll(/[\p{L}\p{M}\p{N}_]+/gu)].map((match) => ({ word: match[0].replace(/[ﬀ-ﬆ]/g, (char) => LIGATURES.get(char) ?? char).toLowerCase(), start: match.index, end: match.index + match[0].length }));

function countWords(words: readonly Word[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { word } of words) { counts.set(word, (counts.get(word) ?? 0) + 1); }
  return counts;
}

function listMissing(from: readonly Word[], others: readonly Word[]): string[] {
  const left = countWords(others);
  const missing = from.filter(({ word }) => {
    const count = left.get(word) ?? 0;
    left.set(word, count - 1);
    return count <= 0;
  });
  return [...new Set(missing.map(({ word }) => word))].slice(0, MAX_DIFFERENCES);
}

/** Finds the run of words, as long as the quote, that shares the most words with it. @returns undefined when nothing comes near */
export function findClosestText(text: string, quote: string): ClosestText | undefined {
  const wanted = listWords(quote);
  const words = listWords(text);
  if (wanted.length === 0 || words.length === 0) { return undefined; }
  const size = Math.min(wanted.length, words.length);
  const need = countWords(wanted);
  let shared = 0;
  let best = { shared: 0, first: 0 };
  for (const [index, { word }] of words.entries()) {
    const open = need.get(word);
    if (open !== undefined) { if (open > 0) { shared += 1; } need.set(word, open - 1); }
    const leaving = index >= size ? words[index - size]!.word : undefined;
    const closed = leaving === undefined ? undefined : need.get(leaving);
    if (leaving !== undefined && closed !== undefined) { if (closed >= 0) { shared -= 1; } need.set(leaving, closed + 1); }
    if (index >= size - 1 && shared > best.shared) { best = { shared, first: index - size + 1 }; }
  }
  const similarity = best.shared / wanted.length;
  if (similarity < MIN_SIMILARITY) { return undefined; }
  const found = words.slice(best.first, best.first + size);
  const [start, end] = [found[0]!.start, found.at(-1)!.end];
  return {
    text: text.slice(start, end), start, end, similarity: Math.round(similarity * 100) / 100,
    onlyInQuote: listMissing(wanted, found), onlyInSource: listMissing(found, wanted),
  };
}
