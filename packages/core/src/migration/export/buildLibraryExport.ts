// Collects the papers of a library (or of a folder) and builds their export zip: the one sequence every app's export runs.
import type { MutationContext } from "../../library/mutations/paperRecordWrite.js";
import type { Annotation, PaperRecord } from "../../model/index.js";
import { buildExportBundle } from "./bundle.js";
import { collectLibraryForExport } from "./collectLibrary.js";
import { embedAnnotations } from "./embedAnnotations.js";

/**
 * @returns the zip bytes of the export, its own file name and how many papers it holds; the library's own PDFs are only read.
 * `options.folder` is a "/"-separated folder path under the papers root, `embed` writes the highlights into the PDF copies.
 */
export async function buildLibraryExport(
  ctx: MutationContext, papers: readonly PaperRecord[],
  options: {
    folder?: string | undefined; embed: boolean; date: Date; signal?: AbortSignal | undefined; onProgress?: ((done: number, total: number) => void) | undefined;
    readAnnotations(paperId: string): Promise<Annotation[]>;
  },
): Promise<{ name: string; bytes: Uint8Array; count: number }> {
  const collected = await collectLibraryForExport(ctx, papers, { libraryRoot: ctx.papersRoot, folder: options.folder, readAnnotations: options.readAnnotations });
  const readPdf = async (paperId: string): Promise<Uint8Array | undefined> => {
    const pdfPath = collected.papers.find((paper) => paper.paperId === paperId)?.pdfPath;
    return pdfPath === undefined ? undefined : await ctx.fs.readFile(pdfPath);
  };
  const bundle = await buildExportBundle({
    library: collected.library, papers: collected.papers, readPdf, readFile: (path) => ctx.fs.readFile(path).catch(() => undefined), embed: options.embed ? embedAnnotations : undefined,
    date: options.date, signal: options.signal, onProgress: options.onProgress,
  });
  return { ...bundle, count: collected.papers.length };
}
