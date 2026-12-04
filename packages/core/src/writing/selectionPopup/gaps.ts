// Where the source editor's insert strip ('——— + ———' on hover) goes: between the blocks of a LaTeX or Typst file, not between every line of a paragraph.
import type { TypingLanguage } from "../typing/helpers.js";
import { scanTypingContext } from "../typing/context.js";

/** A gap after the 1-based `line`; `blank` when the line after it is blank, where the strip sits, else it straddles the edge below the line. */
export interface InsertGap { line: number; blank: boolean }

const LATEX_STRUCTURE = /^\s*\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\b/;
const LATEX_END = /^\s*\\end\s*\{/;
const TYPST_HEADING = /^\s*=+\s/;

/** The body lines of a LaTeX file, 0-based [start, end): those between \begin{document} and \end{document}, or every line without them. */
function bodyRange(language: TypingLanguage, lines: readonly string[]): { start: number; end: number; begin?: number } {
  if (language !== "latex") return { start: 0, end: lines.length };
  const begin = lines.findIndex((line) => /^\s*\\begin\s*\{document\}/.test(line));
  if (begin < 0) return { start: 0, end: lines.length };
  const close = lines.findIndex((line, index) => index > begin && /^\s*\\end\s*\{document\}/.test(line));
  return { start: begin + 1, end: close < 0 ? lines.length : close, begin };
}

/**
 * The gaps of `text`, in order: after a block of text followed by a blank line, after a LaTeX \end{…} line, a sectioning command or a Typst heading,
 * after \begin{document} and after the last line of the body. A LaTeX preamble has none.
 */
export function deriveInsertGaps(language: TypingLanguage, text: string): InsertGap[] {
  const lines = text.split("\n");
  const { start, end, begin } = bodyRange(language, lines);
  const isBlank = (index: number): boolean => index < lines.length && lines[index]!.trim() === "";
  const gaps: InsertGap[] = [];
  if (begin !== undefined) gaps.push({ line: begin + 1, blank: isBlank(begin + 1) });
  for (let index = start; index < end; index += 1) {
    const line = lines[index]!;
    if (line.trim() === "") continue;
    const next = index + 1;
    const structural = language === "latex" ? LATEX_END.test(line) || LATEX_STRUCTURE.test(line) : TYPST_HEADING.test(line);
    if (isBlank(next) || structural || next >= end) gaps.push({ line: index + 1, blank: isBlank(next) });
  }
  return gaps;
}

/** Where a block meant for `offset` goes instead, and why; `moved` is absent when `offset` is already a place for a block. */
export interface BlockOffset {
  offset: number;
  /** What the cursor was in, for the message: "a code listing", "the preamble", … */
  moved?: string;
}

const LATEX_VERBATIM = /\\begin\s*\{(verbatim\*?|Verbatim\*?|lstlisting|minted|comment|alltt)\}/g;

/** The end of the line holding `index` (the offset of its line break, or the text's end). */
function lineEnd(text: string, index: number): number {
  const eol = text.indexOf("\n", index);
  return eol < 0 ? text.length : eol;
}

/** The end of the LaTeX environment `name` whose \begin is before `offset` and whose \end is at or after it, as the end of the \end's line. */
function latexEnvironmentEnd(text: string, offset: number, pattern: RegExp): number | undefined {
  let found: number | undefined;
  for (const match of text.matchAll(pattern)) {
    if (match.index >= offset) break;
    const close = `\\end{${match[1]}}`;
    const end = text.indexOf(close, match.index + match[0].length);
    const stop = end < 0 ? text.length : end + close.length;
    if (stop > offset) found = lineEnd(text, stop);
  }
  return found;
}

function latexBlockOffset(text: string, offset: number): BlockOffset {
  const begin = /^[ \t]*\\begin\s*\{document\}/m.exec(text);
  if (begin && offset < begin.index + begin[0].length) return { offset: lineEnd(text, begin.index), moved: "the preamble" };
  const end = /^[ \t]*\\end\s*\{document\}/m.exec(text);
  if (begin && end && end.index > begin.index && offset > end.index) return { offset: end.index, moved: "after \\end{document}" };
  const scan = scanTypingContext("latex", text, offset);
  if (scan.context === "verbatim") {
    return { offset: latexEnvironmentEnd(text, offset, new RegExp(LATEX_VERBATIM)) ?? lineEnd(text, offset), moved: "a code listing" };
  }
  if (scan.context === "comment") return { offset: lineEnd(text, offset), moved: "a comment" };
  if (scan.context === "math") {
    const open = scan.mathOpen ?? "$";
    let stop: number | undefined;
    if (/^[A-Za-z]/.test(open)) {
      const escaped = open.replace(/\*/g, "\\*");
      stop = latexEnvironmentEnd(text, offset, new RegExp(`\\\\begin\\s*\\{(${escaped})\\}`, "g"));
    } else if (open === "\\[" || open === "$$") {
      const close = text.indexOf(open === "\\[" ? "\\]" : "$$", offset);
      if (close >= 0) stop = lineEnd(text, close);
    }
    return { offset: stop ?? lineEnd(text, offset), moved: "an equation" };
  }
  return { offset };
}

/** Typst: the outermost `(` around `offset` (a function's arguments, where markup cannot go) and the end of the line that closes it; raw text, comments and math move to their end. */
function typstBlockOffset(text: string, offset: number): BlockOffset {
  const scan = scanTypingContext("typst", text, offset);
  const stack: { open: string }[] = [];
  let i = 0;
  while (i < text.length) {
    if (i >= offset && !stack.some((frame) => frame.open === "(")) break;
    const c = text[i]!;
    const inCode = stack.length > 0 && stack.at(-1)!.open !== "[";
    if (c === "\\") { i += 2; continue; }
    if (c === "/" && text[i + 1] === "/" && text[i - 1] !== ":") { i = lineEnd(text, i); continue; }
    if (c === "/" && text[i + 1] === "*") { const close = text.indexOf("*/", i + 2); i = close < 0 ? text.length : close + 2; continue; }
    if (c === "`") {
      let run = 0;
      while (text[i + run] === "`") run += 1;
      const close = run >= 3 ? text.indexOf("`".repeat(run), i + run) : text.indexOf("`", i + 1);
      i = close < 0 ? text.length : close + (run >= 3 ? run : 1);
      continue;
    }
    if (c === "\"" && inCode) {
      let j = i + 1;
      while (j < text.length && text[j] !== "\"") j += text[j] === "\\" ? 2 : 1;
      i = j + 1;
      continue;
    }
    // In markup a bracket is code only right after a #call (or its closing bracket); "(see below)" in a sentence is text.
    const opensCode = inCode || /#[A-Za-z_][\w.-]*$|[)\]]$/.test(text.slice(Math.max(0, i - 40), i)) || (c === "{" && text[i - 1] === "#");
    if ((c === "(" || c === "[" || c === "{") && opensCode) stack.push({ open: c });
    else if ((c === ")" || c === "]" || c === "}") && stack.length > 0) {
      stack.pop();
      if (i >= offset && !stack.some((frame) => frame.open === "(")) return { offset: lineEnd(text, i), moved: "a function call" };
    }
    i += 1;
  }
  if (stack.some((frame) => frame.open === "(")) return { offset: text.length, moved: "a function call" };
  if (scan.context === "verbatim") return { offset: lineEnd(text, rawEnd(text, offset)), moved: "a raw block" };
  if (scan.context === "comment") return { offset: lineEnd(text, offset), moved: "a comment" };
  if (scan.context === "math") {
    const close = text.indexOf("$", offset);
    return { offset: lineEnd(text, close < 0 ? text.length : close), moved: "an equation" };
  }
  return { offset };
}

/** The end of a Typst raw text that holds `offset`: after the next run of backticks. */
function rawEnd(text: string, offset: number): number {
  const close = text.indexOf("`", offset);
  if (close < 0) return text.length;
  let end = close;
  while (text[end] === "`") end += 1;
  return end;
}

/**
 * Where a block (an equation, a listing, a figure, a table) meant for the cursor at `offset` of an LF `text` can go: the cursor itself in running
 * text, else just after what holds it. LaTeX moves out of a verbatim/listing/minted/comment environment, a % comment, math and the preamble;
 * Typst out of a function's arguments (a table cell of a figure), raw text, a comment and math.
 */
export function deriveBlockOffset(language: TypingLanguage, text: string, offset: number): BlockOffset {
  const at = Math.max(0, Math.min(offset, text.length));
  return language === "latex" ? latexBlockOffset(text, at) : typstBlockOffset(text, at);
}
