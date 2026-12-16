/** Rewrites the uses of a renamed cite key: citations in a LaTeX, Typst or notebook source, labshelf: links in a note, and the `papers` entries of labshelf.yaml. Pure; hosts read and write the files. */
import { findPaperLinkMatches, formatPaperLink } from "../../library/record.js";
import type { ListedPaper, SourceMarkup } from "../project/index.js";
import { findCiteKeyOccurrences } from "./citeKeys.js";

/** The rewritten text and how many uses of the old key it replaced; `text` is the input when `count` is 0. */
export interface RenameResult {
  text: string;
  count: number;
}

// Replaces ranges back to front, so earlier offsets stay valid.
function splice(text: string, ranges: readonly { start: number; end: number; replacement: string }[]): string {
  let next = text;
  for (const range of [...ranges].sort((a, b) => b.start - a.start)) {
    next = next.slice(0, range.start) + range.replacement + next.slice(range.end);
  }
  return next;
}

/** Every citation of `oldKey` in a source becomes `newKey`; comments and other keys stay as written. */
export function renameInSource(text: string, format: SourceMarkup, oldKey: string, newKey: string): RenameResult {
  const ranges = findCiteKeyOccurrences(format, text)
    .filter((cited) => cited.key === oldKey)
    .map((cited) => ({ start: cited.start, end: cited.end, replacement: newKey }));
  return { text: ranges.length ? splice(text, ranges) : text, count: ranges.length };
}

// CONTRACT: documents/contracts/links.md#grammar
/** Every labshelf: link to `oldKey` in a note now names `newKey`, keeping its page and region and a web+labshelf: prefix as written. */
export function renameInNoteText(text: string, oldKey: string, newKey: string): RenameResult {
  const ranges = findPaperLinkMatches(text)
    .filter((match) => match.link.citeKey === oldKey)
    .map((match) => {
      const prefix = text.startsWith("web+", match.start) ? "web+" : "";
      return { start: match.start, end: match.end, replacement: prefix + formatPaperLink({ ...match.link, citeKey: newKey }) };
    });
  return { text: ranges.length ? splice(text, ranges) : text, count: ranges.length };
}

/** The `papers` list of labshelf.yaml with `oldKey` renamed, or undefined when no entry has it. An entry already listing `newKey` absorbs the old one. */
export function renameInListedPapers(listed: readonly ListedPaper[], oldKey: string, newKey: string): ListedPaper[] | undefined {
  if (!listed.some((entry) => entry.key === oldKey)) { return undefined; }
  const hasNew = listed.some((entry) => entry.key === newKey);
  return listed.flatMap((entry) => entry.key !== oldKey ? [entry] : hasNew ? [] : [{ ...entry, key: newKey }]);
}
