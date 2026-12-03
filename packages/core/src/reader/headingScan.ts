// Finds section headings in page text alone, for a PDF without an outline or a printed contents: numbered lines set
// apart from the text ("3. LEFSCHETZ SYZYGIES", "7.1. Faithfulness without flatness. For m ≥ 3 …") whose numbers run in
// order. Conservative by design: no outline beats a wrong one.
import { deriveDisplayTitle, foldText } from "./headingMatch.js";
import type { OutlineText, TextPosition } from "./outlineText.js";
import type { TextLine } from "./textLines.js";

export interface ScannedHeading extends TextPosition {
  title: string;
  level: number;
}

const HEADING = /^(?:(appendix|anexo|ap[eê]ndice|annexe|anhang)\s+)?(\d{1,2}(?:\.\d{1,2}){0,3}|[A-Z](?:\.\d{1,2}){0,3})(\.?)\s+(\S.*)$/i;
const THEOREM_WORDS = /^(?:theorem|lemma|proposition|corollary|definition|remark|example|proof|notation|conjecture|claim|exercise|problem|step|case|note|figure|table|fig)\b/i;
const UNNUMBERED = new Set([
  "introduction", "references", "bibliography", "acknowledgments", "acknowledgements", "acknowledgment", "acknowledgement",
  "appendix", "conclusion", "conclusions", "discussion", "agradecimentos", "referencias", "introducao", "conclusao",
]);
const MAX_TITLE = 90;
const MAX_WORDS = 14;
const MIN_HEADINGS = 3;

interface Candidate extends ScannedHeading {
  number: string;
  styled: boolean;
}

interface Measures {
  bodyHeight: number;
  spacing: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function measure(text: OutlineText): Measures {
  const heights: number[] = [];
  const gaps: number[] = [];
  for (const page of text.pages) {
    page.lines.forEach((line, i) => {
      heights.push(line.height);
      const prev = page.lines[i - 1];
      if (prev && prev.column === line.column && prev.y > line.y && prev.y - line.y < line.height * 3) { gaps.push(prev.y - line.y); }
    });
  }
  return { bodyHeight: median(heights), spacing: median(gaps) };
}

function isCaps(title: string): boolean {
  const letters = title.replace(/[^\p{L}]/gu, "");
  return letters.length >= 4 && letters.replace(/[^\p{Lu}]/gu, "").length >= letters.length * 0.85;
}

/** A heading stands apart: the first line of its column, or with more space above it than the text has between lines. */
function hasGapAbove(lines: readonly TextLine[], i: number, m: Measures): boolean {
  const line = lines[i]!;
  const prev = lines.slice(0, i).reverse().find((l) => l.column === line.column);
  return !prev || prev.y - line.y > Math.max(m.spacing * 1.35, line.height * 1.5);
}

function isCentered(line: TextLine, pageWidth: number, columnSplit: number | null): boolean {
  const [left, right] = columnSplit === null ? [0, pageWidth] : line.column === 0 ? [0, columnSplit] : [columnSplit, pageWidth];
  const mid = (left + right) / 2;
  return Math.abs((line.x + line.xEnd) / 2 - mid) < (right - left) * 0.06 && line.x > left + (right - left) * 0.15;
}

function readCandidate(text: OutlineText, page: number, i: number, m: Measures): Candidate | null {
  const { lines, width, columnSplit } = text.pages[page]!;
  const line = lines[i]!;
  const parsed = HEADING.exec(line.text.trim());
  if (!parsed) { return null; }
  const [, word, number, dot, rest] = parsed as unknown as [string, string | undefined, string, string, string];
  if (/^[a-z]/i.test(number) && !dot && !word) { return null; }
  // A run-in heading ends at its first period; the paragraph follows on the same line, or starts on the next.
  const runIn = /^(.+?)\.\s+\S/.exec(rest) ?? /^(.+)\.$/.exec(rest);
  const title = (runIn ? runIn[1]! : rest).replace(/[.:]$/, "").trim();
  if (!/^\p{Lu}/u.test(title) || title.length > MAX_TITLE || title.split(/\s+/).length > MAX_WORDS) { return null; }
  if (THEOREM_WORDS.test(title) || /[,;=]$|\d$/.test(title)) { return null; }
  if (!hasGapAbove(lines, i, m)) { return null; }
  const larger = line.height >= m.bodyHeight * 1.12;
  // A number without its dot is a heading only in a larger type, or "2 QINGYUN ZENG" would be one.
  if (!dot && !word && !larger) { return null; }
  const level = word ? 1 : number.split(".").length;
  const styled = larger || isCaps(title) || isCentered(line, width, columnSplit) || (level >= 2 && runIn !== null);
  const label = word ? `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()} ${number}` : number;
  return { page, line: i, number: number.toUpperCase(), level, styled, title: `${label}. ${deriveDisplayTitle(title)}` };
}

// Accepts a heading whose number moves its counter forward by one or two at its depth, under the current parent.
function accepts(path: string[], number: string): boolean {
  const parts = number.split(".");
  const depth = parts.length;
  if (depth > path.length + 1) { return false; }
  if (parts.slice(0, -1).join(".") !== path.slice(0, depth - 1).join(".")) { return false; }
  const last = parts[depth - 1]!;
  const before = path[depth - 1];
  if (/^\d+$/.test(last)) {
    const prev = before !== undefined && /^\d+$/.test(before) ? Number(before) : 0;
    if (before !== undefined && !/^\d+$/.test(before)) { return false; }
    return Number(last) > prev && Number(last) <= prev + 2;
  }
  // Appendix letters follow the numbered sections, A first, then in order.
  if (depth !== 1) { return false; }
  return before === undefined || /^\d+$/.test(before) ? last === "A" : last.charCodeAt(0) === before.charCodeAt(0) + 1;
}

/**
 * @returns the headings in reading order, or an empty list when fewer than three numbered headings run in order.
 */
export function scanHeadings(text: OutlineText, from: TextPosition = { page: 0, line: 0 }): ScannedHeading[] {
  const m = measure(text);
  const out: Candidate[] = [];
  const unnumbered: ScannedHeading[] = [];
  const named = new Set<string>();
  let path: string[] = [];
  text.pages.forEach((page, p) => {
    if (p < from.page) { return; }
    page.lines.forEach((line, i) => {
      if ((p === from.page && i < from.line) || text.isRunning(p, i)) { return; }
      const candidate = readCandidate(text, p, i, m);
      if (candidate?.styled && accepts(path, candidate.number)) {
        out.push(candidate);
        path = candidate.number.split(".");
        return;
      }
      const name = foldText(line.text).replace(/[.:]$/, "").trim();
      if (UNNUMBERED.has(name) && !named.has(name) && hasGapAbove(page.lines, i, m)
        && (isCaps(line.text) || line.height >= m.bodyHeight * 1.12 || isCentered(line, page.width, page.columnSplit))) {
        named.add(name);
        unnumbered.push({ page: p, line: i, level: 1, title: deriveDisplayTitle(line.text.replace(/[.:]$/, "").trim()) });
      }
    });
  });
  const tops = out.filter((c) => c.level === 1).length;
  if (out.length < MIN_HEADINGS || tops < 2) { return []; }
  return [...out.map(({ page, line, title, level }) => ({ page, line, title, level })), ...unnumbered]
    .sort((a, b) => a.page - b.page || a.line - b.line);
}
