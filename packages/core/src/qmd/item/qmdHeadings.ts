// Lists the ATX headings of a Quarto Markdown text, leaving out the lines inside code fences and the YAML header.
import { extractLineContent, findCodeFences, splitLines } from "./itemFile.js";

export interface QmdHeading { level: number; title: string; /** Zero-based line. */ line: number }

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*$/;

/** The line after a `---` header at the top of the file, or 0 when the file has none. */
function headerEnd(lines: readonly string[]): number {
  if (lines.length === 0 || extractLineContent(lines[0]!).trimEnd() !== "---") { return 0; }
  for (let i = 1; i < lines.length; i++) { if (/^(?:---|\.\.\.)[ \t]*$/.test(extractLineContent(lines[i]!))) { return i + 1; } }
  return 0;
}

/** Headings in text order; a trailing attribute block (`{#sec-x}`) and closing `#`s are not part of the title. */
export function scanQmdHeadings(text: string): QmdHeading[] {
  const lines = splitLines(text);
  const fences = findCodeFences(lines);
  const headings: QmdHeading[] = [];
  for (let i = headerEnd(lines); i < lines.length; i++) {
    const close = fences.get(i);
    if (close !== undefined) { i = close; continue; }
    const match = HEADING.exec(extractLineContent(lines[i]!));
    if (!match) { continue; }
    const title = match[2]!.replace(/[ \t]*\{[^}]*\}$/, "").replace(/[ \t]+#+$/, "").trim();
    if (title !== "") { headings.push({ level: match[1]!.length, title, line: i }); }
  }
  return headings;
}
