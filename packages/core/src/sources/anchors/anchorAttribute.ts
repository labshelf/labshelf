/** The `code` form of a note's `anchor` attribute: how lines of a source's text file are written, read back and said in words. */
// CONTRACT: documents/contracts/qmd-items.md#anchors
import { checkRelativePath } from "../../path/relativePath.js";
import type { LineRange } from "./textLines.js";

/** What the attribute holds. The quote is not in it: `restoreTextAnchor` reads it from the pinned file. */
export interface TextAnchorRef {
  /** Relative to the source's root, "/"-separated. */
  path: string;
  lines: LineRange;
  /** The first 12 lowercase hex characters of the SHA-256 of the lines joined by LF, without the last line's ending. */
  hash: string;
  /** The innermost declaration or heading around the lines, as `outlineSymbols` names it. */
  symbol?: string;
}

const FORM = /^code ([^\s#]+)#L([1-9]\d{0,8})-L([1-9]\d{0,8}) ([0-9a-f]{12})(?: sym=(\S+))?$/;
// White space, invisible characters, and what has a meaning in the form or in a div's attributes.
const ESCAPED = /[\p{Z}\p{Cc}\p{Cf}%#"\\{}]/gu;

const encode = (text: string): string => text.replace(ESCAPED, (char) => encodeURIComponent(char));

function decode(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    // A malformed escape makes the anchor one in no known form.
    return undefined;
  }
}

/** Throws on a path the form cannot hold. */
export function assertAnchorPath(path: string): void {
  const problem = checkRelativePath(path) ?? (/\p{Cs}/u.test(path) ? "is not valid Unicode" : undefined);
  if (problem) { throw new Error(`Text anchor: the path "${path}" ${problem}`); }
}

/** `code <path>#L<start>-L<end> <hash> [sym=<symbol>]`. Throws on an anchor the form cannot hold. */
export function formatTextAnchor(anchor: TextAnchorRef): string {
  assertAnchorPath(anchor.path);
  const text = `code ${encode(anchor.path)}#L${anchor.lines.start}-L${anchor.lines.end} ${anchor.hash}${anchor.symbol ? ` sym=${encode(anchor.symbol)}` : ""}`;
  if (!parseTextAnchor(text)) { throw new Error(`Text anchor: invalid lines, hash or symbol in "${text}"`); }
  return text;
}

/** @returns undefined for any other form, and for a path that could leave the source's folder */
export function parseTextAnchor(attribute: string): TextAnchorRef | undefined {
  const match = FORM.exec(attribute);
  if (!match) { return undefined; }
  const path = decode(match[1]!);
  const symbol = match[5] === undefined ? undefined : decode(match[5]);
  const lines = { start: Number(match[2]), end: Number(match[3]) };
  if (path === undefined || checkRelativePath(path) || lines.end < lines.start || (match[5] !== undefined && symbol === undefined)) { return undefined; }
  return { path, lines, hash: match[4]!, ...(symbol && { symbol }) };
}

/** `line 10` or `lines 10-14`. */
export function formatLineRange({ start, end }: LineRange): string {
  return end > start ? `lines ${start}-${end}` : `line ${start}`;
}

/** Where the anchor points, for the reader of a note: `src/Main.lean, lines 10-14`. */
export function describeTextAnchor(anchor: Pick<TextAnchorRef, "path" | "lines">): string {
  return `${anchor.path}, ${formatLineRange(anchor.lines)}`;
}
