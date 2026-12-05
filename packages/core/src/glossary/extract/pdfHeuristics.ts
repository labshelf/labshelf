// Finds glossary candidates in per-page PDF text: Schwartz-Hearst abbreviations, definition patterns (English, some Portuguese) and Notation / Nomenclature sections. Pure and deterministic.
import { detectSections } from "../../ai/chunk.js";
import type { GlossaryCandidate } from "./candidate.js";

const MAX_TEXT = 300;
const MAX_SECTION_ENTRIES = 60;
const ABBREVIATION_CONFIDENCE = 0.9;
const NOTATION_CONFIDENCE = 0.85;

/** A candidate with where it was first seen, for ordering. */
interface Located {
  readonly candidate: GlossaryCandidate;
  readonly pageIndex: number;
  readonly offset: number;
}

interface Sentence {
  readonly text: string;
  readonly offset: number;
}

type Hit = { readonly candidate: GlossaryCandidate; readonly offset: number };

/**
 * Extracts glossary candidates from the flat text of each page.
 *
 * @returns Candidates in order of first appearance; duplicates (same kind, normalized term, page) keep the highest confidence.
 */
export function extractFromPages(pages: readonly { readonly page: number; readonly text: string }[]): import("./candidate.js").GlossaryCandidate[] {
  const found: Located[] = [];
  pages.forEach((entry, pageIndex) => {
    for (const sentence of splitSentences(entry.text)) {
      for (const hit of sentenceCandidates(sentence.text, entry.page)) {
        found.push({ candidate: hit.candidate, pageIndex, offset: sentence.offset + hit.offset });
      }
    }
    for (const hit of notationCandidates(entry.text, entry.page)) {
      found.push({ candidate: hit.candidate, pageIndex, offset: hit.offset });
    }
  });
  return dedupe(found);
}

// --- Ordering and duplicates ---

function dedupe(found: readonly Located[]): GlossaryCandidate[] {
  const ordered = [...found].sort((a, b) => a.pageIndex - b.pageIndex || a.offset - b.offset);
  const byKey = new Map<string, { index: number; candidate: GlossaryCandidate }>();
  const out: GlossaryCandidate[] = [];
  for (const item of ordered) {
    const c = item.candidate;
    const key = `${c.kind}\u0000${normalizeTerm(c.term)}\u0000${c.page ?? ""}`;
    const seen = byKey.get(key);
    if (!seen) {
      byKey.set(key, { index: out.length, candidate: c });
      out.push(c);
    } else if (c.confidence > seen.candidate.confidence) {
      out[seen.index] = c;
      seen.candidate = c;
    }
  }
  return out;
}

