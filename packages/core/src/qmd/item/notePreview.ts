// Reads a note body (LabShelf Markdown) as the plain text that lists, hovers and citations show of it, and its first
// paragraph as prose a LaTeX or Typst citation can put before itself.
import { escapeLatexText } from "../../latex/escape.js";
import { formatTexPlain } from "../../latex/texPlain.js";

/** What a note shows of itself: a one-line title, the rest on one line, and its first paragraph of prose. */
export interface NotePreview {
  /** The first readable line (a heading counts), Markdown stripped; "Code note" or "Equation note" when the note opens with one. */
  title: string;
  /** The readable lines after the title, joined on one line. */
  body: string;
  /** The first paragraph that is not a heading, as written (inline Markdown kept); empty when the note has none. */
  paragraph: string;
}

// A Quarto attribute such as `{#eq-key-5}` after display math, or `{.class}`: an id, not text.
const ATTRIBUTES = /\{[#.][^}]*\}/g;
const LINE_MARK = /^(#{1,6}\s+|>\s*|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/;
const HEADING = /^#{1,6}\s+/;

/** Inline Markdown as plain text: math as Unicode text, links keep their text, emphasis and code marks go. */
export function formatMarkdownPlain(text: string): string {
  return text
    .replace(ATTRIBUTES, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\$([^$]+)\$/g, (_, tex: string) => formatTexPlain(tex))
    .replace(/(\*\*|__|\*|`)/g, "")
    .replace(/\s+/g, " ").trim();
}

// Inline spans a LaTeX citation keeps as markup; everything else is escaped text. A note is Markdown with LaTeX in it, so the
// LaTeX the user wrote is kept as written: a command with its [] and {} arguments (one level of nested braces), a control
// symbol such as \% or \, and math in $…$, $$…$$, \(…\) or \[…\], and ~ stays a tie. A Markdown escape (\*, \[ left open)
// is the character itself.
const LATEX_SPANS = new RegExp([
  String.raw`(?<command>\\[A-Za-z@]+\*?(?:\[[^\]]*\]|\{(?:[^{}]|\{[^{}]*\})*\})*)`,
  String.raw`(?<math>\\\(.*?\\\)|\\\[.*?\\\]|\$\$[^$]+\$\$|(?<!\\)\$[^$]+\$)`,
  String.raw`(?<symbol>\\[\\{}$&#_%~^ ,;:!]|~)`,
  String.raw`\\(?<escaped>[*\x60[\]()<>|+.-])`,
  String.raw`\*\*(?<bold>[^*]+)\*\*|__(?<boldUnderscore>[^_]+)__|(?<![\w*])\*(?<italic>[^*\s][^*]*)\*|(?<!\w)_(?<italicUnderscore>[^_\s][^_]*)_(?!\w)`,
  String.raw`\x60(?<code>[^\x60]+)\x60|!?\[(?<link>[^\]]*)\]\([^)]*\)`,
].join("|"), "g");

/**
 * Inline Markdown as LaTeX text: the LaTeX written in it (commands, control symbols, ~, math) kept, bold, italics and code as
 * their commands, a link as its text, the rest escaped so it prints as typed.
 */
export function formatMarkdownLatex(text: string): string {
  const flat = text.replace(ATTRIBUTES, "").replace(/\s+/g, " ").trim();
  let out = "";
  let last = 0;
  for (const match of flat.matchAll(LATEX_SPANS)) {
    out += escapeLatexText(flat.slice(last, match.index));
    const { command, math, symbol, escaped, bold, boldUnderscore, italic, italicUnderscore, code, link } = match.groups!;
    const kept = command ?? math ?? symbol;
    if (kept !== undefined) { out += kept; }
    else if (escaped !== undefined) { out += escapeLatexText(escaped); }
    else if (bold !== undefined || boldUnderscore !== undefined) { out += `\\textbf{${escapeLatexText((bold ?? boldUnderscore)!)}}`; }
    else if (italic !== undefined || italicUnderscore !== undefined) { out += `\\emph{${escapeLatexText((italic ?? italicUnderscore)!)}}`; }
    else if (code !== undefined) { out += `\\texttt{${escapeLatexText(code)}}`; }
    else { out += escapeLatexText(link ?? ""); }
    last = match.index + match[0].length;
  }
  return out + escapeLatexText(flat.slice(last));
}

/** Reads a note body: code fences count as text, display math as Unicode text, output blocks and attributes are skipped. */
export function deriveNotePreview(body: string): NotePreview {
  const lines: string[] = [];
  const paragraphs: string[][] = [];
  let paragraph: string[] | undefined;
  const endParagraph = (): void => { if (paragraph) { paragraphs.push(paragraph); paragraph = undefined; } };
  let first: "text" | "code" | "math" | null = null;
  let fence: string | null = null;
  let math = false;
  let skipDiv = false;
  for (const raw of body.split(/\r\n|\n|\r/)) {
    const line = raw.trim();
    if (skipDiv) { if (/^:::\s*$/.test(line) && fence === null) { skipDiv = false; } else if (/^(`{3,}|~{3,})/.test(line)) { fence = fence ? null : line; } continue; }
    if (fence !== null) {
      if (line.startsWith(fence.slice(0, 3)) && /^(`{3,}|~{3,})\s*$/.test(line)) { fence = null; continue; }
      if (line && !line.startsWith("#|")) { lines.push(line.replace(/\s+/g, " ")); }
      continue;
    }
    if (/^(`{3,}|~{3,})/.test(line)) { endParagraph(); fence = line; first ??= "code"; continue; }
    if (/^:::.*labshelf-output/.test(line)) { endParagraph(); skipDiv = true; continue; }
    if (/^:::/.test(line)) { endParagraph(); continue; }
    if (line.startsWith("$$") || math) {
      endParagraph();
      const tex = line.replace(ATTRIBUTES, "").trim();
      if (!math) { first ??= "math"; }
      const opens: boolean = tex.startsWith("$$") && !math;
      const content: string = opens ? tex.slice(2) : tex;
      const closes: boolean = content.trimEnd().endsWith("$$");
      const plain = formatTexPlain(closes ? content.trimEnd().slice(0, -2) : content);
      if (plain) { lines.push(plain); }
      math = !closes;
      continue;
    }
    if (line === "") { endParagraph(); continue; }
    const text = formatMarkdownPlain(line.replace(LINE_MARK, ""));
    if (!text) { continue; }
    first ??= "text";
    lines.push(text);
    if (HEADING.test(line)) { endParagraph(); continue; }
    (paragraph ??= []).push(line.replace(LINE_MARK, ""));
  }
  endParagraph();
  const fallback = first === "code" ? "Code note" : first === "math" ? "Equation note" : "";
  return { title: lines[0] ?? fallback, body: lines.slice(1).join(" "), paragraph: (paragraphs[0] ?? []).join(" ") };
}
