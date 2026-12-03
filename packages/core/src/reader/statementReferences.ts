// Finds references to numbered statements and sections ("Lemma 4.1", "Propositions 2.1–2.3", "Section 3", "§7.1") in a
// line of running text, and names the heading each one points at. Pure: strings in, references out.
import { normalizeText } from "../library/index.js";

export interface StatementReference {
  kind: "statement";
  start: number;
  end: number;
  /** Canonical word: "theorem", "lemma", …, "section", "appendix", "chapter". */
  word: string;
  /** As printed: "4.1", "4.0.27", "A", "A.2", "II". */
  label: string;
  /** True for sections, subsections, appendices and chapters; false for theorem-like statements. */
  section: boolean;
}

// Folded word (accents dropped, lower case, abbreviation dot removed) → canonical word.
const CANONICAL = new Map<string, string>([
  ["theorem", "theorem"], ["thm", "theorem"], ["teorema", "theorem"],
  ["lemma", "lemma"], ["lem", "lemma"], ["lema", "lemma"],
  ["proposition", "proposition"], ["prop", "proposition"], ["proposicao", "proposition"],
  ["corollary", "corollary"], ["cor", "corollary"], ["corolario", "corollary"],
  ["definition", "definition"], ["def", "definition"], ["defn", "definition"], ["definicao", "definition"],
  ["remark", "remark"], ["observacao", "remark"],
  ["conjecture", "conjecture"], ["claim", "claim"], ["example", "example"], ["exemplo", "example"],
  ["section", "section"], ["subsection", "section"], ["sec", "section"], ["§", "section"], ["secao", "section"],
  ["appendix", "appendix"], ["apendice", "appendix"],
  ["chapter", "chapter"], ["chap", "chapter"], ["ch", "chapter"], ["capitulo", "chapter"],
]);
const SECTION_WORDS = new Set(["section", "appendix", "chapter"]);

// Surface forms, singular and plural. The first letter may be either case; display headings may be all capitals.
const FULL_FORMS = [
  "theorems?", "lemmas?", "propositions?", "corollary", "corollaries", "definitions?", "remarks?", "conjectures?", "claims?",
  "examples?", "subsections?", "sections?", "appendix", "appendices", "chapters?",
  "teoremas?", "lemas?", "proposição", "proposições", "corolários?", "definição", "definições", "observação", "observações",
  "exemplos?", "seção", "seções", "secção", "capítulos?", "apêndices?",
];
const ABBREVIATIONS = ["thms?", "lems?", "props?", "cors?", "defns?", "defs?", "secs?", "chap", "ch"];

function anyCase(form: string): string {
  return `[${form[0]!.toUpperCase()}${form[0]}]${form.slice(1)}|${form.toUpperCase()}`;
}

