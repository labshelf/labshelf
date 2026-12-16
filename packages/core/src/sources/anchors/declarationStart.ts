/** Starts the lines of a changed declaration at the same kind of line as the anchored ones: doc comment, attribute or the declaration. */
import { outlineSymbols } from "./outlineSymbols.js";
import type { TextAnchor } from "./textAnchor.js";
import type { LineRange } from "./textLines.js";

const ATTRIBUTE = /^@(?:\[[^\]]*\]|[\w.]+(?:\(.*\))?)$/;
const COMMENT = /^(?:\/-|\/\/|\/\*|--|#(?!\[))/;

/**
 * Leaves the doc comment and the attributes above a declaration out of the range when the anchored lines started below
 * theirs, since a comment is also counted into a declaration that had none. Any other anchor keeps the range.
 */
export function alignDeclarationStart(anchor: TextAnchor, lines: readonly string[], range: LineRange): LineRange {
  const first = anchor.quote.exact.split("\n", 1)[0]!.trim();
  if (COMMENT.test(first) || outlineSymbols(anchor.path, anchor.quote.exact)[0]?.lines.start !== 1) { return range; }
  const lineAt = (number: number): string => lines[number - 1]!.trim();
  let start = range.start;
  if (lineAt(start).startsWith("/-")) {
    while (start < range.end && !lineAt(start).endsWith("-/")) { start++; }
    start++;
  }
  while (start < range.end && lineAt(start) === "") { start++; }
  if (!ATTRIBUTE.test(first)) { while (start < range.end && ATTRIBUTE.test(lineAt(start))) { start++; } }
  return start <= range.end ? { start, end: range.end } : range;
}
