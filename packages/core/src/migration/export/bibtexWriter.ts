/** Writes a MigrationLibrary as BibTeX: one entry per item through the entry writer of the library itself, plus `annote` and `file`, and a JabRef group tree for the collections. */

import { createBibtexEntry } from "../../import/bibtex/bibtexEntry.js";
import type { PaperRecord } from "../../model/index.js";
import type { MigrationCollection, MigrationItem, MigrationLibrary } from "../model.js";

const stripBraces = (value: string): string => value.replace(/[{}]/g, "");

// The record createBibtexEntry writes the entry from; the venue of the item is the journal of the record.
function toRecord(item: MigrationItem): PaperRecord {
  const { fields } = item;
  return {
    id: item.key, path: "", status: "unread", citeKey: item.citeKey ?? item.key, type: item.entryType, title: fields.title, authors: fields.authors, editors: fields.editors,
    year: fields.year, journal: fields.venue, publisher: fields.publisher, volume: fields.volume, issue: fields.issue, pages: fields.pages, edition: fields.edition, doi: fields.doi, url: fields.url,
    issn: fields.issn, isbn: fields.isbn, language: fields.language, summary: fields.abstract, keywords: item.keywords, tags: item.tags,
  };
}

// The inverse of parseBibFileField's unescaping.
const escapeFilePart = (value: string): string => value.replace(/[\\:;]/g, "\\$&");

function writeEntry(item: MigrationItem): string {
  const extra: string[] = [];
  if (item.notes.length > 0) { extra.push(`  annote = {${stripBraces(item.notes.map((note) => note.text).join("\n\n"))}}`); }
  if (item.attachments.length > 0) {
    const records = item.attachments.map((file) => `${escapeFilePart(file.title)}:${escapeFilePart(file.sourcePath)}:${escapeFilePart(file.mime)}`);
    extra.push(`  file = {${stripBraces(records.join(";"))}}`);
  }
  const entry = createBibtexEntry(toRecord(item), { includeFile: false });
  return extra.length === 0 ? entry : `${entry.slice(0, -2)},\n${extra.join(",\n")}\n}`;
}

// In a group line a backslash is doubled and `;`, which the reader splits on even unescaped, becomes a comma.
const escapeGroupText = (value: string): string => value.replace(/\\/g, "\\\\").replace(/;/g, ",");

function writeGroupLines(collections: readonly MigrationCollection[], items: readonly MigrationItem[], level: number): string[] {
  return collections.flatMap((collection) => {
    const keys = items.filter((item) => item.collectionKeys.includes(collection.key)).map((item) => escapeGroupText(item.citeKey ?? item.key));
    const line = `${level} ExplicitGroup:${escapeGroupText(collection.name)}\\;0\\;${keys.join("\\;")}\\;;`;
    return [line, ...writeGroupLines(collection.children, items, level + 1)];
  });
}

/** @returns the BibTeX text of `library`: entries separated by a blank line, then, when there are collections, the JabRef `groupsversion` and `groupstree` comments. */
export function writeBibtexLibrary(library: MigrationLibrary): string {
  const blocks = library.items.map(writeEntry);
  if (library.collections.length > 0) {
    blocks.push("@comment{jabref-meta: groupsversion:3;}");
    blocks.push(["@comment{jabref-meta: groupstree:", "0 AllEntriesGroup:;", ...writeGroupLines(library.collections, library.items, 1), "}"].join("\n"));
  }
  return `${blocks.join("\n\n")}\n`;
}