const FULL_WORDS = FULL_FORMS.map(anyCase).join("|");
const ABBREVIATED = ABBREVIATIONS.map(anyCase).join("|");
/** A statement or section label as printed: "4.1", "4.0.27", "3", "A", "A.2", roman "I"–"XV". */
export const STATEMENT_LABEL = "\\d{1,3}(?:\\.\\d{1,3})*|[A-Z](?:\\.\\d{1,3})*|[IVX]{1,5}";
const LABEL_END = "(?![\\p{L}\\d])";
const NOT_AFTER_WORD = "(?<![\\p{L}\\d])";
const REFERENCE = new RegExp(
  `${NOT_AFTER_WORD}(?:(${FULL_WORDS})\\s+|(${ABBREVIATED})(?:\\.\\s*|\\s+)|(§)\\s*)(${STATEMENT_LABEL})${LABEL_END}`,
  "gu",
);
// A further label of a list: "Lemmas 4.1 and 4.2", "Propositions 2.1–2.3", "Theorems 1.2, 1.3 and 1.4".
const LIST_NEXT = new RegExp(`(?:\\s*,\\s*(?:and\\s+|e\\s+)?|\\s+(?:and|or|e|ou|to)\\s+|\\s*[–—-]\\s*)(${STATEMENT_LABEL})${LABEL_END}`, "uy");
// "Proposition 4.0.2 of [Ste23]", "Theorem 3 in [12]", "Lemma 2 of Ref. 4", "Theorem 1 of Steffens [Ste23]": another paper's statement.
const OF_OTHER_WORK = /^\s*,?\s*(?:of|in|from|de|em|do|da|dans)\s+(?:\[|Refs?\.?\s|\p{Lu}[\p{L}'’-]+(?:\s+et\s+al\.?|\s+(?:and|&)\s+\p{Lu}[\p{L}'’-]+)?\s*[[(])/u;
// The opening of a citation bracket that does not close on this line: "[Ste23, Proposition 4.0.2 and".
const OPEN_CITATION = /\[\s*(?:\p{L}[^\s,;[\]]{1,14}|[1-9]\d{0,2})\s*[,;][^[\]]*$/u;

/**
 * @returns the canonical word ("lemma", "section", …) of a statement or section word as printed, or null.
 */
export function deriveStatementWord(printed: string): string | null {
  const w = normalizeText(printed).replace(/\.$/, "");
  const direct = CANONICAL.get(w);
  if (direct) { return direct; }
  const singular = w.endsWith("ies") ? `${w.slice(0, -3)}y`
    : w.endsWith("ices") ? `${w.slice(0, -4)}ix`
      : w.endsWith("oes") ? `${w.slice(0, -3)}ao`
        : w.endsWith("s") ? w.slice(0, -1) : w;
  return CANONICAL.get(singular) ?? null;
}

/**
 * @returns the key a reference and its heading share: "lemma:4.1", or "section:3" for any section-like word.
 */
export function deriveStatementKey(word: string, label: string, section: boolean): string {
  return section ? `section:${label.toUpperCase()}` : `${word}:${label.toUpperCase()}`;
}

function insideRanges(start: number, end: number, ranges: ReadonlyArray<readonly [number, number]>): boolean {
  return ranges.some(([a, b]) => start < b && end > a);
}

// Inside a citation bracket that opened on an earlier line ("Lemma 4.0.27, pp. 161–162] shows") or that closes on a later one.
function insideBrokenBracket(text: string, start: number, end: number): boolean {
  if (OPEN_CITATION.test(text.slice(0, start))) { return true; }
  const after = text.slice(end);
  const close = after.search(/[[\]]/);
  if (close < 0 || after[close] !== "]") { return false; }
  // "(0, 1]" closes a half-open interval, not a citation.
  const between = after.slice(0, close);
  return (between.match(/\(/g)?.length ?? 0) <= (between.match(/\)/g)?.length ?? 0);
}

// Right after a citation in the same clause: "[Ste23], Proposition 4.0.2".
function followsCitation(text: string, start: number, ranges: ReadonlyArray<readonly [number, number]>): boolean {
  return ranges.some(([, b]) => b <= start && /^\s*,?\s*$/.test(text.slice(b, start)));
}

/**
 * Finds the statement and section references in one line of text. Each label of a list is its own reference.
 * @param citations character ranges of the citation brackets on the line; a statement inside one belongs to the cited work.
 * @returns the references, in order.
 */
export function findStatementReferences(text: string, citations: ReadonlyArray<readonly [number, number]> = []): StatementReference[] {
  const refs: StatementReference[] = [];
  for (const m of text.matchAll(REFERENCE)) {
    const printed = m[1] ?? m[2] ?? m[3]!;
    const word = deriveStatementWord(printed);
    if (!word) { continue; }
    const section = SECTION_WORDS.has(word);
    const plural = /(?:s|ões|ices)$/iu.test(printed);
    const found: StatementReference[] = [{ kind: "statement", start: m.index, end: m.index + m[0].length, word, label: m[4]!, section }];
    let end = m.index + m[0].length;
    LIST_NEXT.lastIndex = end;
    for (let next = LIST_NEXT.exec(text); next; next = LIST_NEXT.exec(text)) {
      const label = next[1]!;
      // A singular word lists on only when both labels are dotted alike ("Lemma 4.1 and 4.2"), not "Lemma 2.1, 3 is".
      if (!plural && !(m[4]!.includes(".") && label.includes("."))) { break; }
      const labelStart = next.index + next[0].length - label.length;
      found.push({ kind: "statement", start: labelStart, end: labelStart + label.length, word, label, section });
      end = labelStart + label.length;
      LIST_NEXT.lastIndex = end;
    }
    if (OF_OTHER_WORK.test(text.slice(end))) { continue; }
    for (const ref of found) {
      if (insideRanges(ref.start, ref.end, citations) || insideBrokenBracket(text, ref.start, ref.end)) { continue; }
      if (followsCitation(text, found[0]!.start, citations)) { continue; }
      refs.push(ref);
    }
  }
  return refs;
}
