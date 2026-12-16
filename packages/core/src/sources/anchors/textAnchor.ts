/** An anchor into the lines of a source's text file: how it is made from the text and restored from what a note holds. */
// CONTRACT: documents/contracts/qmd-items.md#anchors
import { deriveTextSha256Hex } from "../../hash/contentHash.js";
import { assertAnchorPath, type TextAnchorRef } from "./anchorAttribute.js";
import { findSymbolAround, outlineSymbols } from "./outlineSymbols.js";
import { normalizeLineEndings, splitLines, type LineRange } from "./textLines.js";

export interface TextQuote {
  /** The anchored text with LF line breaks, or only its start when `truncated`. */
  exact: string;
  /** Set when `exact` is cut at {@link QUOTE_MAX_LENGTH}; the hash and the line count still cover the whole text. */
  truncated?: true;
  /** The text just before and after, at most {@link CONTEXT_LENGTH} characters each. */
  prefix: string;
  suffix: string;
}

export interface TextAnchor extends TextAnchorRef { quote: TextQuote }

export const QUOTE_MAX_LENGTH = 4000;
export const CONTEXT_LENGTH = 200;
const HASH_LENGTH = 12;

export async function deriveAnchorHash(lines: readonly string[]): Promise<string> {
  return (await deriveTextSha256Hex(lines.join("\n"))).slice(0, HASH_LENGTH);
}

const isRangeOf = (range: LineRange, lines: readonly string[]): boolean =>
  Number.isSafeInteger(range.start) && Number.isSafeInteger(range.end) && range.start >= 1 && range.end >= range.start && range.end <= lines.length;

/** @returns undefined when the lines are outside the text or hold only white space, since such an anchor could not be found again */
export async function createTextAnchor(text: string, path: string, range: LineRange): Promise<TextAnchor | undefined> {
  assertAnchorPath(path);
  const lines = splitLines(text);
  if (!isRangeOf(range, lines)) { return undefined; }
  const anchored = lines.slice(range.start - 1, range.end);
  if (anchored.every((line) => line.trim() === "")) { return undefined; }
  const symbol = findSymbolAround(outlineSymbols(path, text), range);
  return {
    path, lines: { start: range.start, end: range.end }, hash: await deriveAnchorHash(anchored),
    ...(symbol && { symbol: symbol.name }), quote: readQuote(lines, range),
  };
}

/** Gives an anchor read from a note its quote back. @returns undefined when the text is not the one the anchor was made on */
export async function restoreTextAnchor(ref: TextAnchorRef, pinnedText: string): Promise<TextAnchor | undefined> {
  const lines = splitLines(pinnedText);
  if (!isRangeOf(ref.lines, lines) || await deriveAnchorHash(lines.slice(ref.lines.start - 1, ref.lines.end)) !== ref.hash) { return undefined; }
  return { ...ref, quote: readQuote(lines, ref.lines) };
}

function readQuote(lines: readonly string[], range: LineRange): TextQuote {
  const whole = lines.slice(range.start - 1, range.end).join("\n");
  const exact = takeStart(whole, QUOTE_MAX_LENGTH);
  const before = lines.slice(Math.max(0, range.start - 1 - CONTEXT_LENGTH), range.start - 1).map((line) => `${line}\n`).join("");
  const after = lines.slice(range.end, range.end + CONTEXT_LENGTH).map((line) => `\n${line}`).join("");
  return { exact, ...(exact.length < whole.length && { truncated: true as const }), prefix: takeEnd(before, CONTEXT_LENGTH), suffix: takeStart(after, CONTEXT_LENGTH) };
}

/** At most `length` characters, never half of a surrogate pair. */
export function takeStart(text: string, length: number): string {
  return text.length <= length ? text : text.slice(0, /[\uD800-\uDBFF]/.test(text[length - 1]!) ? length - 1 : length);
}

function takeEnd(text: string, length: number): string {
  if (text.length <= length) { return text; }
  const from = text.length - length;
  return text.slice(/[\uDC00-\uDFFF]/.test(text[from]!) ? from + 1 : from);
}

/**
 * Whether a citation quotes the anchored lines: the quote equals them in full, only line endings apart, and they are
 * still the text the anchor was made on. Part of them, or other spacing, is not a match.
 */
export async function quoteMatches(text: string, anchor: TextAnchorRef, quote: string): Promise<boolean> {
  const lines = splitLines(text);
  if (!isRangeOf(anchor.lines, lines)) { return false; }
  const anchored = lines.slice(anchor.lines.start - 1, anchor.lines.end);
  return normalizeLineEndings(quote) === anchored.join("\n") && quote.trim() !== "" && await deriveAnchorHash(anchored) === anchor.hash;
}
