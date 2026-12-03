// "Find open-access PDFs": looks up a PDF by DOI for papers that came in without one and attaches what it finds.
// The finder and the attach step come in through the dependencies, so the loop knows nothing of the network or the library.
import { createPaperFiles, extractDoi, findPaperPdf } from "@labshelf/core";
import type { MutationContext, PaperRecord, PaperService, PdfFetchOptions } from "@labshelf/core";

export interface OpenAccessPdfsDeps {
  papers: ReadonlyArray<{ id: string; title: string; doi?: string | undefined }>;
  find(doi: string, signal: AbortSignal): Promise<Uint8Array | undefined>;
  attach(paperId: string, pdf: Uint8Array): Promise<void>;
  signal: AbortSignal;
  onProgress?: ((done: number, total: number, title: string) => void) | undefined;
}

/**
 * Asks the finder for each paper that has a DOI, one after the other, and attaches the PDF it returns. A paper the finder
 * has nothing for, or fails on, counts as missing; the run goes on. Papers without a DOI are not asked about.
 * @returns how many PDFs were attached and how many papers got none; a run stopped by the signal counts only what it reached
 */
export async function findOpenAccessPdfs(deps: OpenAccessPdfsDeps): Promise<{ found: number; missing: number }> {
  const papers = deps.papers.filter((paper) => paper.doi);
  let found = 0;
  let missing = 0;
  for (const paper of papers) {
    if (deps.signal.aborted) { break; }
    try {
      const pdf = await deps.find(paper.doi!, deps.signal);
      if (pdf) { await deps.attach(paper.id, pdf); found++; } else { missing++; }
    } catch {
      missing++;
    }
    deps.onProgress?.(found + missing, papers.length, paper.title);
  }
  return { found, missing };
}

/** @returns the finder over the DOI search of core, on the extension's network; undefined when the signal aborts first */
export function createDoiPdfFinder(download: Pick<PdfFetchOptions, "fetch" | "headers">, logger: MutationContext["logger"]): (doi: string, signal: AbortSignal) => Promise<Uint8Array | undefined> {
  return async (doi, signal) => {
    const clean = extractDoi(doi);
    if (signal.aborted || !clean) { return undefined; }
    const found = await findPaperPdf({ ...download, logger }, { ids: { doi: clean }, metadata: { doi: clean }, input: doi });
    return found?.bytes;
  };
}

/** @returns the step that writes a found PDF as the paper's paper.pdf and marks the record, as the import does for a held paper */
export function createPdfAttacher(ctx: MutationContext, paperService: Pick<PaperService, "findPaper" | "rewriteRecord">): (paperId: string, pdf: Uint8Array) => Promise<void> {
  return async (paperId, pdf) => {
    const paper = await paperService.findPaper(paperId);
    if (!paper) { throw new Error(`Paper not found: ${paperId}`); }
    await ctx.fs.writeFile(createPaperFiles(paper.path, ctx.paths.join).pdf, pdf);
    const { textLayer: _stale, ...current }: PaperRecord = paper;
    await paperService.rewriteRecord({ ...current, hasPdf: true, pdfVersion: null });
  };
}
