/** Reads RIS text (Zotero, Mendeley, Paperpile, EndNote and publisher exports) into a MigrationLibrary. */

import { extractDoi } from "../../import/index.js";
import { attachmentFromPath } from "../bibtex/fileField.js";
import { HTML_TAG, buildMigrationFields, deriveArxiv, makeItem, makeLibrary, uniqueKey } from "../itemBuild.js";
import type { MigrationItem, MigrationLibrary, MigrationNote, MigrationSourceKind } from "../model.js";

const TAG_LINE = /^([A-Z][A-Z0-9]) {1,2}- ?(.*)$/;
const ISSN = /^\d{4}-?\d{3}[\dXx]$/;
const NEWLINE_TAGS = new Set(["AB", "N2", "N1"]);
const ENTRY_TYPES: ReadonlyMap<string, string> = new Map([
  ["JOUR", "article"], ["EJOUR", "article"], ["MGZN", "article"], ["NEWS", "article"], ["JFULL", "article"],
  ["BOOK", "book"], ["EBOOK", "book"], ["EDBOOK", "book"],
  ["CHAP", "incollection"], ["ECHAP", "incollection"],
  ["CONF", "inproceedings"], ["CPAPER", "inproceedings"],
  ["THES", "phdthesis"], ["RPRT", "techreport"],
  ["UNPB", "unpublished"], ["MANSCPT", "unpublished"],
]);

type RisRecord = Map<string, string[]>;

function parseRecords(text: string): RisRecord[] {
  const records: RisRecord[] = [];
  let current: RisRecord | undefined;
  let last: { tag: string; values: string[] } | undefined;
  for (const line of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const match = TAG_LINE.exec(line);
    if (match === null) {
      if (line.trim() !== "" && last !== undefined) { last.values[last.values.length - 1] += `${NEWLINE_TAGS.has(last.tag) ? "\n" : " "}${line}`; }
      continue;
    }
    const [, tag, value] = match as unknown as [string, string, string];
    if (tag === "TY") { current = new Map(); records.push(current); }
    if (tag === "ER") { current = undefined; last = undefined; continue; }
    if (current === undefined) { continue; }
    const values = current.get(tag) ?? [];
    current.set(tag, values);
    values.push(value);
    last = { tag, values };
  }
  return records;
}

function deriveName(raw: string): string | undefined {
  const parts = raw.split(",").map((part) => part.trim()).filter((part) => part !== "");
  if (parts.length < 2) { return parts[0]; }
  const [family, given, ...suffix] = parts as [string, string, ...string[]];
  return [given, family, ...suffix].join(" ");
}

function deriveFileUri(value: string): string {
  if (!/^file:\/\//i.test(value)) { return value; }
  const path = value.replace(/^file:\/\/(localhost)?/i, "").replace(/^\/(?=[A-Za-z]:)/, "");
  try { return decodeURIComponent(path); } catch { return path; }
}

function deriveItem(record: RisRecord, position: number, taken: Set<string>, problems: MigrationLibrary["problems"]): MigrationItem {
  const values = (...tags: string[]): string[] => tags.flatMap((tag) => (record.get(tag) ?? []).map((value) => value.trim()).filter((value) => value !== ""));
  const pick = (...tags: string[]): string | undefined => values(...tags)[0];
  const names = (...tags: string[]): string[] => values(...tags).map(deriveName).filter((name): name is string => name !== undefined);
  const id = pick("ID");
  const key = uniqueKey(id ?? `ris-${position}`, taken);
  const title = pick("TI", "T1", "CT");
  if (title === undefined) { problems.push({ itemKey: key, message: "No title" }); }
  const start = pick("SP");
  const end = pick("EP");
  const pages = start !== undefined && end !== undefined && end !== start ? `${start}-${end}` : start ?? end;
  const doi = extractDoi(pick("DO", "DI"));
  const urls = values("UR");
  const serial = pick("SN");
  const year = /\d{4}/.exec(pick("PY", "Y1", "DA") ?? "")?.[0];
  const fields = buildMigrationFields({ title: title ?? key, authors: names("AU", "A1") }, names("A2", "ED"), {
    year: year === undefined ? undefined : Number(year),
    venue: pick("JO", "JF", "T2", "JA", "J2"),
    publisher: pick("PB"),
    volume: pick("VL"),
    issue: pick("IS"),
    pages,
    doi,
    url: urls[0],
    issn: serial !== undefined && ISSN.test(serial) ? serial : undefined,
    isbn: serial !== undefined && !ISSN.test(serial) ? serial : undefined,
    language: pick("LA"),
    abstract: pick("AB", "N2"),
    arxiv: deriveArxiv(urls, doi),
  });
  const tags = new Set(values("KW").flatMap((line) => line.split(";").map((tag) => tag.trim())).filter((tag) => tag !== ""));
  const notes = values("N1").map((text): MigrationNote => ({ format: HTML_TAG.test(text) ? "html" : "markdown", text }));
  const attachments = values("L1", "L4").map((path) => attachmentFromPath(deriveFileUri(path))).filter((attachment) => attachment !== undefined);
  return makeItem({ key, entryType: ENTRY_TYPES.get(pick("TY")?.toUpperCase() ?? "") ?? "misc", fields, citeKey: id, tags: [...tags], notes, attachments });
}

/** @returns the library the RIS `text` holds; a record needs no ER line at the end of the file. `kind` defaults to `ris`. */
export function readRisLibrary(text: string, options: { name: string; kind?: MigrationSourceKind | undefined }): MigrationLibrary {
  const problems: MigrationLibrary["problems"] = [];
  const taken = new Set<string>();
  const items = parseRecords(text).map((record, at) => deriveItem(record, at + 1, taken, problems));
  return makeLibrary(items, problems, options, "ris");
}
