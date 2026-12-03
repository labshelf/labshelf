// Builds an outline from page text for a PDF that has none, best source first: section titles supplied from outside
// (the paper's LaTeX source), a printed table of contents, then numbered headings found on the pages.
import { cleanTexTitle, deriveTitleKey, matchHeadingLine } from "./headingMatch.js";
import { scanHeadings } from "./headingScan.js";
import type { RawOutlineNode } from "./outline.js";
import { deriveNextPosition, deriveOutlineText, type OutlineText, type TextPosition } from "./outlineText.js";
import type { PageText } from "./pageText.js";
import { findPrintedToc } from "./printedToc.js";

/** A section title from outside the PDF: level 1 is a section, 2 a subsection, 3 a subsubsection, 0 a part or chapter. */
export interface OutlineSourceEntry {
  title: string;
  level: number;
}

/** Where a text outline came from. */
export type TextOutlineOrigin = "source" | "contents" | "headings";

export interface TextOutline {
  origin: TextOutlineOrigin;
  nodes: RawOutlineNode[];
}

/** A heading found on a page, ready to become an outline node. */
interface PlacedHeading extends TextPosition {
  title: string;
  level: number;
}

interface PlaceRequest {
  title: string;
  level: number;
  /** The page the title was printed against in a contents list. */
  printedPage?: number | null;
  /** Shown instead of the number the PDF prints before the title. */
  display?: string;
}

// How far from its printed page, once the offset is known, a contents entry may sit.
const PAGE_SLACK = 2;

/**
 * Looks for each title's heading line in reading order, each after the one before; a title not found is dropped.
 * @returns the headings found, in order.
 */
function placeOutlineEntries(requests: readonly PlaceRequest[], text: OutlineText, from: TextPosition = { page: 0, line: 0 }): PlacedHeading[] {
  const placed: PlacedHeading[] = [];
  let cursor = from;
  let offset: number | null = null;
  for (const request of requests) {
    const key = deriveTitleKey(request.title);
    const window = offset !== null && request.printedPage != null
      ? { first: request.printedPage + offset - PAGE_SLACK, last: request.printedPage + offset + PAGE_SLACK }
      : null;
    const hit = findHeading(text, key, cursor, window);
    if (!hit) { continue; }
    if (request.printedPage != null) { offset ??= hit.page - request.printedPage; }
    const number = hit.number === null ? "" : `${/^[a-z]/.test(hit.number) ? hit.number.toUpperCase() : hit.number}. `;
    placed.push({ page: hit.page, line: hit.line, level: request.level, title: request.display ?? `${number}${cleanTexTitle(request.title)}` });
    cursor = deriveNextPosition({ page: hit.page, line: hit.line + hit.lines - 1 }, text.pages);
  }
  return placed;
}

function findHeading(
  text: OutlineText,
  key: ReturnType<typeof deriveTitleKey>,
  from: TextPosition,
  window: { first: number; last: number } | null,
): (TextPosition & { lines: number; number: string | null }) | null {
  const first = Math.max(from.page, window?.first ?? 0);
  const last = Math.min(text.pages.length - 1, window?.last ?? Infinity);
  for (let p = first; p <= last; p++) {
    const lines = text.pages[p]!.lines;
    for (let l = p === from.page ? from.line : 0; l < lines.length; l++) {
      if (text.isRunning(p, l)) { continue; }
      const next = lines[l + 1];
      const hit = matchHeadingLine(lines[l]!.text, key, next && next.column === lines[l]!.column ? next.text : undefined);
      if (hit) { return { page: p, line: l, lines: hit.lines, number: hit.number }; }
    }
  }
  return null;
}

/**
 * Nests headings by level (a deeper one goes under the last shallower one) and points each at its line: an explicit
 * destination `[pageIndex, {name: "XYZ"}, null, top, null]` with the top a little above the heading.
 */
function buildOutlineNodes(headings: readonly PlacedHeading[], pages: readonly PageText[]): RawOutlineNode[] {
  const roots: RawOutlineNode[] = [];
  const stack: Array<{ level: number; node: RawOutlineNode }> = [];
  for (const heading of headings) {
    const page = pages[heading.page];
    const line = page?.lines[heading.line];
    if (!page || !line) { continue; }
    const top = Math.min(page.height, line.y + line.height * 1.6);
    const node: RawOutlineNode = { title: heading.title, dest: [heading.page, { name: "XYZ" }, null, top, null], items: [] };
    while (stack.length > 0 && stack[stack.length - 1]!.level >= heading.level) { stack.pop(); }
    const parent = stack[stack.length - 1];
    if (parent) { parent.node.items!.push(node); } else { roots.push(node); }
    stack.push({ level: heading.level, node });
  }
  return roots;
}

// A source outline is used when enough of it is found on the pages; otherwise the PDF's own evidence is better.
function enoughPlaced(placed: number, wanted: number): boolean {
  return placed >= Math.min(3, wanted) && placed >= wanted * 0.4;
}

/**
 * Derives the outline of a PDF without one from its page text.
 * @param pages the pages in order, index 0 being the first page.
 * @param source section titles from outside the PDF, tried first.
 * @returns the outline and where it came from, or null when no tier yields one.
 */
export function deriveTextOutline(pages: readonly PageText[], source?: readonly OutlineSourceEntry[] | null): TextOutline | null {
  const text = deriveOutlineText(pages);
  const toc = findPrintedToc(text);
  // Headings come after the contents list; looking there would find the list's own lines.
  const start = toc ? deriveNextPosition(toc.end, pages) : { page: 0, line: 0 };
  if (source && source.length > 0) {
    const placed = placeOutlineEntries(source, text, start);
    if (enoughPlaced(placed.length, source.length)) { return { origin: "source", nodes: buildOutlineNodes(placed, pages) }; }
  }
  if (toc) {
    const requests = toc.entries.map((entry) => ({ title: entry.title, level: entry.level, printedPage: entry.page, display: entry.title }));
    const placed = placeOutlineEntries(requests, text, start);
    if (enoughPlaced(placed.length, requests.length)) { return { origin: "contents", nodes: buildOutlineNodes(placed, pages) }; }
  }
  const scanned = scanHeadings(text, start);
  return scanned.length > 0 ? { origin: "headings", nodes: buildOutlineNodes(scanned, pages) } : null;
}
