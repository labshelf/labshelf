/** The neutral model every migration source reads into: a library of items with tags, collections, notes, attachments and annotations, before any of it is written to a LabShelf library. */

export type MigrationSourceKind = "zotero" | "mendeley" | "paperpile" | "bibtex" | "ris" | "csl" | "rdf";

export interface MigrationCollection { key: string; name: string; children: MigrationCollection[] }

export interface MigrationFields { title: string; authors: string[]; editors?: string[] | undefined; year?: number | undefined; venue?: string | undefined; publisher?: string | undefined; volume?: string | undefined; issue?: string | undefined; pages?: string | undefined; edition?: string | undefined; doi?: string | undefined; url?: string | undefined; issn?: string | undefined; isbn?: string | undefined; language?: string | undefined; abstract?: string | undefined; arxiv?: string | undefined }

export interface MigrationNote { format: "html" | "markdown"; text: string; created?: string | undefined }

export interface MigrationAttachment { sourcePath: string; mime: string; title: string }

export interface MigrationAnnotation { id: string; kind: "highlight" | "underline" | "note" | "image" | "ink" | "text"; attachmentPath: string; pageIndex: number; rects: Array<[number, number, number, number]>; text?: string | undefined; comment?: string | undefined; color?: string | undefined; created?: string | undefined; modified?: string | undefined }

export interface MigrationItem { key: string; entryType: string; fields: MigrationFields; citeKey?: string | undefined; tags: string[]; keywords: string[]; collectionKeys: string[]; notes: MigrationNote[]; attachments: MigrationAttachment[]; annotations: MigrationAnnotation[]; dateAdded?: string | undefined }

export interface MigrationProblem { itemKey?: string | undefined; message: string }

export interface MigrationLibrary { source: { kind: MigrationSourceKind; name: string }; collections: MigrationCollection[]; items: MigrationItem[]; problems: MigrationProblem[] }


const KEPT_TYPES = new Set([
  "article", "book", "booklet", "inbook", "incollection", "inproceedings", "manual", "mastersthesis", "misc", "phdthesis", "proceedings", "techreport", "unpublished",
]);
const TYPE_ALIASES: ReadonlyMap<string, string> = new Map([
  ["conference", "inproceedings"], ["report", "techreport"], ["thesis", "phdthesis"], ["collection", "book"], ["mvbook", "book"], ["inreference", "incollection"],
]);

/** @returns the classic BibTeX entry type a raw type (any case, biblatex included) stands for; `misc` when none fits. */
export function deriveBibtexEntryType(raw: string): string {
  const type = raw.trim().toLowerCase();
  return KEPT_TYPES.has(type) ? type : TYPE_ALIASES.get(type) ?? "misc";
}
