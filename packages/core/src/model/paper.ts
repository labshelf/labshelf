/**
 * Declares a paper's metadata as the library, the databases and the apps exchange it: the record, the bibliographic
 * fields it shares with registry answers and parsed PDFs, and the venue derived for display and sorting.
 */
import type { ReadingStatus } from "../library/index.js";
import type { SourceDetails, SourceKind } from "../sources/index.js";
import type { TextLayerDetails } from "./annotation.js";
import type { PdfVersion } from "./pdf.js";

export interface BibliographicFields {
  authors?: string[] | undefined;
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  editors?: string[] | undefined;
  year?: number | undefined;
  summary?: string | undefined;
  journal?: string | undefined;
  publisher?: string | undefined;
  volume?: string | undefined;
  issue?: string | undefined;
  pages?: string | undefined;
  /** The edition of a book, as the source wrote it ("2", "Second"). */
  edition?: string | undefined;
  doi?: string | undefined;
  url?: string | undefined;
  issn?: string | undefined;
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  isbn?: string | undefined;
  /** The arXiv id without version ("1602.03837", "hep-th/9711200"), and its primary category ("gr-qc"). */
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  arxiv?: string | undefined;
  arxivClass?: string | undefined;
  language?: string | undefined;
  /** Author or publisher supplied subject terms, when the PDF or a registry states them. */
  keywords?: string[] | undefined;
}

export const BIBLIOGRAPHIC_STRING_FIELDS = [
  "summary", "journal", "publisher", "volume", "issue", "pages", "edition", "doi", "url", "issn", "isbn", "arxiv", "arxivClass", "language",
] as const satisfies ReadonlyArray<keyof BibliographicFields>;

export const BIBLIOGRAPHIC_FIELDS = ["authors", "editors", "year", ...BIBLIOGRAPHIC_STRING_FIELDS, "keywords"] as const satisfies ReadonlyArray<keyof BibliographicFields>;

export interface PaperRecord extends BibliographicFields {
  id: string;
  title: string;
  path: string;
  citeKey: string;
  status: ReadingStatus;
  // The lower-case BibTeX entry type (a standard type, see createPaperRecord); absent means article.
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  type?: string | undefined;
  // What the item is; absent means paper. An unknown kind in the file reads as absent, and a rewrite keeps its key.
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  kind?: SourceKind | undefined;
  // The `kind` the file holds when this version does not know it; such an item has no `kind` here and is not compared with papers by title.
  unknownKind?: string | undefined;
  // One line saying what the item is (see normalizeDescription). Undefined means "not known here": a rewrite keeps the
  // file's key. An empty string removes it, with descriptionBy.
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  description?: string | undefined;
  // Who wrote the description: "user", or a generator's label such as "ai:<model>".
  descriptionBy?: string | undefined;
  // Where the item came from, per kind (`sourceIdentity` in the file, where `source` is the imported file's name); its `kind` equals the record's. Absent when the file has none or it is invalid,
  // and a rewrite then keeps the file's block.
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  source?: SourceDetails | undefined;
  // Absent until the PDF has been checked (papers imported before this existed).
  textLayer?: TextLayerDetails;
  // The user's own labels, set when saving from the browser.
  // Undefined means "not known here": a rewrite keeps whatever the sidecar has.
  tags?: string[];
  // Which version paper.pdf is, set when a PDF is attached. Undefined means "not known here": a rewrite keeps the
  // file's key. Null means the attached PDF's version is unknown, and the key is removed.
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  pdfVersion?: PdfVersion | null;
  // The day (YYYY-MM-DD) the user asked the author for a copy. Undefined means "not known here": a rewrite keeps the
  // file's key. Null removes the key.
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  pdfRequestedAt?: string | null;
  // When `status` last changed (ISO timestamp); undefined means unknown, and a rewrite keeps the file's key.
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  statusChangedAt?: string;
  // When the user moved the paper to the in-app Trash (ISO timestamp); absent means not trashed. Undefined means
  // "not known here": a rewrite keeps the file's key. Null removes the key (Restore).
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  trashedAt?: string | null;
  // The user's descriptions of the files in the paper folder, by entry name. Undefined means "not known here": a rewrite
  // keeps the file's key. An empty object removes the key.
  // CONTRACT: documents/contracts/library-format.md#metadatayaml
  files?: Record<string, string>;
  // True when <folder>/paper.pdf exists on this device. Derived by each surface
  // (VS Code indexer, browser file keys), never written to metadata.yaml.
  // Undefined = unknown, treated as present.
  hasPdf?: boolean;
}

/** The journal, else the publisher, else an empty string. */
export function deriveVenue(record: { journal?: string | undefined; publisher?: string | undefined }): string {
  return record.journal || record.publisher || "";
}
