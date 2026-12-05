// Declares one glossary entry and a glossary file, shared by paper, project and Space glossaries, and the concept key that tells two entries mean the same thing.
// CONTRACT: documents/contracts/spaces.md#layout
import type { UnknownFields } from "../spaces/space.js";

export const GLOSSARY_KINDS = ["term", "symbol", "abbreviation"] as const;
/** Missing in the file reads as "term". */
export type GlossaryKind = (typeof GLOSSARY_KINDS)[number];

export const GLOSSARY_ORIGINS = ["auto", "ai", "user"] as const;
/** Missing in the file reads as "user", so every older entry is the user's own. */
export type GlossaryOrigin = (typeof GLOSSARY_ORIGINS)[number];

/** The entry fields an inherited copy changed by hand, so a refresh of the source leaves them alone. */
export const GLOSSARY_OVERRIDABLE = ["term", "symbol", "definition"] as const;
export type GlossaryOverridable = (typeof GLOSSARY_OVERRIDABLE)[number];

/** Where in the paper the entry was found. */
export interface GlossaryAnchor {
  readonly page?: number;
  readonly quote?: string;
}

export interface GlossarySource {
  readonly paperId: string;
  readonly page?: number;
  /** The id of the entry this one was copied from, in the source paper's glossary. */
  readonly termId?: string;
  readonly extra: UnknownFields;
}

export interface GlossaryTerm {
  readonly id: string;
  readonly term: string;
  /** LaTeX. */
  readonly symbol?: string;
  /** Missing reads as "term". */
  readonly kind?: GlossaryKind;
  /** May be empty. */
  readonly definition: string;
  readonly aliases?: readonly string[];
  /** Missing reads as "user". */
  readonly origin?: GlossaryOrigin;
  /** 0 to 1. */
  readonly confidence?: number;
  readonly anchor?: GlossaryAnchor;
  readonly source?: GlossarySource;
  readonly overridden?: readonly GlossaryOverridable[];
  readonly hidden?: true;
  readonly edited?: true;
  readonly extra: UnknownFields;
}

/** What last generated the automatic entries of a paper glossary. */
export interface GlossaryGenerated {
  /** The heuristics version that ran. */
  readonly heuristics: number;
  readonly contentHash?: string;
  readonly ai?: { readonly provider: string; readonly model: string; readonly at: string };
}

export interface Glossary {
  readonly terms: readonly GlossaryTerm[];
  /** Terms this version cannot read, kept unchanged so a write puts them back after the valid terms. */
  readonly invalidTerms: readonly unknown[];
  readonly generated?: GlossaryGenerated;
  readonly extra: UnknownFields;
}

export interface GlossaryReadResult {
  readonly glossary: Glossary;
  readonly warnings: readonly string[];
  /** Set when the file must not be written: a higher version, or content that could not be parsed. */
  readonly readOnlyReason?: string;
}

const SURROUNDING_PUNCTUATION = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu;

/** The form two spellings of one term share: NFKC, lower case, single spaces, no surrounding punctuation, no trailing plural "s" when the last word is over 3 letters. */
export function normalizeTerm(text: string): string {
  const folded = text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").replace(SURROUNDING_PUNCTUATION, "");
  const lastWord = folded.slice(folded.lastIndexOf(" ") + 1);
  return lastWord.length > 3 && /\p{L}s$/u.test(lastWord) ? folded.slice(0, -1) : folded;
}

/** The key that groups entries meaning the same concept: the normalized term, or the symbol when the term has no letter. */
export function conceptKey(entry: { readonly term: string; readonly symbol?: string }): string {
  if (/\p{L}/u.test(entry.term)) { return normalizeTerm(entry.term); }
  return `sym:${(entry.symbol ?? "").replace(/\s+/g, "")}`;
}