function normalizeTerm(term: string): string {
  return term.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

// --- Sentences ---

const NO_SPLIT_BEFORE_DOT = new Set("i.e e.g al fig figs eq eqs sec secs tab vs cf approx resp no dr mr ms prof ref refs ch vol pp".split(" "));
const SENTENCE_END = /[.!?]+(?=\s+[\p{Lu}\p{N}\p{Script=Greek}"“(\[]|\s*$)/gu;

function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  let lineStart = 0;
  for (const line of text.split("\n")) {
    splitLine(line, lineStart, out);
    lineStart += line.length + 1;
  }
  return out;
}

function splitLine(line: string, base: number, out: Sentence[]): void {
  let start = 0;
  for (const match of line.matchAll(SENTENCE_END)) {
    const at = match.index ?? 0;
    const lastWord = /(\S+)$/.exec(line.slice(start, at))?.[1] ?? "";
    if (match[0] === "." && isNonFinalDot(lastWord)) continue;
    const end = at + match[0].length;
    pushSentence(line.slice(start, end), base + start, out);
    start = end;
  }
  pushSentence(line.slice(start), base + start, out);
}

function isNonFinalDot(word: string): boolean {
  const bare = word.replace(/^[("“[]+/, "");
  return NO_SPLIT_BEFORE_DOT.has(bare.toLowerCase()) || /^\p{Lu}$/u.test(bare);
}

function pushSentence(raw: string, offset: number, out: Sentence[]): void {
  const text = raw.trim();
  if (!text) return;
  out.push({ text, offset: offset + raw.indexOf(text) });
}

function sentenceCandidates(sentence: string, page: number): Hit[] {
  const quote = clip(sentence);
  const body = sentence.replace(/[.!?]+$/, "");
  return [...abbreviations(body, quote, page), ...definitions(body, quote, page)];
}

// --- Abbreviations (Schwartz-Hearst) ---

function abbreviations(body: string, quote: string, page: number): Hit[] {
  const out: Hit[] = [];
  for (const match of body.matchAll(/\(([^()]+)\)/g)) {
    const at = match.index ?? 0;
    const inner = (match[1] ?? "").split(/[;,]/)[0]?.trim() ?? "";
    const before = body.slice(0, at).trimEnd();
    const pair = shortFormInside(inner, before) ?? shortFormBefore(inner, before);
    if (!pair) continue;
    const candidate: GlossaryCandidate = { kind: "abbreviation", term: pair.short, definition: pair.long, aliases: [pair.long], page, quote, confidence: ABBREVIATION_CONFIDENCE };
    out.push({ offset: pair.offset, candidate });
  }
  return out;
}

/** "long form (SF)". */
function shortFormInside(inner: string, before: string): { short: string; long: string; offset: number } | undefined {
  if (!isShortForm(inner) || inner.split(/\s+/).length > 2) return undefined;
  const words = before.split(/\s+/).filter(Boolean);
  const window = words.slice(-Math.min(inner.length + 5, 2 * inner.length)).join(" ");
  const long = bestLongForm(inner, window);
  if (!long) return undefined;
  return { short: inner, long, offset: Math.max(0, before.length - long.length) };
}

/** "SF (long form)". */
function shortFormBefore(inner: string, before: string): { short: string; long: string; offset: number } | undefined {
  const lastWord = /(\S+)$/.exec(before)?.[1] ?? "";
  const short = lastWord.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  if (!isShortForm(short) || inner.length <= short.length || inner.split(/\s+/).length < 2) return undefined;
  const long = bestLongForm(short, inner);
  if (!long) return undefined;
  return { short, long, offset: before.length - lastWord.length };
}

function isShortForm(text: string): boolean {
  const shaped = /^[\p{L}\p{N}]/u.test(text) && /\p{Lu}/u.test(text) && !/^\p{Lu}\p{Ll}+$/u.test(text);
  return shaped && text.length >= 2 && text.length <= 10;
}

/** Matches the short form's characters right to left; its first character must start a word. */
function bestLongForm(short: string, candidate: string): string | undefined {
  let l = candidate.length - 1;
  for (let s = short.length - 1; s >= 0; s -= 1) {
    const c = (short[s] ?? "").toLowerCase();
    if (!/[\p{L}\p{N}]/u.test(c)) continue;
    while (l >= 0 && ((candidate[l] ?? "").toLowerCase() !== c || (s === 0 && l > 0 && /[\p{L}\p{N}]/u.test(candidate[l - 1] ?? "")))) {
      l -= 1;
    }
    if (l < 0) return undefined;
    l -= 1;
  }
  const start = candidate.lastIndexOf(" ", l) + 1;
  const long = candidate.slice(start).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, "").trim();
  if (!long || long.length <= short.length || long.toLowerCase() === short.toLowerCase()) return undefined;
  return long;
}

// --- Definition patterns ---

type PatternKind = "lead" | "trailing" | "callAs";

interface DefinitionPattern {
  readonly re: RegExp;
  readonly confidence: number;
  /** lead: X is captured directly; trailing: X is the noun phrase before the match; callAs: group 1 is Y, group 2 is X. */
  readonly kind: PatternKind;
  /** X must be a single symbol token. */
  readonly symbolOnly?: boolean;
}

const X_WORDS = String.raw`(\S+(?:\s+\S+){0,4}?)`;
const DEFINITION_PATTERNS: readonly DefinitionPattern[] = [
  { re: /\s+(?:is|are)\s+defined\s+as\s+(.+)$/iu, confidence: 0.8, kind: "trailing" },
  { re: /\s+(?:é|são)\s+definid[oa]s?\s+como\s+(.+)$/iu, confidence: 0.8, kind: "trailing" },
  { re: /(?:^|\s)we\s+(?:call|denote|refer\s+to|term|name)\s+(.+?)\s+as\s+([^,;]+)$/iu, confidence: 0.75, kind: "callAs" },
  { re: new RegExp(String.raw`(?:^|\s)let\s+${X_WORDS}\s+(?:be|denote)\s+(.+)$`, "iu"), confidence: 0.75, kind: "lead" },
  { re: new RegExp(String.raw`(?:^|\s)where\s+${X_WORDS}\s+(?:is|denotes|represents)\s+(.+)$`, "iu"), confidence: 0.7, kind: "lead" },
  { re: /(?:^|\s)seja\s+(\S+)\s+(.+)$/iu, confidence: 0.7, kind: "lead", symbolOnly: true },
  { re: new RegExp(String.raw`(?:^|\s)onde\s+${X_WORDS}\s+(?:é|denota|representa)\s+(.+)$`, "iu"), confidence: 0.7, kind: "lead" },
  { re: /,\s+i\.\s?e\.,?\s+([^,;]+)/iu, confidence: 0.6, kind: "trailing" },
];

const words = (list: string): ReadonlySet<string> => new Set(list.split(" "));
const DETERMINERS = words("the a an this that these those our its their some any each o os as um uma uns umas este esta esse essa nosso nossa");
const PRONOUNS = words("it we us they he she which there here what one ele ela isso isto que");
const NP_BREAKS = words(
  "at in on for with by from to of that which who whose when where used over between across and or is are as than into per que em para com no na nos nas pelo pela e ou é onde entre sobre",
);

const GREEK: Readonly<Record<string, string>> = {
  α: "alpha", β: "beta", γ: "gamma", δ: "delta", ε: "epsilon", ϵ: "epsilon", ζ: "zeta", η: "eta", θ: "theta", ϑ: "vartheta",
  ι: "iota", κ: "kappa", λ: "lambda", μ: "mu", ν: "nu", ξ: "xi", ο: "o", π: "pi", ρ: "rho", σ: "sigma", ς: "varsigma",
  τ: "tau", υ: "upsilon", φ: "phi", ϕ: "phi", χ: "chi", ψ: "psi", ω: "omega",
  Γ: "Gamma", Δ: "Delta", Θ: "Theta", Λ: "Lambda", Ξ: "Xi", Π: "Pi", Σ: "Sigma", Υ: "Upsilon", Φ: "Phi", Ψ: "Psi", Ω: "Omega",
};
const SYMBOL_TOKEN = /^(?:[Α-Ωα-ωϑϕϵ]|[A-Za-z])(?:\d|_\{?[\p{L}\p{N}]+\}?|\^\{?[\p{L}\p{N}]+\}?|['′])*$/u;

function definitions(body: string, quote: string, page: number): Hit[] {
  const out: Hit[] = [];
  const seen = new Set<string>();
  for (const pattern of DEFINITION_PATTERNS) {
    const match = pattern.re.exec(body);
    if (!match) continue;
    const parts = definitionParts(pattern, match, body);
    if (!parts || seen.has(parts.x)) continue;
    const candidate = toDefinitionCandidate(parts.x, parts.y, pattern, quote, page);
    if (!candidate) continue;
    seen.add(parts.x);
    out.push({ candidate, offset: parts.offset });
  }
  return out;
}

function definitionParts(pattern: DefinitionPattern, match: RegExpExecArray, body: string): { x: string; y: string; offset: number } | undefined {
  const at = match.index;
  if (pattern.kind === "trailing") {
    const x = trailingPhrase(body.slice(0, at));
    return x ? { x, y: match[1] ?? "", offset: at - x.length } : undefined;
  }
  if (pattern.kind === "callAs") {
    const x = stripDeterminer(cleanPhrase(match[2] ?? ""));
    return { x, y: match[1] ?? "", offset: at };
  }
  return { x: cleanPhrase(match[1] ?? ""), y: match[2] ?? "", offset: at };
}

function toDefinitionCandidate(rawX: string, rawY: string, pattern: DefinitionPattern, quote: string, page: number): GlossaryCandidate | undefined {
  const definition = clip(cleanPhrase(rawY));
  if (!rawX || !definition) return undefined;
  if (SYMBOL_TOKEN.test(rawX)) {
    const term = headNounPhrase(definition);
    if (!term) return undefined;
    return { kind: "symbol", term, symbol: toLatex(rawX), definition, page, quote, confidence: pattern.confidence };
  }
  if (pattern.symbolOnly || !isTermPhrase(rawX)) return undefined;
  return { kind: "term", term: rawX, definition, page, quote, confidence: pattern.confidence };
}

function isTermPhrase(x: string): boolean {
  const words = x.split(/\s+/);
  const first = (words[0] ?? "").toLowerCase();
  return words.length <= 5 && !DETERMINERS.has(first) && !PRONOUNS.has(first) && /\p{L}/u.test(x) && !/[()[\]{}=]/.test(x);
}

/** The noun phrase right before a marker: up to 5 words, stopping at punctuation or a function word. */
function trailingPhrase(text: string): string {
  const words = text.trimEnd().split(/\s+/);
  const taken: string[] = [];
  for (let i = words.length - 1; i >= 0 && taken.length < 5; i -= 1) {
    const word = words[i] ?? "";
    const lower = word.toLowerCase();
    if (!word || /[,;:.()]$/.test(word) || DETERMINERS.has(lower) || PRONOUNS.has(lower) || NP_BREAKS.has(lower)) break;
    taken.unshift(word);
  }
  return cleanPhrase(taken.join(" "));
}

/** The head noun phrase of a description: determiners dropped, cut at the first preposition or clause word, at most 6 words. */
function headNounPhrase(text: string): string {
  const words = stripDeterminer(text).split(/\s+/);
  const taken: string[] = [];
  for (const word of words) {
    if (taken.length >= 6 || NP_BREAKS.has(word.toLowerCase())) break;
    const bare = word.replace(/[,;:.]+$/, "");
    if (bare) taken.push(bare);
    if (bare !== word) break;
  }
  return taken.join(" ");
}

function stripDeterminer(text: string): string {
  const words = text.trim().split(/\s+/);
  while (words.length > 1 && DETERMINERS.has((words[0] ?? "").toLowerCase())) words.shift();
  return words.join(" ");
}

function cleanPhrase(text: string): string {
  return text.replace(/\s+/g, " ").replace(/^[\s,;:"“”'(]+|[\s,;:"“”')]+$/g, "").trim();
}

function toLatex(symbol: string): string {
  return [...symbol].map((ch) => (GREEK[ch] ? `\\${GREEK[ch]}` : ch)).join("");
}

function clip(text: string): string {
  return text.length <= MAX_TEXT ? text : text.slice(0, MAX_TEXT).trimEnd();
}

// --- Notation sections ---

const NOTATION_HEADINGS = String.raw`(?:Notation|Nomenclature|List of symbols|List of abbreviations|Notação|Lista de símbolos)`;
const NOTATION_LINE = new RegExp(String.raw`^(?:\d{1,2}(?:\.\d{1,2}){0,2}\.?\s+)?${NOTATION_HEADINGS}\s*:?$`, "iu");
const NOTATION_INLINE = new RegExp(String.raw`(?:^|[\s.])(?:\d{1,2}(?:\.\d{1,2}){0,2}\.?\s+)?${NOTATION_HEADINGS}:?\s+`, "gu");
const ENTRY_WITH_SEPARATOR = /^(\S{1,15}?)\s*(?:[—–:]|-{1,2})\s+(\S.*)$/u;
const ENTRY_BARE = /^(\S{1,15})\s+(\S.*)$/u;
const FLAT_SEPARATOR_START = /(?:^|\s)([^\s—–:]{1,12})\s*(?:[—–:]|\s-{1,2})\s+/gu;
const FLAT_CAPITAL_START = /(?:^|\s)((?:[Α-Ωα-ωϑϕϵ]|[A-Za-z])(?:\d|_\{?[\p{L}\p{N}]+\}?|\^\{?[\p{L}\p{N}]+\}?|['′])*)\s+(?=\p{Lu}\p{Ll})/gu;
const FLAT_SECTION_END = /\s\d{1,2}(?:\.\d{1,2}){0,2}\.?\s+\p{Lu}\p{Ll}{2,}/u;

function notationCandidates(text: string, page: number): Hit[] {
  const lines = text.split("\n");
  const out: Hit[] = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (NOTATION_LINE.test(line.trim())) {
      out.push(...lineSection(lines, i + 1, offset + line.length + 1, page));
    } else {
      out.push(...flatSections(line, offset, page));
    }
    offset += line.length + 1;
  }
  return out;
}

function lineSection(lines: readonly string[], from: number, startOffset: number, page: number): Hit[] {
  const out: Hit[] = [];
  let offset = startOffset;
  for (let i = from; i < lines.length && i < from + MAX_SECTION_ENTRIES; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (isHeadingLine(trimmed)) break;
    const match = ENTRY_WITH_SEPARATOR.exec(trimmed) ?? ENTRY_BARE.exec(trimmed);
    const candidate = match ? notationCandidate(match[1] ?? "", match[2] ?? "", trimmed, page) : undefined;
    if (candidate) out.push({ candidate, offset: offset + line.indexOf(trimmed) });
    offset += line.length + 1;
  }
  return out;
}

function isHeadingLine(line: string): boolean {
  return NOTATION_LINE.test(line) || detectSections([{ page: 0, text: line }]).length > 0;
}

/** A notation section inside a line of flat text: entries start at each "<symbol> <separator>" or "<symbol> <Capitalised>". */
function flatSections(line: string, lineOffset: number, page: number): Hit[] {
  const out: Hit[] = [];
  for (const heading of line.matchAll(NOTATION_INLINE)) {
    const start = (heading.index ?? 0) + heading[0].length;
    const rest = line.slice(start);
    const endMatch = FLAT_SECTION_END.exec(rest);
    const section = endMatch ? rest.slice(0, endMatch.index) : rest;
    for (const entry of flatEntries(section)) {
      const candidate = notationCandidate(entry.symbol, entry.description, entry.text, page);
      if (candidate) out.push({ candidate, offset: lineOffset + start + entry.offset });
    }
  }
  return out;
}

function flatEntries(section: string): { symbol: string; description: string; text: string; offset: number }[] {
  const starts = entryStarts(section, FLAT_SEPARATOR_START);
  const chosen = starts[0]?.at === 0 ? starts : entryStarts(section, FLAT_CAPITAL_START);
  if (chosen[0]?.at !== 0) return [];
  return chosen.slice(0, MAX_SECTION_ENTRIES).map((start, i) => {
    const end = chosen[i + 1]?.at ?? section.length;
    const raw = section.slice(start.descriptionAt, end);
    const description = raw.split(/(?<=[.!?])\s+(?=\p{Lu})/u)[0] ?? raw;
    const text = section.slice(start.at, start.descriptionAt + description.length).trim();
    return { symbol: start.symbol, description, text, offset: start.at };
  });
}

function entryStarts(section: string, re: RegExp): { at: number; symbol: string; descriptionAt: number }[] {
  const out: { at: number; symbol: string; descriptionAt: number }[] = [];
  for (const match of section.matchAll(re)) {
    const index = match.index ?? 0;
    const symbol = match[1] ?? "";
    out.push({ at: index + match[0].indexOf(symbol), symbol, descriptionAt: index + match[0].length });
  }
  return out;
}

function notationCandidate(rawSymbol: string, rawDescription: string, line: string, page: number): GlossaryCandidate | undefined {
  const token = rawSymbol.replace(/[,;:]+$/, "");
  const definition = clip(cleanPhrase(rawDescription).replace(/[.;]+$/, ""));
  if (!token || !definition || !/\p{L}/u.test(definition)) return undefined;
  const quote = clip(line);
  if (/^\p{Lu}[\p{L}\p{N}-]{1,9}$/u.test(token) && (token.match(/\p{Lu}/gu) ?? []).length >= 2) {
    return { kind: "abbreviation", term: token, definition, aliases: [definition], page, quote, confidence: NOTATION_CONFIDENCE };
  }
  const term = headNounPhrase(definition) || definition;
  return { kind: "symbol", term, symbol: toLatex(token), definition, page, quote, confidence: NOTATION_CONFIDENCE };
}
