/** Splits a text into lines, with CRLF and CR read as LF, so a checkout with other line endings has the same lines. */

/** Lines of a file, 1-based and inclusive. */
export interface LineRange { start: number; end: number }

export function normalizeLineEndings(text: string): string {
  return text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
}

/** The lines without their endings. The ending of the last line opens no further line, and an empty text has no lines. */
export function splitLines(text: string): string[] {
  const lines = normalizeLineEndings(text).split("\n");
  if (lines[lines.length - 1] === "") { lines.pop(); }
  return lines;
}

export const linesOf = (lines: readonly string[], range: LineRange): string[] => lines.slice(range.start - 1, range.end);

/** Whether two texts have the same lines, whatever their line endings. */
export function isSameText(one: string, other: string): boolean {
  const withoutEnd = (text: string): string => normalizeLineEndings(text).replace(/\n$/, "");
  return one === other || withoutEnd(one) === withoutEnd(other);
}
