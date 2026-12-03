// Reads a table of contents printed on the first pages of a PDF: "1. Introduction 2", "7.1. Faithfulness … 11".
import { foldText } from "./headingMatch.js";
import type { OutlineText, TextPosition } from "./outlineText.js";

/** One printed contents entry: the title as printed (number included), its depth and printed page. */
interface PrintedTocEntry {
  title: string;
  level: number;
  /** The printed page number, when the line kept it. */
  page: number | null;
}

export interface PrintedToc {
  entries: PrintedTocEntry[];
  /** The last line of the contents: headings come after it. */
  end: TextPosition;
}

const TOC_HEADINGS = new Set([
  "contents", "table of contents", "sumario", "indice", "indice general", "conteudo", "contenido", "inhalt",
  "inhaltsverzeichnis", "table des matieres", "sommaire", "indice dei contenuti",
]);
const SEARCH_PAGES = 5;
const CONTINUATION_PAGES = 3;
const MIN_ENTRIES = 3;

// Prefix word, then the number; a bare letter or roman numeral needs a dot.
const ENTRY_NUMBER = /^(?:(appendix|chapter|part|anexo|ap[eê]ndice|annexe|anhang|cap[ií]tulo|chapitre|kapitel)\s+)?(\d{1,3}(?:\.\d{1,3})*\.?|[A-Z](?:\.\d{1,3})*\.|[IVXLC]{1,6}\.)\s+/i;
const PAGE_TAIL = /(?:\s+|[.·…]\s*)(\d{1,4})$/;

interface ParsedLine {
  title: string;
  number: string | null;
  word: string | null;
  page: number | null;
}

function parseEntry(text: string): ParsedLine | null {
  let rest = text.trim();
  const tail = PAGE_TAIL.exec(rest);
  const page = tail ? Number(tail[1]) : null;
  if (tail) { rest = rest.slice(0, tail.index); }
  rest = rest.replace(/[\s.·…]+$/, "");
  const num = ENTRY_NUMBER.exec(rest);
  const number = num ? num[2]!.replace(/\.$/, "") : null;
  if (!/\p{L}/u.test(num ? rest.slice(num[0].length) : rest)) { return null; }
  return { title: rest, number, word: num?.[1]?.toLowerCase() ?? null, page };
}

function levelOf(entry: ParsedLine): number {
  if (entry.word === "part") { return 0; }
  return entry.number === null ? 1 : entry.number.split(".").length;
}

// Numbers must move forward: "7.1" belongs under the current "7", a new top number exceeds the last.
function continues(prev: string | null, next: string): boolean {
  const top = next.split(".")[0]!;
  if (prev === null) { return true; }
  const prevTop = prev.split(".")[0]!;
  if (next.includes(".")) { return top === prevTop; }
  const a = Number(prevTop);
  const b = Number(top);
  if (Number.isFinite(a) && Number.isFinite(b)) { return b > a; }
  // Letters (appendices) follow numbers, and each other in order.
  if (!Number.isFinite(b) && top.length === 1) { return Number.isFinite(a) || top.toUpperCase() > prevTop.toUpperCase(); }
  return false;
}

/**
 * Finds a contents heading on the first pages and reads the entries under it, across a page break when the list goes on.
 * @returns null without such a heading or with fewer than three entries.
 */
export function findPrintedToc(text: OutlineText): PrintedToc | null {
  const { pages } = text;
  for (let p = 0; p < Math.min(SEARCH_PAGES, pages.length); p++) {
    const lines = pages[p]!.lines;
    const at = lines.findIndex((line) => TOC_HEADINGS.has(foldText(line.text).replace(/[^\p{L}\s]/gu, "").replace(/\s+/g, " ").trim()));
    if (at < 0) { continue; }
    const toc = readEntries(text, { page: p, line: at + 1 });
    if (toc.entries.length >= MIN_ENTRIES) { return toc; }
  }
  return null;
}

function readEntries(text: OutlineText, from: TextPosition): PrintedToc {
  const entries: PrintedTocEntry[] = [];
  let end: TextPosition = { page: from.page, line: from.line - 1 };
  let lastNumber: string | null = null;
  let lastPage = 0;
  let lastX = 0;
  let openEntry: PrintedTocEntry | null = null;
  const lastPageIndex = Math.min(text.pages.length - 1, from.page + CONTINUATION_PAGES);
  for (let p = from.page; p <= lastPageIndex; p++) {
    const lines = text.pages[p]!.lines;
    let first = true;
    let stopped = false;
    for (let l = p === from.page ? from.line : 0; l < lines.length; l++) {
      if (text.isRunning(p, l)) { continue; }
      const line = lines[l]!;
      const parsed = parseEntry(line.text);
      // A title too long for one line goes on, indented, on the next.
      if (openEntry && parsed && parsed.number === null && line.x > lastX + 4) {
        openEntry.title = `${openEntry.title} ${parsed.title}`;
        openEntry.page = parsed.page;
        openEntry = parsed.page === null ? openEntry : null;
        end = { page: p, line: l };
        first = false;
        continue;
      }
      const usable = parsed !== null && (parsed.number !== null || parsed.page !== null)
        && (parsed.number === null || continues(lastNumber, parsed.number))
        && (parsed.page === null || parsed.page >= lastPage);
      if (!usable) {
        stopped = true;
        break;
      }
      const entry: PrintedTocEntry = { title: parsed.title, level: levelOf(parsed), page: parsed.page };
      entries.push(entry);
      if (parsed.number !== null) { lastNumber = parsed.number; lastX = line.x; }
      if (parsed.page !== null) { lastPage = parsed.page; }
      openEntry = parsed.page === null ? entry : null;
      end = { page: p, line: l };
      first = false;
    }
    // The list goes on over the page only if this page ended inside it (its foot aside) and the next page opens with an entry.
    if (stopped && (p > from.page || first)) { break; }
    if (stopped && !nextPageContinues(text, p + 1, lastNumber, lastPage)) { break; }
  }
  return { entries, end };
}

function nextPageContinues(text: OutlineText, page: number, lastNumber: string | null, lastPage: number): boolean {
  const lines = text.pages[page]?.lines ?? [];
  const l = lines.findIndex((_, i) => !text.isRunning(page, i));
  const parsed = l >= 0 ? parseEntry(lines[l]!.text) : null;
  return parsed !== null && parsed.page !== null && parsed.page >= lastPage && (parsed.number === null || continues(lastNumber, parsed.number));
}
