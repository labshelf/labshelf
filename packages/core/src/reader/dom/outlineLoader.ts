// Reads the open PDF's outline: its own when it has one, else one derived from its page text (textOutline.ts).
import type { PDFDocumentProxy } from "pdfjs-dist";
import { MAX_INDEXED_PAGES, type PageText } from "../pageText.js";
import type { OutlineRow, RawOutlineNode } from "../outline.js";
import { deriveTextOutline, type OutlineSourceEntry, type TextOutlineOrigin } from "../textOutline.js";
import type { ReaderContext } from "./readerSession.js";
import type { PageTextCache } from "./textLayer.js";

/** An outline and where it came from: the PDF itself, or a tier of the text outline. */
export interface LoadedOutline {
  nodes: RawOutlineNode[];
  origin: "pdf" | TextOutlineOrigin | null;
}

/** @returns the PDF's own outline, or null when it has none or it cannot be read. */
async function readPdfOutline(ctx: ReaderContext): Promise<RawOutlineNode[] | null> {
  try {
    const raw = (await ctx.pdfDocument.getOutline()) as RawOutlineNode[] | null;
    return raw && raw.length > 0 ? raw : null;
  } catch (err) {
    console.warn("LabShelf reader: could not read the PDF outline", err);
    return null;
  }
}

/**
 * Extracts every page's text (up to the index limit), yielding between pages so the reader stays responsive.
 * @returns the pages in order, or null when the document changed meanwhile.
 */
async function readAllPageText(pages: PageTextCache, isCurrent: () => boolean): Promise<PageText[] | null> {
  const out: PageText[] = [];
  const last = Math.min(pages.numPages, MAX_INDEXED_PAGES);
  for (let n = 1; n <= last; n++) {
    if (!isCurrent()) { return null; }
    try {
      out.push(await pages.get(n));
    } catch {
      // A page whose text cannot be extracted contributes no headings.
      out.push({ lines: [], columnSplit: null, width: 0, height: 0 });
    }
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
  }
  return isCurrent() ? out : null;
}

/**
 * Loads the outline: the PDF's own first; without one, the text outline from `source` titles, a printed contents list or
 * the page headings, in that order.
 * @returns null when the document changed meanwhile.
 */
export async function loadReaderOutline(
  ctx: ReaderContext,
  pages: PageTextCache,
  source: readonly OutlineSourceEntry[] | null,
): Promise<LoadedOutline | null> {
  const doc = ctx.pdfDocument;
  const isCurrent = (): boolean => doc === ctx.pdfDocument;
  const own = await readPdfOutline(ctx);
  if (!isCurrent()) { return null; }
  if (own) { return { nodes: own, origin: "pdf" }; }
  const text = await readAllPageText(pages, isCurrent);
  if (!text) { return null; }
  const derived = deriveTextOutline(text, source);
  return derived ? { nodes: derived.nodes, origin: derived.origin } : { nodes: [], origin: null };
}

// Resolves each outline entry's destination to a 1-based page number.

/**
 * @returns one page per row in order; an entry whose destination cannot be resolved stays null and never becomes active.
 */
export async function resolveOutlinePages(
  doc: Pick<PDFDocumentProxy, "getDestination" | "getPageIndex">,
  rows: OutlineRow[],
  isCurrent: () => boolean = () => true,
): Promise<Array<number | null>> {
  const pages: Array<number | null> = rows.map(() => null);
  for (const row of rows) {
    if (!isCurrent()) { return pages; }
    try {
      const explicit = typeof row.dest === "string" ? await doc.getDestination(row.dest) : row.dest;
      const ref = Array.isArray(explicit) ? (explicit[0] as unknown) : null;
      if (ref && typeof ref === "object") {
        pages[row.id] = (await doc.getPageIndex(ref as Parameters<typeof doc.getPageIndex>[0])) + 1;
      } else if (typeof ref === "number" && Number.isInteger(ref)) {
        pages[row.id] = ref + 1;
      }
    } catch {
      // An unresolvable entry simply never becomes active.
    }
  }
  return pages;
}
