/** Collects the papers of a library (or of a folder subtree) into the neutral MigrationLibrary the export writers take, with folders as collections. */

import { PDF_FILE, PAPER_NOTES_FILE } from "../../library/layout.js";
import type { MutationContext } from "../../library/mutations/paperRecordWrite.js";
import type { Annotation, PaperRecord } from "../../model/index.js";
import { deriveSourceEntryType, deriveSourceUrl } from "../../sources/index.js";
import { buildMigrationFields, deriveArxiv, uniqueKey } from "../itemBuild.js";
import { deriveBundleNames } from "./bundleNames.js";
import { deriveSourceNotes, listExportFiles, toAttachment, type ExportFile } from "./itemFiles.js";
import { readNoteParts } from "./notesMarkdown.js";
import type { MigrationCollection, MigrationItem, MigrationLibrary, MigrationNote } from "../model.js";

export interface ExportPaper {
  item: MigrationItem; paperId: string; folder: string; bundlePath: string; pdfPath?: string | undefined; notesQmd: string; annotations: Annotation[];
  /** What the item keeps besides its PDF, and the names of the files it records but does not hold; absent without any. */
  files?: ExportFile[] | undefined; missing?: string[] | undefined;
}

// Each kept segment of notes.qmd as a note (the rule shared with the notes Markdown of the bundle).
function readNotes(notesQmd: string): MigrationNote[] {
  return readNoteParts(notesQmd).map(({ text, created }) => ({ format: "markdown", text, ...(created !== undefined ? { created } : {}) }));
}

function buildCollections(folders: ReadonlySet<string>): MigrationCollection[] {
  const nodes = new Map<string, MigrationCollection>();
  const roots: MigrationCollection[] = [];
  for (const folder of [...folders].sort()) {
    const parts = folder.split("/");
    for (let depth = 1; depth <= parts.length; depth++) {
      const key = parts.slice(0, depth).join("/");
      if (nodes.has(key)) { continue; }
      const node: MigrationCollection = { key, name: parts[depth - 1]!, children: [] };
      nodes.set(key, node);
      (depth === 1 ? roots : nodes.get(parts.slice(0, depth - 1).join("/"))!.children).push(node);
    }
  }
  const sort = (list: MigrationCollection[]): void => { list.sort((a, b) => a.name.localeCompare(b.name)); list.forEach((node) => sort(node.children)); };
  sort(roots);
  return roots;
}

/**
 * @returns the neutral library of the papers under `options.libraryRoot` (or `libraryRoot/folder`) that are not trashed, in the order of `papers`,
 * with the folders that hold them as collections keyed by their path relative to the export root, and per paper what the folder export needs.
 */
export async function collectLibraryForExport(
  ctx: MutationContext, papers: readonly PaperRecord[],
  options: { libraryRoot: string; folder?: string | undefined; readAnnotations(paperId: string): Promise<Annotation[]> },
): Promise<{ library: MigrationLibrary; papers: ExportPaper[] }> {
  const exportRoot = options.folder ? ctx.paths.join(options.libraryRoot, ...options.folder.split("/")) : options.libraryRoot;
  const taken = new Set<string>();
  const folders = new Set<string>();
  const exported: ExportPaper[] = [];
  const kept: Array<{ paper: PaperRecord; folder: string }> = [];
  for (const paper of papers) {
    const relative = ctx.paths.relative(exportRoot, paper.path);
    if ((typeof paper.trashedAt === "string" && paper.trashedAt !== "") || relative.startsWith("..") || ctx.paths.isAbsolute(relative)) { continue; }
    const folder = ctx.paths.relative(exportRoot, ctx.paths.dirname(paper.path)).split(ctx.paths.sep).join("/");
    if (folder !== "") { folders.add(folder); }
    kept.push({ paper, folder });
  }
  const bundleNames = deriveBundleNames(kept.map(({ paper, folder }) => ({ paperId: paper.id, folder, authors: paper.authors, year: paper.year, title: paper.title })));
  for (const { paper, folder } of kept) {
    const notesPath = ctx.paths.join(paper.path, PAPER_NOTES_FILE);
    const notesQmd = (await ctx.fs.exists(notesPath)) ? new TextDecoder().decode(await ctx.fs.readFile(notesPath)) : "";
    const pdf = ctx.paths.join(paper.path, PDF_FILE);
    const pdfPath = (await ctx.fs.exists(pdf)) ? pdf : undefined;
    const bundlePath = bundleNames.get(paper.id)!;
    const { files, missing } = await listExportFiles(ctx, paper, bundlePath);
    const key = uniqueKey(paper.citeKey, taken);
    const url = paper.url;
    const item: MigrationItem = {
      key, citeKey: key, entryType: deriveSourceEntryType(paper),
      fields: buildMigrationFields({ title: paper.title, authors: paper.authors ?? [] }, paper.editors ?? [], {
        year: paper.year, venue: paper.journal, publisher: paper.publisher, volume: paper.volume, issue: paper.issue, pages: paper.pages, doi: paper.doi, url: url ?? deriveSourceUrl(paper.source),
        issn: paper.issn, isbn: paper.isbn, language: paper.language, abstract: paper.summary?.trim() ? paper.summary : paper.description, arxiv: deriveArxiv(url === undefined ? [] : [url], paper.doi),
      }),
      tags: paper.tags ?? [], keywords: paper.keywords ?? [], collectionKeys: folder === "" ? [] : [folder], notes: [...readNotes(notesQmd), ...deriveSourceNotes(paper)],
      attachments: [...(pdfPath === undefined ? [] : [{ sourcePath: `${bundlePath}.pdf`, mime: "application/pdf", title: "Full Text PDF" }]), ...files.map(toAttachment)],
      annotations: [],
    };
    exported.push({ item, paperId: paper.id, folder, bundlePath, pdfPath, notesQmd, annotations: await options.readAnnotations(paper.id), ...(files.length > 0 && { files }), ...(missing.length > 0 && { missing }) });
  }
  const library: MigrationLibrary = { source: { kind: "bibtex", name: "LabShelf" }, collections: buildCollections(folders), items: exported.map((paper) => paper.item), problems: [] };
  return { library, papers: exported };
}
