// Turns the glossary facts of a paper's LaTeX source into glossary candidates, placed on the PDF page whose text holds the definition.
import type { SourceGlossaryFacts } from "../../paperSource/glossaryFacts.js";
import { plainWords } from "../../paperSource/plainText.js";
import type { GlossaryCandidate } from "./candidate.js";

type Fact = SourceGlossaryFacts["entries"][number];
type Macro = SourceGlossaryFacts["macros"][number];

const CONFIDENCE: Record<Fact["kind"], number> = { nomenclature: 0.95, acronym: 0.95, glossaryentry: 0.95, where: 0.8, let: 0.8, formula: 0.5 };
/** How many leading words of a definition locate it on a page. */
const LOCATE_WORDS = 5;
/** Characters of page text kept around the located definition as the quote. */
const QUOTE_CONTEXT = 80;
const MAX_TERM_CHARS = 80;

const normalized = (text: string): string => plainWords(text).join(" ").toLowerCase();

/** The page whose text holds the definition's first words, with the matching passage; undefined when none does. */
function locate(definition: string, pages: readonly { readonly page: number; readonly text: string }[]): { page: number; quote: string } | undefined {
  const words = plainWords(definition).slice(0, LOCATE_WORDS);
  if (words.length === 0) { return undefined; }
  const needle = words.join(" ").toLowerCase();
  for (const { page, text } of pages) {
    const haystack = normalized(text);
    const at = haystack.indexOf(needle);
    if (at < 0 || !/^(?:\s|$)/.test(haystack.slice(at + needle.length)) || (at > 0 && haystack[at - 1] !== " ")) { continue; }
    return { page, quote: haystack.slice(Math.max(0, at - QUOTE_CONTEXT), at + needle.length + QUOTE_CONTEXT).trim() };
  }
  return undefined;
}

/** A short name for a symbol: its definition without a leading article, up to the first clause break. */
function termOf(definition: string): string {
  const head = definition.replace(/^(?:the|a|an)\s+/i, "").split(/[,;(]/)[0]!.trim();
  return (head || definition).slice(0, MAX_TERM_CHARS).trim();
}

/** The bodies of the macros a symbol uses (`\R` → `\mathbb{R}`). */
function expansions(symbol: string | undefined, macros: readonly Macro[]): string[] {
  if (!symbol) { return []; }
  return macros.filter((macro) => new RegExp(`\\\\${macro.name}(?![A-Za-z])`).test(symbol)).map((macro) => macro.body);
}

/** The text a fact stands for in the source, the quote when no page holds it. */
function sourceQuote(fact: Fact): string {
  const head = fact.kind === "acronym" ? fact.term : fact.symbol !== undefined ? `$${fact.symbol}$` : fact.term;
  return head ? `${head}: ${fact.definition}` : fact.definition;
}

function toCandidate(fact: Fact, macros: readonly Macro[], pages: readonly { readonly page: number; readonly text: string }[]): GlossaryCandidate | undefined {
  if (!fact.definition) { return undefined; }
  const found = locate(fact.definition, pages);
  const aliases = [...new Set([...expansions(fact.symbol, macros), ...(fact.kind === "acronym" ? [fact.definition] : [])])];
  const base = { definition: fact.definition, quote: found?.quote ?? sourceQuote(fact), confidence: CONFIDENCE[fact.kind], ...(found ? { page: found.page } : {}), ...(aliases.length > 0 ? { aliases } : {}) };
  if (fact.kind === "acronym") { return fact.term ? { kind: "abbreviation", term: fact.term, ...base } : undefined; }
  if (fact.kind === "glossaryentry" && fact.term) { return { kind: "term", term: fact.term, ...(fact.symbol ? { symbol: fact.symbol } : {}), ...base }; }
  if (!fact.symbol) { return undefined; }
  return { kind: "symbol", term: fact.term ?? termOf(fact.definition), symbol: fact.symbol, ...base };
}

/** The candidates of a paper's source facts, in fact order; macros only add expansions to the entries that use them. */
export function sourceCandidates(facts: SourceGlossaryFacts, pages: readonly { readonly page: number; readonly text: string }[]): GlossaryCandidate[] {
  return facts.entries.flatMap((fact) => {
    const candidate = toCandidate(fact, facts.macros, pages);
    return candidate ? [candidate] : [];
  });
}
