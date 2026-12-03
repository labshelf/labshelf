/** Reads CSL-JSON text (Zotero, Mendeley, Paperpile and pandoc exports) into a MigrationLibrary with the same fields the BibTeX and RIS readers give. */

import { extractDoi } from "../../import/index.js";
import type { MigrationItem, MigrationLibrary, MigrationNote, MigrationSourceKind } from "../model.js";
import { buildMigrationFields, deriveArxiv, makeItem, makeLibrary, uniqueKey } from "../itemBuild.js";

type CslItem = Record<string, unknown>;

const ENTRY_TYPES: ReadonlyMap<string, string> = new Map([
  ["article-journal", "article"], ["article", "article"], ["article-magazine", "article"], ["article-newspaper", "article"], ["review", "article"], ["review-book", "article"],
  ["book", "book"], ["classic", "book"], ["collection", "book"], ["periodical", "book"],
  ["chapter", "incollection"], ["entry", "incollection"], ["entry-dictionary", "incollection"], ["entry-encyclopedia", "incollection"],
  ["paper-conference", "inproceedings"], ["thesis", "phdthesis"], ["report", "techreport"], ["manuscript", "unpublished"],
]);

const isRecord = (value: unknown): value is CslItem => typeof value === "object" && value !== null && !Array.isArray(value);

// A string (trimmed) or number as text; the first element of an array; undefined for anything else or an empty string.
function text(value: unknown): string | undefined {
  if (Array.isArray(value)) { return text(value[0]); }
  const found = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  return found === "" ? undefined : found;
}

function names(value: unknown): string[] {
  if (!Array.isArray(value)) { return []; }
  return value.filter(isRecord).map((person) => text(person.literal) ?? [text(person.given), text(person.family)].filter((part) => part !== undefined).join(" ")).filter((name) => name !== "");
}

function year(issued: unknown): number | undefined {
  if (!isRecord(issued)) { return undefined; }
  const parts = issued["date-parts"];
  const first = Array.isArray(parts) && Array.isArray(parts[0]) ? text(parts[0][0]) : undefined;
  for (const raw of [first, text(issued.raw), text(issued.literal)]) {
    const found = raw === undefined ? undefined : /\d{4}/.exec(raw)?.[0];
    if (found !== undefined) { return Number(found); }
  }
  return undefined;
}

function tags(value: unknown): string[] {
  const parts = typeof value === "string" ? value.split(/\s*[,;]\s*/) : Array.isArray(value) ? value.map(text) : [];
  return [...new Set(parts.map((part) => part?.trim() ?? "").filter((part) => part !== ""))];
}

function deriveItem(item: CslItem, position: number, taken: Set<string>, problems: MigrationLibrary["problems"]): MigrationItem {
  const id = text(item.id);
  const key = uniqueKey(id ?? `csl-${position}`, taken);
  const title = text(item.title);
  if (title === undefined) { problems.push({ itemKey: key, message: "No title" }); }
  const doi = extractDoi(text(item.DOI));
  const url = text(item.URL);
  const note = text(item.note);
  const idIsKey = id !== undefined && /^[\w:.-]+$/.test(id) && !/^[a-z][\w+.-]*:\/\//i.test(id);
  const fields = buildMigrationFields({ title: title ?? key, authors: names(item.author) }, names(item.editor), {
    year: year(item.issued),
    venue: text(item["container-title"]),
    publisher: text(item.publisher),
    volume: text(item.volume),
    issue: text(item.issue),
    pages: text(item.page),
    doi,
    url,
    issn: text(item.ISSN),
    isbn: text(item.ISBN),
    language: text(item.language),
    abstract: text(item.abstract),
    arxiv: deriveArxiv(url === undefined ? [] : [url], doi),
  });
  const notes: MigrationNote[] = note === undefined ? [] : [{ format: "markdown", text: note }];
  const citeKey = text(item["citation-key"]) ?? text(item.citationKey) ?? (idIsKey ? id : undefined);
  return makeItem({ key, entryType: ENTRY_TYPES.get(text(item.type) ?? "") ?? "misc", fields, citeKey, tags: tags(item.keyword), notes, attachments: [] });
}

function itemsOf(parsed: unknown): CslItem[] | string {
  if (Array.isArray(parsed)) { return parsed.filter(isRecord); }
  if (isRecord(parsed)) { return Array.isArray(parsed.items) ? parsed.items.filter(isRecord) : [parsed]; }
  return "expected an array of items or one item";
}

/** @returns the library the CSL-JSON `text` holds; text that is not CSL-JSON gives no items and one problem, never an exception. `kind` defaults to `csl`. */
export function readCslLibrary(text: string, options: { name: string; kind?: MigrationSourceKind | undefined }): MigrationLibrary {
  let found: CslItem[] | string;
  try { found = itemsOf(JSON.parse(text) as unknown); } catch (error) { found = error instanceof Error ? error.message : "invalid JSON"; }
  if (typeof found === "string") { return makeLibrary([], [{ message: `Not a CSL-JSON file: ${found}` }], options, "csl"); }
  const problems: MigrationLibrary["problems"] = [];
  const taken = new Set<string>();
  return makeLibrary(found.map((item, at) => deriveItem(item, at + 1, taken, problems)), problems, options, "csl");
}
