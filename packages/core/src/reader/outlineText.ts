// The page text an outline is read from, with the lines no heading can be: running heads and feet, and the printed
// table of contents once it is found.
import { foldText } from "./headingMatch.js";
import type { PageText } from "./pageText.js";

/** A line of the document: page index (0-based) and line index in the page's reading order. */
export interface TextPosition {
  page: number;
  line: number;
}

export interface OutlineText {
  pages: readonly PageText[];
  /** True for a running head or foot, repeated on many pages. */
  isRunning(page: number, line: number): boolean;
}

// The lines at either end of a page that can be a running head or foot.
const EDGE_LINES = 2;
const MIN_RUNNING_PAGES = 3;

function runningKey(text: string): string {
  return foldText(text).replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
}

/**
 * Finds running heads and feet: a line at the top or bottom of a page whose text, numbers aside, recurs on several pages
 * ("2 QINGYUN ZENG", "NONFLATNESS OF SMOOTH SUBMERSIONS 11", a bare page number).
 */
export function deriveOutlineText(pages: readonly PageText[]): OutlineText {
  const edges = (page: PageText): number[] => {
    const n = page.lines.length;
    const at = new Set<number>();
    for (let i = 0; i < Math.min(EDGE_LINES, n); i++) { at.add(i); at.add(n - 1 - i); }
    return [...at];
  };
  const seen = new Map<string, Set<number>>();
  pages.forEach((page, index) => {
    for (const line of edges(page)) {
      const key = runningKey(page.lines[line]!.text);
      if (!seen.has(key)) { seen.set(key, new Set()); }
      seen.get(key)!.add(index);
    }
  });
  const threshold = Math.max(MIN_RUNNING_PAGES, Math.ceil(pages.length * 0.2));
  const running = new Set<string>();
  pages.forEach((page, index) => {
    for (const line of edges(page)) {
      const key = runningKey(page.lines[line]!.text);
      if ((seen.get(key)?.size ?? 0) >= threshold) { running.add(`${index}:${line}`); }
    }
  });
  return { pages, isRunning: (page, line) => running.has(`${page}:${line}`) };
}

/** @returns the position just after `at`, or the same position when it is the start. */
export function deriveNextPosition(at: TextPosition, pages: readonly PageText[]): TextPosition {
  const count = pages[at.page]?.lines.length ?? 0;
  return at.line + 1 < count ? { page: at.page, line: at.line + 1 } : { page: at.page + 1, line: 0 };
}
