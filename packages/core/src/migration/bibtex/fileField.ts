/** Reads the BibTeX `file` field: Zotero's `title:path:mime` records, JabRef's and Mendeley's `:path:type` records and plain paths. */

import type { MigrationAttachment } from "../model.js";

const TYPE_NAME = /^[A-Za-z]+(\/[\w.+-]+)?$/;
const ABSOLUTE_ROOT = /^(Users|home|Volumes)\//;

// Splits on `separator` unless a backslash precedes it, so `\;` and `\:` stay inside a part.
function splitUnescaped(text: string, separator: string): string[] {
  const parts: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "\\" && i + 1 < text.length) { current += char + text[i + 1]!; i += 1; }
    else if (char === separator) { parts.push(current); current = ""; }
    else { current += char; }
  }
  parts.push(current);
  return parts;
}

function unescapePart(part: string): string {
  return part.replace(/\\([:;\\])/g, "$1");
}

function deriveMime(type: string, path: string): string {
  const lowerType = type.toLowerCase();
  const lowerPath = path.toLowerCase();
  if (lowerType === "pdf" || lowerPath.endsWith(".pdf")) { return "application/pdf"; }
  if (type.includes("/")) { return type; }
  if (/\.html?$/.test(lowerPath)) { return "text/html"; }
  if (lowerPath.endsWith(".epub")) { return "application/epub+zip"; }
  return "application/octet-stream";
}

/** One attachment for a bare path (the `pdf` and `path` fields); undefined for an empty path. */
export function attachmentFromPath(path: string): MigrationAttachment | undefined {
  return buildAttachment("", path.trim(), "");
}

function buildAttachment(title: string, rawPath: string, type: string): MigrationAttachment | undefined {
  const path = ABSOLUTE_ROOT.test(rawPath) ? `/${rawPath}` : rawPath;
  return path === "" ? undefined : { title, sourcePath: path, mime: deriveMime(type, path) };
}

function parseRecord(record: string): MigrationAttachment | undefined {
  const parts = splitUnescaped(record, ":").map(unescapePart);
  if (parts.every((part) => part === "")) { return undefined; }
  if (parts.length === 1) { return buildAttachment("", parts[0]!, ""); }
  if (parts.length === 2) {
    const [first, second] = parts as [string, string];
    return TYPE_NAME.test(second) ? buildAttachment("", first, second) : buildAttachment(first, second, "");
  }
  return buildAttachment(parts[0]!, parts.slice(1, -1).join(":"), parts.at(-1)!);
}

/** @returns the attachments a `file` field names, in order; empty records and records without a path are dropped. */
export function parseBibFileField(value: string): MigrationAttachment[] {
  const cleaned = value.replace(/\$\\backslash\$/g, "\\").replace(/\{\\_\}|\\_/g, "_").replace(/\\~\{\}/g, "~");
  return splitUnescaped(cleaned, ";").map(parseRecord).filter((attachment): attachment is MigrationAttachment => attachment !== undefined);
}
