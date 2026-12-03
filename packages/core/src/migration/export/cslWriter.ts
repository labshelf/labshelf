/** Writes a MigrationLibrary as CSL-JSON that readCslLibrary reads back. */

import { normalizeTags, splitName } from "../../library/record.js";
import type { MigrationItem, MigrationLibrary } from "../model.js";

const TYPES: Readonly<Record<string, string>> = {
  article: "article-journal", book: "book", incollection: "chapter", inproceedings: "paper-conference", phdthesis: "thesis", techreport: "report", unpublished: "manuscript",
};

const cslName = (raw: string): { family: string; given?: string } => {
  const { family, given } = splitName(raw);
  return given === "" ? { family } : { family, given };
};

function writeItem(item: MigrationItem): Record<string, unknown> {
  const { fields } = item;
  const keyword = normalizeTags([...item.tags, ...item.keywords]).join(", ");
  const values: Record<string, unknown> = {
    id: item.citeKey ?? item.key, "citation-key": item.citeKey ?? item.key, type: TYPES[item.entryType] ?? "document", title: fields.title,
    author: fields.authors.map(cslName), editor: (fields.editors ?? []).map(cslName),
    issued: fields.year === undefined ? undefined : { "date-parts": [[fields.year]] },
    "container-title": fields.venue, publisher: fields.publisher, volume: fields.volume, issue: fields.issue, page: fields.pages,
    DOI: fields.doi, URL: fields.url, ISSN: fields.issn, ISBN: fields.isbn, language: fields.language, abstract: fields.abstract,
    keyword: keyword === "" ? undefined : keyword, note: item.notes.length === 0 ? undefined : item.notes.map((note) => note.text).join("\n\n"),
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && !(Array.isArray(value) && value.length === 0)));
}

/** @returns the CSL-JSON text of `library`: an array of items, 2-space indent, a final newline. */
export function writeCslLibrary(library: MigrationLibrary): string {
  return `${JSON.stringify(library.items.map(writeItem), null, 2)}\n`;
}
