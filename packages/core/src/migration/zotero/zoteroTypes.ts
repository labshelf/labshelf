/** Maps Zotero's item types, fields and annotation types to the neutral migration model. */
import type { MigrationAnnotation, MigrationFields } from "../model.js";

const ENTRY_TYPES: ReadonlyMap<string, string> = new Map([
  ["journalArticle", "article"], ["magazineArticle", "article"], ["newspaperArticle", "article"], ["preprint", "article"],
  ["book", "book"], ["bookSection", "incollection"], ["encyclopediaArticle", "incollection"], ["dictionaryEntry", "incollection"],
  ["conferencePaper", "inproceedings"], ["thesis", "phdthesis"], ["report", "techreport"], ["manuscript", "unpublished"],
]);

/** @returns the classic BibTeX entry type a Zotero item type stands for; `misc` when none fits. */
export function deriveZoteroEntryType(itemType: string): string {
  return ENTRY_TYPES.get(itemType) ?? "misc";
}

/** The Zotero fields each text field of the model reads, in order of preference (base-field mapping of the type-specific fields). */
export const ZOTERO_FIELD_SOURCES: Readonly<Partial<Record<keyof MigrationFields, readonly string[]>>> = {
  venue: ["publicationTitle", "bookTitle", "proceedingsTitle", "websiteTitle"],
  publisher: ["publisher", "university", "institution"],
  abstract: ["abstractNote"],
  doi: ["DOI"], url: ["url"], issn: ["ISSN"], isbn: ["ISBN"], volume: ["volume"], issue: ["issue"], pages: ["pages"], language: ["language"],
};

/** Zotero's itemAnnotations.type numbers. */
export const ZOTERO_ANNOTATION_KINDS: ReadonlyMap<number, MigrationAnnotation["kind"]> = new Map([
  [1, "highlight"], [2, "note"], [3, "image"], [4, "ink"], [5, "underline"], [6, "text"],
]);

/** @returns the year of the first four-digit run of a Zotero date ("2021-05-04 May 4, 2021", "Spring 1999"), if any. */
export function deriveZoteroYear(date: string | undefined): number | undefined {
  const run = date === undefined ? null : /(?<!\d)\d{4}(?!\d)/.exec(date);
  return run ? Number(run[0]) : undefined;
}

/** @returns the value of the `extra` line named `label` (case-insensitive), if any. */
export function readZoteroExtra(extra: string | undefined, label: string): string | undefined {
  for (const line of (extra ?? "").split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator > 0 && line.slice(0, separator).trim().toLowerCase() === label.toLowerCase()) {
      const value = line.slice(separator + 1).trim();
      if (value !== "") { return value; }
    }
  }
  return undefined;
}
