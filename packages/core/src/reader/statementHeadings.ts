// Finds the headings of numbered statements ("Lemma 4.1.", "Theorem I. Let", "Proposition 4.3 (Base change).") and of
// sections ("3. Lefschetz syzygies", "7.1. Faithfulness without flatness.", "Appendix A. …") on a page's text lines, so
// a plain-text reference is only previewed when its target exists in this PDF. Pure: lines in, headings out.
import { STATEMENT_LABEL, deriveStatementKey, deriveStatementWord } from "./statementReferences.js";
import type { TextLine } from "./textLines.js";

export interface HeadingMatch {
  /** Shared with the references: "lemma:4.1", "section:7.1". */
  key: string;
  lineIndex: number;
  section: boolean;
  /** The heading's title text after the label (sections only), for spotting running heads and contents entries. */
  title: string;
  /** "30 REFERENCES": a bare number before the title, which a running head shares with its page number. */
  bare: boolean;
  label: string;
}

const LABEL = `(${STATEMENT_LABEL})(?![\\p{L}\\d])`;
const STATEMENT_WORDS =
  "theorem|lemma|proposition|corollary|definition|remark|conjecture|claim|example|thm|lem|prop|cor|defn|def|" +
  "teorema|lema|proposição|corolário|definição|observação|exemplo";
const SECTION_WORDS = "section|subsection|appendix|chapter|seção|secção|apêndice|capítulo";
// A statement heading closes its label with a period, a parenthesised name or a colon; "Lemma 4.1 shows" is prose.
const STATEMENT_HEADING = new RegExp(`^(${STATEMENT_WORDS})\\.?\\s*${LABEL}\\s*(?:\\.(?!\\d)|\\(|:)`, "iu");
const WORD_SECTION_HEADING = new RegExp(`^(${SECTION_WORDS})\\s+${LABEL}(?:\\s*[.:]|\\s*$|\\s+\\p{Lu})`, "iu");
// "3. Lefschetz syzygies", "7.1. Faithfulness without flatness. For m ≥ 3 …", "3 Results".
const NUMBER_SECTION_HEADING = /^(\d{1,2}(?:\.\d{1,2}){0,3})(\.?)\s+(\p{Lu}.*)$/u;
const CONTENTS_HEADING = /^(?:table\s+of\s+)?contents$|^sum[aá]rio$|^[íi]ndice$/iu;
// A printed table of contents ends its lines with a page number, possibly after dot leaders.
const TOC_LINE = /(?:\s|\.)\d{1,4}$/;
// Mid-sentence: the line before ends with a lower-case word or a comma, so this line continues it ("… as in\nLemma 4.1. Hence").
const CONTINUES_SENTENCE = /(?:\p{Ll}{2,}|,)$/u;
// A statement heading often follows "the following" without a period, so only a dangling connector rules it out.
const CONTINUES_CLAUSE = /(?:,|(?<!\p{L})(?:in|by|of|from|and|or|see|to|with|using|via|cf\.?))$/iu;
const MAX_TITLE_CHARS = 70;
const MAX_TITLE_WORDS = 12;
const OPEN_TITLE_END = /(?:[,;]|\s(?:and|the|of|to|a|an|in|for|with|that|on|by))$/;

// The title of a numbered section heading, or null when the line reads as prose or a formula.
function sectionTitle(rest: string, dotted: boolean, multiLevel: boolean): string | null {
  const runIn = /^(.{2,70}?)\.\s+\p{Lu}/u.exec(rest);
  // A run-in title ("7.1. Faithfulness without flatness. For …") is amsart's subsection style.
  const title = (runIn && dotted && multiLevel ? runIn[1]! : rest).replace(/\.$/, "").trim();
  if (title.length > MAX_TITLE_CHARS || title.split(/\s+/).length > MAX_TITLE_WORDS) { return null; }
  if (!/^\p{Lu}(?:\p{L}+(?:[\s:.,-]|$)|\s+\p{L}{2,})/u.test(title) || OPEN_TITLE_END.test(title)) { return null; }
  const letters = title.replace(/[^\p{L}]/gu, "").length;
  return letters >= title.replace(/\s/g, "").length * 0.6 ? title : null;
}

function matchHeading(text: string): Omit<HeadingMatch, "lineIndex"> | null {
  const statement = STATEMENT_HEADING.exec(text);
  if (statement) {
    const word = deriveStatementWord(statement[1]!);
    return word ? { key: deriveStatementKey(word, statement[2]!, false), section: false, title: "", bare: false, label: statement[2]! } : null;
  }
  if (TOC_LINE.test(text)) { return null; }
  const worded = WORD_SECTION_HEADING.exec(text);
  if (worded) {
    const title = text.slice(worded[0].length).replace(/^[.:]/, "").trim();
    return { key: deriveStatementKey("section", worded[2]!, true), section: true, title, bare: false, label: worded[2]! };
  }
  const numbered = NUMBER_SECTION_HEADING.exec(text);
  if (!numbered) { return null; }
  const label = numbered[1]!;
  const title = sectionTitle(numbered[3]!, numbered[2] === ".", label.includes("."));
  return title ? { key: deriveStatementKey("section", label, true), section: true, title, bare: numbered[2] !== ".", label } : null;
}

/**
 * Finds the statement and section headings on one page's lines (reading order). Lines of a table of contents (ending in
 * a page number, or below a "Contents" heading) and lines that continue the sentence of the line before are skipped.
 * @returns the headings, in line order.
 */
export function findHeadingLines(lines: readonly TextLine[]): HeadingMatch[] {
  const out: HeadingMatch[] = [];
  let inContents = false;
  lines.forEach((line, i) => {
    const prev = lines[i - 1]?.text.trim() ?? "";
    // PLATFORM: a contents entry and its page number may come out as separate lines, so "1. Introduction" ends in no number.
    if (CONTENTS_HEADING.test(line.text.trim())) { inContents = true; }
    const hit = matchHeading(line.text.trim());
    if (!hit || (hit.section && inContents) || (hit.section ? CONTINUES_SENTENCE : CONTINUES_CLAUSE).test(prev)) { return; }
    out.push({ ...hit, lineIndex: i });
  });
  return out;
}

/**
 * Builds the heading index of a document from every page's headings, in page order. A statement heading appears once,
 * so the first wins; a section heading repeated with the same title was a contents entry, so the later one wins.
 * Running heads are dropped: a title recurring under different labels ("4 QINGYUN ZENG", "6 QINGYUN ZENG"), or a bare
 * number equal to its page number ("30 REFERENCES" on page 30).
 * @returns the headings by key.
 */
export function indexHeadings<T extends Omit<HeadingMatch, "lineIndex"> & { pageNumber: number }>(headings: readonly T[]): Map<string, T> {
  const labels = new Map<string, Set<string>>();
  for (const h of headings) {
    if (h.section) { labels.set(h.title.toLowerCase(), (labels.get(h.title.toLowerCase()) ?? new Set()).add(h.key)); }
  }
  const index = new Map<string, T>();
  for (const h of headings) {
    if (h.section && ((labels.get(h.title.toLowerCase())?.size ?? 0) > 1 || (h.bare && h.label === String(h.pageNumber)))) { continue; }
    const seen = index.get(h.key);
    if (!seen || (h.section && seen.title.toLowerCase() === h.title.toLowerCase())) { index.set(h.key, h); }
  }
  return index;
}
