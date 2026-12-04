/** Reads .bib text (Zotero, Better BibTeX, Mendeley, Paperpile and JabRef exports) into a MigrationLibrary: fields, tags, notes, attachments and JabRef groups. */

import { extractDoi, normalizeArxivIdentifier } from "../../import/index.js";
import { parseBibEntries, parseBibStrings, type BibEntry } from "../../writing/citations/bibliography.js";
import { HTML_TAG, buildMigrationFields, deriveArxiv, makeLibrary, uniqueKey } from "../itemBuild.js";
import { deriveBibtexEntryType, type MigrationAttachment, type MigrationFields, type MigrationItem, type MigrationLibrary, type MigrationNote, type MigrationSourceKind } from "../model.js";
import { attachmentFromPath, parseBibFileField } from "./fileField.js";
import { readJabrefGroups } from "./jabrefGroups.js";
import { balancedGroupEnd, decodeLatex } from "./latex.js";

const NOTE_FIELDS = ["annote", "note", "comment", "review", "notes"];
const TAG_FIELDS = ["keywords", "keyword", "mendeley-tags"];
const DATE_ADDED_FIELDS = ["timestamp", "date-added", "creationdate"];

// Splits on `separator` at brace depth 0, so a braced name such as `{Barnes and Noble, Inc.}` stays whole.
function splitOutsideBraces(text: string, separator: RegExp): string[] {
  const sticky = new RegExp(separator.source, "y");
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") { i += 1; continue; }
    if (text[i] === "{") { depth += 1; } else if (text[i] === "}") { depth = Math.max(0, depth - 1); }
    else if (depth === 0) {
      sticky.lastIndex = i;
      const match = sticky.exec(text);
      if (match && match[0] !== "") { parts.push(text.slice(start, i)); i += match[0].length - 1; start = i + 1; }
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function deriveName(raw: string): string | undefined {
  const name = raw.trim();
  if (name === "" || name === "others") { return undefined; }
  if (name.startsWith("{") && balancedGroupEnd(name, 0) === name.length) { return decodeLatex(name) || undefined; }
  const parts = splitOutsideBraces(name, /,/).map((part) => decodeLatex(part)).filter((part) => part !== "");
  if (parts.length < 2) { return parts[0]; }
  const [family, ...rest] = parts as [string, ...string[]];
  // `Family, Jr, Given` has the given name last.
  const given = rest.at(-1)!;
  const suffix = rest.slice(0, -1);
  return [given, family, ...suffix].join(" ");
}

function deriveNames(raw: string | undefined): string[] {
  if (raw === undefined) { return []; }
  return splitOutsideBraces(raw, /\s+and\s+/).map(deriveName).filter((name): name is string => name !== undefined);
}

function deriveYear(...raws: Array<string | undefined>): number | undefined {
  for (const raw of raws) {
    const found = raw === undefined ? undefined : /\d{4}/.exec(raw)?.[0];
    if (found !== undefined) { return Number(found); }
  }
  return undefined;
}

function deriveNotes(entry: BibEntry): MigrationNote[] {
  const notes: MigrationNote[] = [];
  for (const name of NOTE_FIELDS) {
    const raw = entry.fields.get(name)?.trim() ?? "";
    if (raw === "") { continue; }
    if (HTML_TAG.test(raw)) { notes.push({ format: "html", text: raw }); continue; }
    const text = decodeLatex(raw);
    if (text !== "") { notes.push({ format: "markdown", text }); }
  }
  return notes;
}

function deriveTags(entry: BibEntry): string[] {
  const tags = new Set<string>();
  for (const name of TAG_FIELDS) {
    for (const tag of decodeLatex(entry.fields.get(name) ?? "").split(/\s*[,;]\s*/)) {
      if (tag.trim() !== "") { tags.add(tag.trim()); }
    }
  }
  return [...tags];
}

function deriveAttachments(entry: BibEntry): MigrationAttachment[] {
  const found = [...parseBibFileField(entry.fields.get("file") ?? "")];
  for (const name of ["pdf", "path"]) {
    const attachment = attachmentFromPath(entry.fields.get(name) ?? "");
    if (attachment) { found.push(attachment); }
  }
  return found.filter((attachment, at) => found.findIndex((other) => other.sourcePath === attachment.sourcePath) === at);
}

function deriveDateAdded(entry: BibEntry): string | undefined {
  for (const name of DATE_ADDED_FIELDS) {
    const value = entry.fields.get(name)?.trim();
    if (value !== undefined && /^\d{4}-\d{2}-\d{2}/.test(value)) { return value; }
  }
  return undefined;
}

function deriveFields(entry: BibEntry, problems: string[]): MigrationFields {
  const raw = (name: string): string => entry.fields.get(name)?.trim() ?? "";
  const text = (...names: string[]): string | undefined => {
    for (const name of names) {
      const value = decodeLatex(raw(name));
      if (value !== "") { return value; }
    }
    return undefined;
  };
  const title = text("title");
  if (title === undefined) { problems.push("No title"); }
  const doi = extractDoi(raw("doi"));
  const url = raw("url") || undefined;
  const archive = `${raw("archiveprefix")} ${raw("eprinttype")}`;
  const eprint = raw("eprint");
  const arxiv = /arxiv/i.test(archive) && eprint !== "" ? normalizeArxivIdentifier(eprint) ?? eprint : undefined;
  // A range keeps the BibTeX en dash "--" so bib.bib writes it back as the source had it.
  const pages = decodeLatex(raw("pages")).replace(/\s*[–—]\s*/g, "--") || undefined;
  const editors = deriveNames(entry.fields.get("editor"));
  const optional: Partial<Record<keyof MigrationFields, string | number | undefined>> = {
    year: deriveYear(raw("year"), raw("date")),
    venue: text("journal", "journaltitle", "booktitle"),
    publisher: text("publisher", "school", "institution"),
    volume: text("volume"),
    issue: text("number", "issue"),
    pages,
    edition: text("edition"),
    doi,
    url,
    issn: text("issn"),
    isbn: text("isbn"),
    language: text("language", "langid"),
    abstract: text("abstract"),
    arxiv: arxiv ?? deriveArxiv(url ? [url] : [], doi),
  };
  return buildMigrationFields({ title: title ?? entry.key, authors: deriveNames(entry.fields.get("author")) }, editors, optional);
}

/** @returns the library the .bib `text` holds; malformed entries are skipped, never thrown on. `kind` defaults to `bibtex`. */
export function readBibtexLibrary(text: string, options: { name: string; kind?: MigrationSourceKind | undefined }): MigrationLibrary {
  const entries = parseBibEntries(text, { strings: parseBibStrings(text) });
  const { collections, membership } = readJabrefGroups(text, entries.map((entry) => ({ key: entry.key, groups: entry.fields.get("groups") })));
  const problems: MigrationLibrary["problems"] = [];
  const items: MigrationItem[] = [];
  const taken = new Set<string>();
  for (const entry of entries) {
    const key = uniqueKey(entry.key, taken);
    const fieldProblems: string[] = [];
    const fields = deriveFields(entry, fieldProblems);
    for (const message of fieldProblems) { problems.push({ itemKey: key, message }); }
    const dateAdded = deriveDateAdded(entry);
    items.push({
      key,
      entryType: deriveBibtexEntryType(entry.type),
      fields,
      citeKey: entry.key,
      tags: deriveTags(entry),
      keywords: [],
      collectionKeys: membership.get(entry.key) ?? [],
      notes: deriveNotes(entry),
      attachments: deriveAttachments(entry),
      annotations: [],
      ...(dateAdded === undefined ? {} : { dateAdded }),
    });
  }
  return { ...makeLibrary(items, problems, options, "bibtex"), collections };
}
