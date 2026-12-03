/** Writes a MigrationLibrary as RIS (CRLF lines, one record per item) that readRisLibrary reads back. */

import { normalizeTags, splitName } from "../../library/record.js";
import type { MigrationItem, MigrationLibrary } from "../model.js";

const TYPES: Readonly<Record<string, string>> = {
  article: "JOUR", book: "BOOK", incollection: "CHAP", inproceedings: "CONF", phdthesis: "THES", techreport: "RPRT", unpublished: "UNPB",
};

/** @returns `Family, Given` of a name, the family alone when there is no given name. */
function risName(raw: string): string {
  const { family, given } = splitName(raw);
  return given === "" ? family : `${family}, ${given}`;
}

// Writes one line per non-blank line of `value` (the reader joins them back with \n); other tags have newlines turned into a space.
function tagLines(tag: string, value: string | undefined, keepLines: boolean): string[] {
  if (value === undefined || value.trim() === "") { return []; }
  if (!keepLines) { return [`${tag}  - ${value.replace(/\s*[\r\n]+\s*/g, " ").trim()}`]; }
  const [first = "", ...rest] = value.split(/\r\n|\r|\n/).filter((line) => line.trim() !== "");
  return [`${tag}  - ${first}`, ...rest];
}

function writeRecord(item: MigrationItem): string {
  const { fields } = item;
  const [start, ...more] = (fields.pages ?? "").split("-");
  const one = (tag: string, value: string | number | undefined): string[] => tagLines(tag, value === undefined ? undefined : String(value), false);
  const each = (tag: string, values: readonly string[]): string[] => values.flatMap((value) => one(tag, value));
  const lines = [
    `TY  - ${TYPES[item.entryType] ?? "GEN"}`,
    ...one("ID", item.citeKey ?? item.key),
    ...one("TI", fields.title),
    ...each("AU", fields.authors.map(risName)),
    ...each("A2", (fields.editors ?? []).map(risName)),
    ...one("PY", fields.year),
    ...one(item.entryType === "article" ? "JO" : "T2", fields.venue),
    ...one("VL", fields.volume),
    ...one("IS", fields.issue),
    ...one("SP", start),
    ...one("EP", more.length > 0 ? more.join("-") : undefined),
    ...one("DO", fields.doi),
    ...one("UR", fields.url),
    ...tagLines("AB", fields.abstract, true),
    ...one("SN", fields.issn ?? fields.isbn),
    ...one("PB", fields.publisher),
    ...one("LA", fields.language),
    ...each("KW", normalizeTags([...item.keywords, ...item.tags])),
    ...item.notes.flatMap((note) => tagLines("N1", note.text, true)),
    ...each("L1", item.attachments.map((file) => file.sourcePath)),
    "ER  - ",
  ];
  return `${lines.join("\r\n")}\r\n\r\n`;
}

/** @returns the RIS text of `library`: `TAG  - value` lines ending with CRLF, each record closed by `ER  - ` and a blank line. */
export function writeRisLibrary(library: MigrationLibrary): string {
  return library.items.map(writeRecord).join("");
}
