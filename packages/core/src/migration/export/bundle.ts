/** Builds the export zip 'LabShelf library <YYYY-MM-DD>.zip': the four library files, the PDFs with their notes and highlights as Markdown, and a README. */

import { strToU8, zipSync, type Zippable } from "fflate";

import type { Annotation } from "../../model/index.js";
import { formatAnnotationsMarkdown } from "../../reader/protocol/readerPrefs.js";
import type { MigrationLibrary } from "../model.js";
import { writeBibtexLibrary } from "./bibtexWriter.js";
import type { ExportPaper } from "./collectLibrary.js";
import { writeCslLibrary } from "./cslWriter.js";
import { deriveHighlightComments, formatNotesMarkdown } from "./notesMarkdown.js";
import { describeMissingFiles } from "./itemFiles.js";
import { writeRisLibrary } from "./risWriter.js";
import { writeZoteroRdfLibrary } from "./rdfWriter.js";

const README = `LabShelf library export

This archive holds your LabShelf library: library.rdf, library.bib, library.ris and library.json describe the papers and folders,
and files/ holds each PDF in its folder, named "Author Year - Title.pdf", with its notes (.md) and highlights (- highlights.md) beside it. A saved page, a transcript
or the files of a dataset are in a folder of the same name.

Zotero
  1. Choose File > Import... and select library.rdf.
  2. Tick "Place imported collections and items into new collection" and copy the files into the Zotero storage folder.
  3. Open each PDF and use "Import Annotations..." to take the highlights in.

Mendeley
  1. Import library.bib or library.ris.
  2. Add the PDFs from files/.

Paperpile
  1. Upload library.bib.
  2. Add the PDFs from files/.
`;

const pad = (value: number): string => String(value).padStart(2, "0");

/** @returns the zip bytes and its file name; rejects with `signal.reason` when cancelled. The library's own PDFs are only read. */
export async function buildExportBundle(input: {
  library: MigrationLibrary; papers: readonly ExportPaper[]; readPdf(paperId: string): Promise<Uint8Array | undefined>;
  /** Reads a library file by the `path` of an `ExportFile`; undefined when it cannot be read, and the README then names it. */
  readFile(path: string): Promise<Uint8Array | undefined>;
  embed?: ((pdf: Uint8Array, annotations: readonly Annotation[], comments: ReadonlyMap<string, string>) => Promise<Uint8Array>) | undefined;
  date: Date; signal?: AbortSignal | undefined; onProgress?: ((done: number, total: number) => void) | undefined;
}): Promise<{ name: string; bytes: Uint8Array }> {
  const { library, papers, signal, onProgress } = input;
  const entries: Zippable = {
    "library.rdf": strToU8(writeZoteroRdfLibrary(library)), "library.bib": strToU8(writeBibtexLibrary(library)),
    "library.ris": strToU8(writeRisLibrary(library)), "library.json": strToU8(writeCslLibrary(library)),
  };
  const missing: { title: string; missing: string[] }[] = [];
  for (const [index, paper] of papers.entries()) {
    signal?.throwIfAborted();
    onProgress?.(index, papers.length);
    const { item, bundlePath, annotations } = paper;
    if (paper.pdfPath !== undefined) {
      const read = await input.readPdf(paper.paperId);
      if (read !== undefined) { entries[`${bundlePath}.pdf`] = [await embedHighlights(input.embed, read, paper), { level: 0 }]; }
    }
    const lacking = [...(paper.missing ?? [])];
    for (const file of paper.files ?? []) {
      signal?.throwIfAborted();
      const bytes = await input.readFile(file.path);
      if (bytes === undefined) { lacking.push(file.title); } else { entries[file.bundlePath] = bytes; }
    }
    missing.push({ title: item.fields.title, missing: lacking });
    const notes = formatNotesMarkdown(paper.notesQmd, item.fields.title);
    if (notes !== "") { entries[`${bundlePath}.md`] = strToU8(notes); }
    if (annotations.length > 0) {
      const citable = { citeKey: item.citeKey ?? item.key, title: item.fields.title, authors: item.fields.authors, year: item.fields.year };
      entries[`${bundlePath} - highlights.md`] = strToU8(formatAnnotationsMarkdown(citable, annotations));
    }
  }
  entries["README.txt"] = strToU8(README + describeMissingFiles(missing));
  signal?.throwIfAborted();
  onProgress?.(papers.length, papers.length);
  const { date } = input;
  return { name: `LabShelf library ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.zip`, bytes: zipSync(entries) };
}

// The copy with the highlights written into it; the bytes as read when there is nothing to embed or embedding fails.
async function embedHighlights(embed: Parameters<typeof buildExportBundle>[0]["embed"], pdf: Uint8Array, paper: ExportPaper): Promise<Uint8Array> {
  if (embed === undefined || !paper.annotations.some((annotation) => annotation.type === "highlight")) { return pdf; }
  try { return await embed(pdf, paper.annotations, deriveHighlightComments(paper.notesQmd)); } catch { return pdf; }
}
