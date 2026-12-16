/** Turns the notes.qmd of a paper into Markdown for the export zip and into the comments that go into highlights embedded in the PDF. */

import { parseItemFile, type ParsedAnchor } from "../../qmd/item/itemFile.js";
import { describeTextAnchor } from "../../sources/index.js";

export interface NotePart { text: string; anchor?: ParsedAnchor | undefined; created?: string | undefined }

/**
 * The notesText rule of qmd/paperNotes.ts, one part per segment: LF endings, leading and trailing newlines dropped, blank segments skipped.
 * @returns the kept segments of `notesQmd` in file order; loose text has no anchor.
 */
export function readNoteParts(notesQmd: string): NotePart[] {
  const parts: NotePart[] = [];
  for (const segment of parseItemFile(notesQmd).segments) {
    const text = (segment.kind === "loose" ? segment.text : segment.body).replace(/\r\n|\r/g, "\n").replace(/^\n+|\n+$/g, "");
    if (text.trim() === "") { continue; }
    parts.push(segment.kind === "loose" ? { text } : { text, anchor: segment.anchor, created: segment.created });
  }
  return parts;
}

function suffixOf(anchor: ParsedAnchor | undefined): string {
  if (anchor?.kind === "point" || anchor?.kind === "box") { return ` — page ${anchor.page}`; }
  if (anchor?.kind === "code") { return ` — ${describeTextAnchor(anchor)}`; }
  return anchor?.kind === "highlight" ? " — on a highlight" : "";
}

/** @returns `# <title>` and one `## Note <n>` section per non-blank note of `notesQmd`, ending in one newline; '' when there is no note. */
export function formatNotesMarkdown(notesQmd: string, title: string): string {
  const parts = readNoteParts(notesQmd);
  if (parts.length === 0) { return ""; }
  const lines = [`# ${title}`, ""];
  parts.forEach((part, index) => { lines.push(`## Note ${index + 1}${suffixOf(part.anchor)}`, "", part.text, ""); });
  return lines.join("\n");
}

/** @returns annotationId -> the bodies of the notes on that highlight, several joined by a blank line. */
export function deriveHighlightComments(notesQmd: string): Map<string, string> {
  const comments = new Map<string, string>();
  for (const { anchor, text } of readNoteParts(notesQmd)) {
    if (anchor?.kind !== "highlight") { continue; }
    const earlier = comments.get(anchor.annotationId);
    comments.set(anchor.annotationId, earlier === undefined ? text : `${earlier}\n\n${text}`);
  }
  return comments;
}
