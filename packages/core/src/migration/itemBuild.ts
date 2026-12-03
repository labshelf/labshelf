/** Builds the items, fields and libraries the flat-format readers (BibTeX, RIS, CSL-JSON) share. */

import { extractArxivIdentifierFromDoi, extractArxivIdentifierFromUrl } from "../import/index.js";
import type { MigrationFields, MigrationItem, MigrationLibrary, MigrationNote, MigrationSourceKind } from "./model.js";

/** Matches the opening or closing tag of common HTML markup; text that has one is a note in HTML. */
export const HTML_TAG = /<\/?(p|div|br|span|h[1-6]|ul|ol|li|b|i|strong|em|a|blockquote|pre|code|table)\b/i;

/** The parts of a MigrationItem a reader derives; the rest of the item is the same for every reader of a flat file. */
export interface ItemParts {
  key: string;
  entryType: string;
  fields: MigrationFields;
  citeKey: string | undefined;
  tags: string[];
  notes: MigrationNote[];
  attachments: MigrationItem["attachments"];
}

/** @returns the fields with `base` first and every defined value of `optional` added; undefined values are left out. */
export function buildMigrationFields(base: Pick<MigrationFields, "title" | "authors">, editors: string[], optional: Partial<Record<keyof MigrationFields, string | number | undefined>>): MigrationFields {
  const fields: MigrationFields = { ...base, ...(editors.length > 0 ? { editors } : {}) };
  for (const [name, value] of Object.entries(optional)) {
    if (value !== undefined) { Object.assign(fields, { [name]: value }); }
  }
  return fields;
}

/** @returns the arXiv identifier an arxiv.org URL or an arXiv DOI names, if any. */
export function deriveArxiv(urls: string[], doi: string | undefined): string | undefined {
  for (const url of urls) {
    const found = extractArxivIdentifierFromUrl(url);
    if (found !== undefined) { return found; }
  }
  return extractArxivIdentifierFromDoi(doi);
}

/** @returns `key`, or `key#2`, `key#3` … when `taken` already holds it; the result is added to `taken`. */
export function uniqueKey(key: string, taken: Set<string>): string {
  let candidate = key;
  for (let n = 2; taken.has(candidate); n++) { candidate = `${key}#${n}`; }
  taken.add(candidate);
  return candidate;
}

/** @returns the item for `parts` with no keywords, collections or annotations (flat formats have none). */
export function makeItem(parts: ItemParts): MigrationItem {
  return { ...parts, keywords: [], collectionKeys: [], annotations: [] };
}

/** @returns the library holding `items`; `kind` defaults to `defaultKind`. */
export function makeLibrary(items: MigrationItem[], problems: MigrationLibrary["problems"], options: { name: string; kind?: MigrationSourceKind | undefined }, defaultKind: MigrationSourceKind): MigrationLibrary {
  return { source: { kind: options.kind ?? defaultKind, name: options.name }, collections: [], items, problems };
}
