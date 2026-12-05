// Finds the paper glossary's terms and symbols in a joined text line, and picks the definition valid at a page.
import { conceptKey, type GlossaryTerm } from "../glossary/entry.js";

interface GlossaryMatch {
  readonly start: number;
  readonly end: number;
  /** The concept key of the matched entry (`conceptKey`); `definitionAt` picks its definition. */
  readonly key: string;
  /** False for a single Latin letter: hoverable, but marking every "x" of a page would be noise. */
  readonly underline: boolean;
}

/** Unicode forms of the Greek LaTeX commands; PDF fonts set some of them in either form. */
const GREEK: Readonly<Record<string, readonly string[]>> = {
  alpha: ["α"], beta: ["β"], gamma: ["γ"], delta: ["δ"], epsilon: ["ϵ", "ε"], varepsilon: ["ε"], zeta: ["ζ"], eta: ["η"],
  theta: ["θ"], vartheta: ["ϑ"], iota: ["ι"], kappa: ["κ"], lambda: ["λ"], mu: ["\u03BC", "\u00B5"], nu: ["ν"], xi: ["ξ"], pi: ["π"],
  varpi: ["ϖ"], rho: ["ρ"], varrho: ["ϱ"], sigma: ["σ"], varsigma: ["ς"], tau: ["τ"], upsilon: ["υ"], phi: ["ϕ", "φ"],
  varphi: ["φ"], chi: ["χ"], psi: ["ψ"], omega: ["ω"], Gamma: ["Γ"], Delta: ["Δ"], Theta: ["Θ"], Lambda: ["Λ"], Xi: ["Ξ"],
  Pi: ["Π"], Sigma: ["Σ"], Upsilon: ["Υ"], Phi: ["Φ"], Psi: ["Ψ"], Omega: ["\u03A9", "\u2126"],
};
const GREEK_CHARS = new Set(Object.values(GREEK).flat());

interface Pattern {
  readonly text: string;
  readonly key: string;
  readonly caseSensitive: boolean;
  /** A symbol token: one character, matched alone between non-letters. */
  readonly token: boolean;
  readonly underline: boolean;
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const patternCache = new WeakMap<readonly GlossaryTerm[], readonly Pattern[]>();

/** The Unicode characters a LaTeX symbol shows as, when it is a Greek letter or a single Latin letter. */
function symbolChars(symbol: string): { chars: readonly string[]; latin: boolean } {
  const bare = symbol.replace(/[{}\s$]/g, "");
  if (/^[A-Za-z]$/.test(bare)) { return { chars: [bare], latin: true }; }
  const command = /^\\([A-Za-z]+)$/.exec(bare)?.[1];
  if (command && GREEK[command]) { return { chars: GREEK[command], latin: false }; }
  if (GREEK_CHARS.has(bare)) { return { chars: [bare], latin: false }; }
  return { chars: [], latin: false };
}

function termPattern(text: string, key: string, abbreviation: boolean): Pattern | null {
  const trimmed = text.trim().replace(/\s+/g, " ");
  if (!trimmed) { return null; }
  if (!/\p{L}/u.test(trimmed)) {
    // A term with no letter is its symbol written out ("η").
    const { chars, latin } = symbolChars(trimmed);
    const char = chars[0];
    return char ? { text: char, key, caseSensitive: true, token: true, underline: !latin } : null;
  }
  const letters = trimmed.replace(/[^\p{L}]/gu, "").length;
  // The short form of an abbreviation entry, or any one-word spelling with inner capitals ("MoE"), is an abbreviation; its long form is not.
  const oneWord = !trimmed.includes(" ");
  const shortForm = oneWord && (abbreviation || /\p{Lu}.*\p{Lu}/u.test(trimmed));
  return { text: trimmed, key, caseSensitive: shortForm || letters < 4, token: false, underline: true };
}

function patternsOf(terms: readonly GlossaryTerm[]): readonly Pattern[] {
  const cached = patternCache.get(terms);
  if (cached) { return cached; }
  const patterns: Pattern[] = [];
  for (const entry of terms) {
    if (entry.hidden || !entry.definition.trim()) { continue; }
    const key = conceptKey(entry);
    const abbreviation = entry.kind === "abbreviation";
    for (const text of [entry.term, ...(entry.aliases ?? [])]) {
      const pattern = termPattern(text, key, abbreviation);
      if (pattern) { patterns.push(pattern); }
    }
    if (entry.symbol) {
      const { chars, latin } = symbolChars(entry.symbol);
      for (const char of chars) { patterns.push({ text: char, key, caseSensitive: true, token: true, underline: !latin }); }
    }
  }
  patternCache.set(terms, patterns);
  return patterns;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isBoundary(text: string, at: number): boolean {
  const char = text[at];
  return char === undefined || !LETTER_OR_DIGIT.test(char);
}

function findPattern(text: string, pattern: Pattern, out: GlossaryMatch[]): void {
  // Words may wrap across a space of any width; a case-insensitive term also takes its plural.
  const body = pattern.text.split(" ").map(escapeRegExp).join("\\s+");
  const plural = pattern.caseSensitive || pattern.token ? "" : "(?:e?s)?";
  const regex = new RegExp(`${body}${plural}`, pattern.caseSensitive ? "gu" : "giu");
  for (let m = regex.exec(text); m; m = regex.exec(text)) {
    const start = m.index;
    const end = start + m[0].length;
    if (m[0].length === 0) { regex.lastIndex++; continue; }
    if (isBoundary(text, start - 1) && isBoundary(text, end)) {
      out.push({ start, end, key: pattern.key, underline: pattern.underline });
    }
  }
}

/**
 * Finds whole-word occurrences of the glossary's terms, aliases and symbols in `text`; entries with an empty definition
 * and hidden ones never match. Terms of 4+ letters match in any case, abbreviations and shorter terms only as written.
 * A symbol matches as a standalone Greek letter, or a single Latin letter (underline false) the glossary defines.
 * @returns non-overlapping matches in text order; where two overlap the longer one wins.
 */
export function findGlossaryMatches(text: string, terms: readonly GlossaryTerm[]): readonly { readonly start: number; readonly end: number; readonly key: string; readonly underline: boolean }[] {
  const candidates: GlossaryMatch[] = [];
  for (const pattern of patternsOf(terms)) { findPattern(text, pattern, candidates); }
  candidates.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const taken: GlossaryMatch[] = [];
  for (const match of candidates) {
    if (!taken.some((t) => t.start < match.end && match.start < t.end)) { taken.push(match); }
  }
  return taken.sort((a, b) => a.start - b.start);
}

/**
 * Picks the definition valid at `page`: among the visible entries with concept key `key`, the one anchored on the
 * latest page at or before `page`; when none is anchored that early, the first in file order.
 */
export function definitionAt(terms: readonly GlossaryTerm[], key: string, page: number): GlossaryTerm | undefined {
  const entries = terms.filter((t) => !t.hidden && conceptKey(t) === key);
  let best: GlossaryTerm | undefined;
  for (const entry of entries) {
    const at = entry.anchor?.page;
    if (at === undefined || at > page) { continue; }
    if (!best || at > (best.anchor?.page ?? 0)) { best = entry; }
  }
  return best ?? entries[0];
}
