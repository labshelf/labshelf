// Finds where a plain-text statement or section reference ("Lemma 4.1", "Section 3") points in this PDF, and crops a
// theorem-like statement (with its continuation in the next column or page) for a preview.
import type { PdfRegion } from "../geometry.js";
import type { DestPoint, PageLayout } from "../destTarget.js";
import { deriveContinuationTarget, deriveStatementContinuation, deriveStatementPart, type StatementPart } from "../destRegion.js";
import { findHeadingLines, indexHeadings, type HeadingMatch } from "../statementHeadings.js";
import { deriveStatementKey, type StatementReference } from "../statementReferences.js";
import { MAX_INDEXED_PAGES } from "../pageText.js";
import type { PageTextCache } from "./textLayer.js";

export interface StatementTarget {
  pageNumber: number;
  /** Left edge and top of the heading line, PDF space: the point a preview and a jump start from. */
  x: number;
  y: number;
  section: boolean;
}

type IndexedHeading = HeadingMatch & { pageNumber: number };

export class StatementResolver {
  private index: Promise<Map<string, IndexedHeading>> | null = null;

  constructor(private readonly pages: PageTextCache) {}

  /**
   * Indexes the headings in the background so the first hover does not pay for it.
   */
  warmUp(): void {
    void this.getIndex();
  }

  /**
   * @returns the heading a reference points at, or null when this PDF has no such statement or section.
   */
  async find(ref: Pick<StatementReference, "word" | "label" | "section">): Promise<StatementTarget | null> {
    const hit = (await this.getIndex()).get(deriveStatementKey(ref.word, ref.label, ref.section));
    if (!hit) { return null; }
    const line = (await this.pages.get(hit.pageNumber)).lines[hit.lineIndex];
    return line ? { pageNumber: hit.pageNumber, x: line.x, y: line.y + line.height, section: hit.section } : null;
  }

  private getIndex(): Promise<Map<string, IndexedHeading>> {
    this.index ??= this.build();
    return this.index;
  }

  private async build(): Promise<Map<string, IndexedHeading>> {
    const found: IndexedHeading[] = [];
    const last = Math.min(this.pages.numPages, MAX_INDEXED_PAGES);
    for (let pageNumber = 1; pageNumber <= last; pageNumber++) {
      try {
        const { lines } = await this.pages.get(pageNumber);
        for (const hit of findHeadingLines(lines)) { found.push({ ...hit, pageNumber }); }
      } catch {
        // A page whose text cannot be extracted simply contributes no headings.
      }
      // Yield between pages: this runs while the reader is reading.
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    }
    return indexHeadings(found);
  }
}

/** The regions a statement preview stacks, and the popup title naming its pages. */
export interface StatementCrop {
  parts: Array<{ pageNumber: number; region: PdfRegion }>;
  /** "Page 7", or "Pages 7–8" when the statement runs on to the next page. */
  pages: string;
}

/** @returns the part of a statement that runs on into the next column or page, or null when there is none. */
async function deriveContinuation(
  pages: PageTextCache,
  targetPage: number,
  layout: PageLayout,
  part: StatementPart,
): Promise<{ pageNumber: number; region: PdfRegion } | null> {
  const { pageOffset, column } = deriveContinuationTarget(layout, part.column);
  const pageNumber = targetPage + pageOffset;
  if (pageNumber > pages.numPages) { return null; }
  try {
    const { lines, columnSplit, width, height } = await pages.get(pageNumber);
    const region = deriveStatementContinuation(lines, { width, height, columnSplit }, column, part.heightLeft);
    return region ? { pageNumber, region } : null;
  } catch {
    return null;
  }
}

/**
 * Crops a theorem-like statement from the line under `dest` down to its end; a statement that runs past its column
 * bottom goes on in the next column or at the top of the next page.
 * @returns the crop, or null when no line lies under the destination or the work went stale.
 */
export async function deriveStatementCrop(
  pages: PageTextCache,
  targetPage: number,
  dest: DestPoint,
  isCurrent: () => boolean,
): Promise<StatementCrop | null> {
  const { lines, columnSplit, width, height } = await pages.get(targetPage);
  if (!isCurrent()) { return null; }
  const layout = { width, height, columnSplit };
  const part = deriveStatementPart(lines, layout, dest);
  if (!part) { return null; }
  const next = part.runsOn ? await deriveContinuation(pages, targetPage, layout, part) : null;
  if (!isCurrent()) { return null; }
  return {
    parts: [{ pageNumber: targetPage, region: part.region }, ...(next ? [next] : [])],
    pages: next && next.pageNumber !== targetPage ? `Pages ${targetPage}–${next.pageNumber}` : `Page ${targetPage}`,
  };
}
