/** Lists the headings of a Markdown file, each with the lines of its section. */
import type { OutlineSymbol } from "./outlineSymbol.js";

const FENCE = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+([^\n]*))?$/;
const UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
const NOT_PARAGRAPH = /^(?: {4}|\t| {0,3}(?:>|[-*+][ \t]|\d+[.)][ \t]|\||<|:::|#{1,6}[ \t]))/;

/** @param text with LF line breaks */
export function outlineMarkdown(text: string): OutlineSymbol[] {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") { lines.pop(); }
  const found: OutlineSymbol[] = [];
  const open: OutlineSymbol[] = [];
  const add = (name: string, level: number, line: number): void => {
    while (open.length > 0 && open[open.length - 1]!.level! >= level) { open.pop()!.lines.end = line; }
    const symbol: OutlineSymbol = { name, kind: "heading", level, lines: { start: line + 1, end: lines.length } };
    found.push(symbol);
    open.push(symbol);
  };
  let fence: string | undefined;
  for (let i = findFrontMatterEnd(lines); i < lines.length; i++) {
    const line = lines[i]!;
    const mark = FENCE.exec(line);
    if (fence !== undefined) {
      if (mark && mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && mark[2]!.trim() === "") { fence = undefined; }
      continue;
    }
    if (mark && !(mark[1]!.startsWith("`") && mark[2]!.includes("`"))) { fence = mark[1]!; continue; }
    const atx = ATX.exec(line);
    if (atx) { add(stripClosing(atx[2] ?? ""), atx[1]!.length, i); continue; }
    const under = UNDERLINE.exec(line);
    const above = lines[i - 1] ?? "";
    if (under && above.trim() !== "" && !NOT_PARAGRAPH.test(above) && !UNDERLINE.test(above) && !FENCE.test(above)) { add(above.trim(), under[1]!.startsWith("=") ? 1 : 2, i - 1); }
  }
  return found.filter((symbol) => symbol.name !== "");
}

/** The heading's text without the `#`s that may close it. */
export function stripClosing(text: string): string {
  const trimmed = text.trim();
  let end = trimmed.length;
  while (end > 0 && trimmed[end - 1] === "#") { end--; }
  return end === 0 ? "" : end < trimmed.length && /\s/.test(trimmed[end - 1]!) ? trimmed.slice(0, end).trimEnd() : trimmed;
}

/** The line after the YAML block that opens the file; 0 without one. */
function findFrontMatterEnd(lines: readonly string[]): number {
  if (lines[0]?.trimEnd() !== "---") { return 0; }
  const end = lines.findIndex((line, index) => index > 0 && /^(?:---|\.\.\.)\s*$/.test(line));
  return end < 0 ? 0 : end + 1;
}
