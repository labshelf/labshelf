// Finds numeric, alphabetic-key, author–year, figure/table/equation and statement references in running text without PDF link annotations.
// PLATFORM: OCR text arrives one word per text run, so detection works on a visual line re-joined from its runs.
import { normalizeText } from "../library/index.js";
import { findStatementReferences, type StatementReference } from "./statementReferences.js";

export type FloatKind = "figure" | "table" | "equation";

export type InTextReference =
  | { kind: "numeric"; start: number; end: number; numbers: number[] }
  | { kind: "authorYear"; start: number; end: number; surname: string; coauthors: string[]; years: string[] }
  | { kind: "float"; start: number; end: number; floatKind: FloatKind; label: string }
  /** Alphabetic citation keys (bibtex alpha, amsrefs): "[Zen26]", "[Bäc09; Wei19]", "[Ste23, Lemma 4.0.27]". */
  | { kind: "key"; start: number; end: number; keys: string[] }
  | StatementReference;

/* ── re-joining a visual line ─────────────────────────────────── */

export interface LinePart {
  text: string;
  left: number;
  right: number;
  height: number;
}

export interface JoinedLine {
  text: string;
  /** Offset of each part inside `text`. */
  starts: number[];
}

/**
 * Concatenates the text runs of one visual line (already sorted left to right). A space is inserted only across a real
 * horizontal gap, so a born-digital run split mid-word stays one word while OCR's per-word runs become a sentence again.
 * @returns the joined text and where each part starts in it.
 */
export function joinLineParts(parts: readonly LinePart[]): JoinedLine {
  let text = "";
  const starts: number[] = [];
  let prev: LinePart | null = null;
  for (const part of parts) {
    if (prev) {
      const gap = part.left - prev.right;
      const needsSpace = gap > Math.max(prev.height, part.height) * 0.12 && !/\s$/.test(text) && !/^\s/.test(part.text);
      if (needsSpace) { text += " "; }
    }
    starts.push(text.length);
    text += part.text;
    prev = part;
  }
  return { text, starts };
}

/* ── numeric citations ────────────────────────────────────────── */

// OCR routinely reads 1 as l / I / | and 0 as O / o inside a bracketed number.
const NUM = "[0-9lI|Oo]{1,3}";
const BRACKET = new RegExp(`\\[\\s*(${NUM}(?:\\s*[-–—,;]\\s*${NUM})*)\\s*\\]`, "g");
const MAX_RANGE = 50;
// "[12, Thm. 3]", "[3, p. 5]", "[4, Chapter 2]": a locator after the numbers is a word or "p."/"§" that leads to a number.
const BRACKET_LOCATOR = new RegExp(
  `\\[\\s*(${NUM}(?:\\s*[-–—,;]\\s*${NUM})*)\\s*,\\s*(?:pp?\\.|§|\\p{L}{2,}\\.?)\\s*[\\dIVXivx§][^\\[\\]]{0,80}\\]`,
  "gu",
);

function ocrNumber(token: string): number | null {
  const t = token.trim();
  if (!/^[0-9lI|Oo]{1,3}$/.test(t)) { return null; }
  // A token with no real digit is only trusted when it is a lone "1" look-alike, e.g. "[l]".
  if (!/\d/.test(t) && !/^[lI|]$/.test(t)) { return null; }
  const n = Number(t.replace(/[lI|]/g, "1").replace(/[Oo]/g, "0"));
  return Number.isInteger(n) && n > 0 ? n : null;
}

function expandNumbers(body: string): number[] {
  const out: number[] = [];
  for (const part of body.split(/[,;]/)) {
    const range = part.split(/[-–—]/);
    if (range.length === 2) {
      const a = ocrNumber(range[0]!);
      const b = ocrNumber(range[1]!);
      if (a !== null && b !== null && b >= a && b - a <= MAX_RANGE) {
        for (let n = a; n <= b; n++) { out.push(n); }
      }
      continue;
    }
    const n = ocrNumber(part);
    if (n !== null) { out.push(n); }
  }
  return [...new Set(out)];
}

/* ── alphabetic-key citations ─────────────────────────────────── */

