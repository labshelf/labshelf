// Compares a section title with a heading line of PDF text: case, accents, TeX leftovers, spacing and the leading
// section number do not count, so "Closed {\L}ojasiewicz ideals" finds "APPENDIX A. CLOSED ŁOJASIEWICZ IDEALS".

// Letters NFKD leaves whole.
const LETTERS: Record<string, string> = { ł: "l", ø: "o", æ: "ae", œ: "oe", ß: "ss", đ: "d", ð: "d", þ: "th", ı: "i", ŀ: "l" };
// TeX letter macros, as `{\L}ojasiewicz` or `\ss{}`.
const TEX_LETTERS: Record<string, string> = { L: "Ł", l: "ł", o: "ø", O: "Ø", ss: "ß", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", i: "ı", j: "j", aa: "å", AA: "Å" };

/**
 * Turns a LaTeX section title into the plain text a reader shows: letter macros become letters, accent macros vanish
 * (their letter stays), other macros and braces go, ties become spaces.
 */
export function cleanTexTitle(title: string): string {
  return title
    .replace(/\\(ss|ae|AE|oe|OE|aa|AA|[LloOij])(?![A-Za-z])\s*(?:\{\})?/g, (_, name: string) => TEX_LETTERS[name] ?? name)
    .replace(/\\[`'^"~=.uvHck](?![A-Za-z])/g, "")
    .replace(/\\(?:[uvHck])\s+/g, "")
    .replace(/\\(?:label|ref|cite|footnote|thanks)\*?\{[^}]*\}/g, "")
    .replace(/\\[A-Za-z@]+\*?/g, " ")
    .replace(/\\./g, "")
    .replace(/[{}$]/g, "")
    .replace(/~/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Lower-cases and drops accents; punctuation and spacing stay where they were, so positions keep their meaning. */
export function foldText(text: string): string {
  return text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[łøæœßđðþıŀ]/g, (c) => LETTERS[c] ?? c);
}

// "3. ", "7.1. ", "3 " (numbered without a dot), "A. ", "A.1. ", "IV. ", "Appendix A. ", "Appendix A ", "Chapter 2 ".
// A bare letter or roman numeral needs its dot, or "A global row" would lose its article.
const NUMBER = /^(?:(?:appendix|chapter|part|section|anhang|apendice|anexo|annexe|capitulo|chapitre|kapitel)\s+(\d+|[a-z]|[ivxlc]+)((?:\.\d+)*)\.?|(\d+(?:\.\d+)*)\.?|([a-z](?:\.\d+)*)\.|([ivxlc]+)\.)(?=\s|$)\s*/;

/** A folded heading split into its section number ("7.1", "a", "iv", or null) and the title after it. */
interface HeadingParts {
  number: string | null;
  /** Chapter, Part, Appendix… written before the number, folded. */
  word: string | null;
  rest: string;
}

/** Splits the leading section number off a folded heading. */
function splitHeadingNumber(folded: string): HeadingParts {
  const text = folded.trimStart();
  const m = NUMBER.exec(text);
  if (!m) { return { number: null, word: null, rest: text }; }
  const number = m[1] !== undefined ? `${m[1]}${m[2] ?? ""}` : (m[3] ?? m[4] ?? m[5] ?? null);
  const word = m[1] !== undefined ? text.slice(0, text.indexOf(" ")) : null;
  return { number, word, rest: text.slice(m[0].length) };
}

/** Letters and digits only, with where each one ends in the source text. */
function compact(text: string): { chars: string; ends: number[] } {
  let chars = "";
  const ends: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (/[\p{L}\p{N}]/u.test(c)) { chars += c; ends.push(i + 1); }
  }
  return { chars, ends };
}

/** A title ready to be looked for: folded, number stripped, letters and digits only. */
export interface TitleKey {
  key: string;
  number: string | null;
}

export function deriveTitleKey(title: string): TitleKey {
  const parts = splitHeadingNumber(foldText(cleanTexTitle(title)));
  return { key: compact(parts.rest).chars, number: parts.number };
}

// What may follow a run-in heading's title on its line: its closing punctuation, then the paragraph.
const RUN_IN = /^[.:–—-]/;
// A contents line rather than the heading: the title then dot leaders and a page number.
const CONTENTS_TAIL = /^(?:[\s.·…]*\d+|[\s.·…]{3,})$/;
// Below this share of the title a line is too little to be its first half.
const MIN_FIRST_PART = 0.35;

/** How a heading line answered a title: matched on one line, on two (the title wraps), or not at all. */
export interface HeadingHit {
  lines: 1 | 2;
  /** The section number printed on the line, folded. */
  number: string | null;
}

/**
 * @param text the line's text; `next` the following line, for a title that wraps.
 * @returns the hit, or null when the line is not this title's heading. A line without a section number must hold the title
 *   alone (a trailing period allowed); a numbered one may run into its paragraph after a period or colon.
 */
export function matchHeadingLine(text: string, title: TitleKey, next?: string): HeadingHit | null {
  if (title.key.length === 0) { return null; }
  const one = matchOne(text, title);
  if (one) { return { lines: 1, number: one.number }; }
  if (next === undefined) { return null; }
  const parts = splitHeadingNumber(foldText(text));
  const head = compact(parts.rest).chars;
  if (head.length < title.key.length * MIN_FIRST_PART || !title.key.startsWith(head)) { return null; }
  const joined = /[-‐]\s*$/.test(text) ? `${text.replace(/[-‐]\s*$/, "")}${next.trimStart()}` : `${text} ${next}`;
  const two = matchOne(joined, title);
  return two ? { lines: 2, number: two.number } : null;
}

function matchOne(text: string, title: TitleKey): { number: string | null } | null {
  const parts = splitHeadingNumber(foldText(text));
  if (title.number !== null && parts.number !== null && title.number !== parts.number) { return null; }
  const { chars, ends } = compact(parts.rest);
  if (!chars.startsWith(title.key)) { return null; }
  const tail = parts.rest.slice(ends[title.key.length - 1] ?? 0).trim();
  if (tail === "" || tail === ".") { return { number: parts.number }; }
  if (parts.number === null || CONTENTS_TAIL.test(tail) || !RUN_IN.test(tail)) { return null; }
  return { number: parts.number };
}

const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "from", "in", "into", "of", "on", "or", "the", "to", "via", "with", "without"]);

/**
 * Softens a heading set in capitals ("CLOSED ŁOJASIEWICZ IDEALS") to title case; other text is returned as is.
 */
export function deriveDisplayTitle(text: string): string {
  const letters = text.replace(/[^\p{L}]/gu, "");
  const upper = letters.replace(/[^\p{Lu}]/gu, "");
  if (letters.length < 4 || upper.length < letters.length * 0.85) { return text; }
  return text.toLowerCase().replace(/[\p{L}][\p{L}'’-]*/gu, (word, at: number) =>
    at > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1));
}
