/** The closed set of library item kinds, their labels and the BibTeX entry type each is cited with. */
// CONTRACT: documents/contracts/library-format.md#metadatayaml
import { isOneOf } from "../guards/index.js";

export const SOURCE_KINDS = ["paper", "repo", "dataset", "web", "book", "talk", "transcript"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const SOURCE_KIND_LABEL: Readonly<Record<SourceKind, string>> = {
  paper: "Paper", repo: "Repository", dataset: "Dataset", web: "Web page", book: "Book", talk: "Talk", transcript: "Transcript",
};

// The classic BibTeX types only: plain .bst styles do not know biblatex's software, dataset and online.
const ENTRY_TYPE: Readonly<Record<SourceKind, string>> = {
  paper: "article", repo: "misc", dataset: "misc", web: "misc", book: "book", talk: "misc", transcript: "misc",
};

export function isSourceKind(value: unknown): value is SourceKind {
  return isOneOf(SOURCE_KINDS, value);
}

/** @returns the item's kind; an item without one is a paper */
export function deriveSourceKind(item: { kind?: SourceKind | undefined }): SourceKind {
  return item.kind ?? "paper";
}

export function isPaperItem(item: { kind?: SourceKind | undefined }): boolean {
  return deriveSourceKind(item) === "paper";
}

/** Whether a share can hold the item: its manifest describes papers and books only. */
export function isShareableItem(item: { kind?: SourceKind | undefined }): boolean {
  const kind = deriveSourceKind(item);
  return kind === "paper" || kind === "book";
}

/** @returns the BibTeX entry type the item is cited with: its own `type`, else the one of its kind */
export function deriveSourceEntryType(item: { type?: string | undefined; kind?: SourceKind | undefined }): string {
  return item.type ?? ENTRY_TYPE[deriveSourceKind(item)];
}