// PLATFORM: pdf.js extracts an accented letter of a TeX font as a spacing accent beside its base letter, so "Bäc09"
// reads "B¨ac09" and "Trè67" reads "Tr`e67". The accent is dropped (with any space the line join put around it).
const SPACING_ACCENTS = /\s*[\u00a8\u00b4`\u02c6\u02dc\u00b8\u02c7\u02d8\u02d9\u00af\u02da\u02dd]\s*/gu;
// "Zen26", "AB+19", "vdW05", "Zen26a": letters, then a two- or four-digit year, then an optional disambiguating letter.
const KEY_SHAPE = /^\p{L}[\p{L}+'’-]{0,9}(?:\d{2}|\d{4})[a-z]?$/u;
// A digit-less key such as "[Stacks]" or "[EGA]"; only trusted as the first key of a bracket.
const WORD_KEY = /^\p{Lu}\p{L}{2,15}$/u;
const ANY_BRACKET = /\[([^[\]]{1,160})\]/g;

/**
 * @returns a citation key without spacing accents or diacritics, e.g. "B¨ac09" → "Bac09".
 */
function stripKeyAccents(key: string): string {
  return key.replace(SPACING_ACCENTS, "").normalize("NFD").replace(/\p{M}+/gu, "").trim();
}

/**
 * @returns the form two citation keys are compared in: accents dropped, lower case ("B¨ac09", "Bäc09" → "bac09").
 */
export function foldCitationKey(key: string): string {
  return normalizeText(stripKeyAccents(key)).replace(/\s+/g, "");
}

/**
 * @returns true when a token has the shape of an alphabetic citation key; `first` also admits a word key like "Stacks".
 */
export function isCitationKey(token: string, first = false): boolean {
  const t = stripKeyAccents(token);
  return KEY_SHAPE.test(t) || (first && WORD_KEY.test(t));
}

// The keys of a bracket: the first part must be a key; later parts that are not keys are locators ("Lemma 4.0.27", "pp. 161–162").
function bracketKeys(body: string): string[] {
  const parts = body.split(/[,;]/).map((p) => p.trim());
  if (!isCitationKey(parts[0] ?? "", true)) { return []; }
  const keys = [stripKeyAccents(parts[0]!)];
  for (const part of parts.slice(1)) {
    if (isCitationKey(part)) { keys.push(stripKeyAccents(part)); }
  }
  return [...new Set(keys)];
}

/* ── author–year citations ────────────────────────────────────── */

const YEAR = "(?:1[5-9]\\d{2}|20\\d{2})[a-z]?";
const YEAR_RE = new RegExp(`\\b${YEAR}\\b`, "g");
const NAME = "\\p{Lu}[\\p{L}'’\\-]+";
const NAME_RE = new RegExp(NAME, "gu");
const PAREN = /\(([^()]{3,200})\)/g;
// "Silva (2020)", "Silva et al. (2020, 2021)", "Silva and Costa (2020)", "Silva e Costa (2020, p. 12)"
const NARRATIVE = new RegExp(
  `(${NAME})((?:\\s+(?:et\\s+al\\.?|e\\s+cols?\\.?|and\\s+${NAME}|&\\s+${NAME}|e\\s+${NAME}|y\\s+${NAME}|und\\s+${NAME}))?)` +
  `\\s*\\((${YEAR}(?:\\s*[,;e&]\\s*${YEAR})*)(?:\\s*[,:]\\s*[^()]{0,24})?\\)`,
  "gu",
);

// Capitalised words that open a parenthetical but are not authors.
const NOT_AUTHORS = new Set([
  "fig", "figs", "figure", "figures", "figura", "figuras", "table", "tables", "tabela", "tabelas", "tab", "quadro",
  "grafico", "chart", "eq", "eqs", "equation", "equations", "equacao", "section", "sections", "secao", "chapter", "capitulo",
  "appendix", "apendice", "anexo", "see", "ver", "veja", "in", "em", "from", "de", "and", "the", "cf", "apud", "ibid",
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
  "copyright", "received", "accepted", "published", "vol", "volume", "no", "pp",
]);

function authorNames(chunk: string): string[] {
  const names: string[] = [];
  for (const m of chunk.matchAll(NAME_RE)) {
    const folded = normalizeText(m[0]);
    if (folded.length >= 2 && !NOT_AUTHORS.has(folded)) { names.push(m[0]); }
  }
  return names;
}

function parentheticalRefs(text: string): InTextReference[] {
  const refs: InTextReference[] = [];
  for (const m of text.matchAll(PAREN)) {
    const inner = m[1]!;
    if (!YEAR_RE.test(inner)) { YEAR_RE.lastIndex = 0; continue; }
    YEAR_RE.lastIndex = 0;
    const base = m.index + 1;
    // ";" separates citations — except in ABNT, where it separates the authors of ONE citation: "(SILVA; COSTA, 2020)".
    // So a piece with no year is glued to the following pieces until a year closes the citation.
    let cursor = 0;
    let open: { start: number; text: string } | null = null;
    for (const piece of inner.split(/(;|\bapud\b)/)) {
      const start = cursor;
      cursor += piece.length;
      // Separators are kept verbatim inside a pending chunk so character offsets stay exact ("apud" is lower case, never a name).
      if (piece === ";" || piece === "apud") { if (open) { open.text += piece; } continue; }
      const chunk: { start: number; text: string } = open ? { start: open.start, text: open.text + piece } : { start, text: piece };
      const years = [...chunk.text.matchAll(YEAR_RE)].map((y) => y[0]);
      if (years.length === 0) { open = chunk; continue; }
      open = null;
      // Authors are what precedes the first year.
      const names = authorNames(chunk.text.slice(0, chunk.text.search(YEAR_RE)));
      YEAR_RE.lastIndex = 0;
      if (names.length === 0) { continue; }
      const lead = chunk.text.length - chunk.text.trimStart().length;
      refs.push({
        kind: "authorYear",
        start: base + chunk.start + lead,
        end: base + chunk.start + chunk.text.trimEnd().length,
        surname: names[0]!,
        coauthors: names.slice(1),
        years,
      });
    }
  }
  return refs;
}

function narrativeRefs(text: string): InTextReference[] {
  const refs: InTextReference[] = [];
  for (const m of text.matchAll(NARRATIVE)) {
    const surname = m[1]!;
    if (NOT_AUTHORS.has(normalizeText(surname))) { continue; }
    const years = [...m[3]!.matchAll(YEAR_RE)].map((y) => y[0]);
    if (years.length === 0) { continue; }
    refs.push({
      kind: "authorYear",
      start: m.index,
      end: m.index + m[0].length,
      surname,
      coauthors: authorNames(m[2] ?? ""),
      years,
    });
  }
  return refs;
}

/* ── figure / table / equation references ─────────────────────── */

/** A float's number as printed: "3", "3a", or numbered within its section ("1.1", "6.2b"). Shared with captions.ts so both sides read the same label. */
export const FLOAT_LABEL = "\\d{1,3}(?:\\.\\d{1,3})*[a-z]?";
/** "Fig", "Figure", "Figura" — and what OCR makes of a small-caps "FIG.": "F1G", "FlG", "Fi1G". Shared with captions.ts. */
export const FIGURE_WORD = "F[i1l|]{1,2}g(?:ure|ura)?s?";

// Case-insensitive: Portuguese and Spanish running text writes "figura 3" / "tabela 2" in lower case.
const FLOAT = new RegExp(
  `\\b(${FIGURE_WORD}|Tab(?:le|ela|la)?s?|Quadros?|Cuadros?|Gr[áa]ficos?|Charts?|Eq(?:uation|ua[çc][ãa]o|ua[çc][õo]es|uaci[óo]n)?s?)\\s*\\.?\\s*\\(?\\s*(${FLOAT_LABEL})\\s*\\)?`,
  "giu",
);

/**
 * @returns the kind of float a label word ("Fig.", "Tabela", "Eq") denotes.
 */
export function deriveFloatKind(word: string): FloatKind {
  const w = normalizeText(word);
  if (w.startsWith("tab") || w.startsWith("quadro") || w.startsWith("cuadro")) { return "table"; }
  if (w.startsWith("eq")) { return "equation"; }
  return "figure";
}

/* ── public API ───────────────────────────────────────────────── */

/**
 * @returns every reference found in a line of text, with its character range.
 */
export function findInTextReferences(text: string): InTextReference[] {
  const refs: InTextReference[] = [];
  for (const m of [...text.matchAll(BRACKET), ...text.matchAll(BRACKET_LOCATOR)]) {
    const numbers = expandNumbers(m[1] ?? "");
    if (numbers.length > 0) { refs.push({ kind: "numeric", start: m.index, end: m.index + m[0].length, numbers }); }
  }
  for (const m of text.matchAll(ANY_BRACKET)) {
    const keys = bracketKeys(m[1]!);
    if (keys.length > 0) { refs.push({ kind: "key", start: m.index, end: m.index + m[0].length, keys }); }
  }
  // Statement words inside a citation bracket ("[Ste23, Proposition 4.0.2]") name a statement of the cited work.
  refs.push(...findStatementReferences(text, refs.map((r) => [r.start, r.end] as const)));
  for (const m of text.matchAll(FLOAT)) {
    refs.push({ kind: "float", start: m.index, end: m.index + m[0].length, floatKind: deriveFloatKind(m[1]!), label: m[2]!.toLowerCase() });
  }
  refs.push(...narrativeRefs(text), ...parentheticalRefs(text));
  return refs;
}

/**
 * @returns the narrowest reference covering a character offset, or null.
 */
export function findReferenceAtOffset(refs: readonly InTextReference[], offset: number): InTextReference | null {
  let best: InTextReference | null = null;
  for (const ref of refs) {
    if (offset < ref.start || offset >= ref.end) { continue; }
    if (!best || ref.end - ref.start < best.end - best.start) { best = ref; }
  }
  return best;
}
