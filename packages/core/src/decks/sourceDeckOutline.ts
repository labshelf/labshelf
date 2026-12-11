// The outline of a LaTeX or Typst talk (its slides) or poster (its blocks), the speaker notes of each slide, and slide moves on the source text.
import type { DeckKind } from "./deckSizes.js";
import { lineAt, lineEnd, lineStart } from "../text/index.js";
import type { SourceDeckFormat } from "./sourceDecks.js";

/** One slide of a talk or one block of a poster: its title, its 1-based line, and the [start, end) range a slide move carries. */
export interface SourceDeckItem { title: string; line: number; start: number; end: number }

export { lineStart };

/** The balanced group opening at `open` (one of `{[(`), as [inner start, end after the closer]; null when it does not close. */
export function balancedGroup(text: string, open: number): [number, number] | null {
  const opener = text[open];
  const closer = opener === "{" ? "}" : opener === "[" ? "]" : opener === "(" ? ")" : undefined;
  if (!closer) return null;
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") { i++; continue; }
    if (ch === opener) depth++;
    else if (ch === closer && --depth === 0) return [open + 1, i + 1];
  }
  return null;
}

/** Skips whitespace from offset. */
export const skipSpace = (text: string, offset: number): number => {
  let i = offset;
  while (i < text.length && /\s/.test(text[i]!)) i++;
  return i;
};

/** A title as one line: TeX or Typst markup kept, whitespace collapsed. */
export const cleanTitle = (raw: string): string => raw.replace(/\s+/g, " ").trim();

const execAt = (re: RegExp, text: string, offset: number): RegExpExecArray | null => { re.lastIndex = offset; return re.exec(text); };
const trimmedEnd = (text: string, from: number, offset: number): number => { let i = offset; while (i > from && /\s/.test(text[i - 1]!)) i--; return i; };

/** Stands for one verbatim character in masked LaTeX: not a space, so trims and blank checks still see content there. */
const VERBATIM_FILL = "·";
// beamer's semiverbatim and alltt still interpret `\`, `{` and `}`, so they are scanned as normal source.
const MASKED = /%[^\n]*|\\begin\s*\{((?:verbatim|[BL]?Verbatim)\*?|lstlisting|minted|comment)\}|\\(verb(?:\*|(?![A-Za-z@]))|(?:Verb|lstinline|mintinline)(?![A-Za-z@]))|\\[\s\S]/g;

/** The argument of an inline verbatim command from `from` as the [start, end) to mask: delimiters included, braces kept; empty when it does not close on its line. */
function inlineVerbatim(text: string, from: number, language: boolean): [number, number] {
  const newline = text.indexOf("\n", from); const lineStop = newline === -1 ? text.length : newline;
  let i = from;
  const spaces = (): void => { while (text[i] === " " || text[i] === "\t") i++; };
  const braced = (open: number): number => {
    let depth = 0;
    for (let k = open; k < lineStop; k++) { if (text[k] === "{") depth++; else if (text[k] === "}" && --depth === 0) return k; }
    return -1;
  };
  spaces();
  if (text[i] === "[") { const close = text.indexOf("]", i); if (close === -1 || close >= lineStop) return [from, from]; i = close + 1; spaces(); }
  if (language) { const close = text[i] === "{" ? braced(i) : -1; if (close === -1) return [from, from]; i = close + 1; spaces(); }
  const open = text[i];
  if (open === undefined || i >= lineStop || /[A-Za-z\s]/.test(open)) return [from, from];
  if (open === "{") { const close = braced(i); return close === -1 ? [from, from] : [i + 1, close]; }
  const close = text.indexOf(open, i + 1);
  return close === -1 || close >= lineStop ? [from, from] : [i, close + 1];
}

// INVARIANT: the result has the same length and line breaks as the input.
/**
 * LaTeX source as the deck readers scan it: comments blanked to spaces, and the content of verbatim environments (`verbatim`, `Verbatim`,
 * `lstlisting`, `minted`, `comment`) and of `\verb`, `\lstinline` and `\mintinline` replaced by a filler, so that no brace, `%` or command
 * inside them counts. A verbatim environment ends only at its own `\end{name}`.
 */
export function maskLatex(text: string): string {
  const parts: string[] = []; let last = 0;
  const put = (from: number, to: number, fill: string): void => { parts.push(text.slice(last, from), text.slice(from, to).replace(/[^\n]/g, fill)); last = to; };
  const re = new RegExp(MASKED);
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const after = m.index + m[0].length;
    if (m[0][0] === "%") put(m.index, after, " ");
    else if (m[1] !== undefined) {
      const close = text.indexOf(`\\end{${m[1]}}`, after);
      // A verbatim that never ends stops at the next frame boundary, so the slides after it stay.
      put(after, close !== -1 ? close : execAt(/^[ \t]*\\(?:begin|end)\s*\{frame\}/gm, text, after)?.index ?? text.length, VERBATIM_FILL);
    } else if (m[2] !== undefined) put(...inlineVerbatim(text, after, m[2] === "mintinline"), VERBATIM_FILL);
    re.lastIndex = Math.max(last, after);
  }
  parts.push(text.slice(last));
  return parts.join("");
}

/** The text of [from, to) of masked LaTeX `code`, with its verbatim content as `text` has it. */
export const unmasked = (text: string, code: string, from: number, to: number): string =>
  code.slice(from, to).replace(/·/g, (_, index: number) => text[from + index]!);

/** The first mandatory `{…}` argument after offset as its inner range, skipping `<…>` overlay specs and `[…]` options; null when there is none. */
function firstArgument(text: string, offset: number): [number, number] | null {
  let i = skipSpace(text, offset);
  for (;;) {
    if (text[i] === "<") {
      const close = text.indexOf(">", i);
      if (close === -1) return null;
      i = skipSpace(text, close + 1);
    } else if (text[i] === "[") {
      const group = balancedGroup(text, i);
      if (!group) return null;
      i = skipSpace(text, group[1]);
    } else break;
  }
  if (text[i] !== "{") return null;
  const group = balancedGroup(text, i);
  return group ? [group[0], group[1] - 1] : null;
}

/** The offset after `\\begin{document}` in masked LaTeX code; 0 when the file has none. */
export function latexDocumentStart(code: string): number {
  const match = /\\begin\s*\{document\}/.exec(code);
  return match ? match.index + match[0].length : 0;
}

/** How many `{…}` groups (the defined name counted) a definition or hook command takes; 0 for any other command. */
const definitionGroups = (name: string): number =>
  /^(?:AtBegin(?:Section|Subsection|Subsubsection|Part|Lecture|Note|Document)|AtEnd(?:Note|Document))$/.test(name) ? 1
    : /^(?:(?:re)?new(?:command|robustcmd)|provide(?:command|robustcmd)|DeclareRobustCommand|[egx]?def|(?:AtBegin|AtEnd|BeforeBegin|AfterEnd)Environment)$/.test(name) ? 2
      : /^(?:(?:re)?newenvironment|(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand)$/.test(name) ? 3
        : /^(?:New|Renew|Provide|Declare)DocumentEnvironment$/.test(name) ? 4 : 0;

/**
 * The end of a definition's arguments from `from`: `[…]` options, the defined `\name` and up to `groups` `{…}` groups, with at most one
 * line break between them (a blank line ends them). With `parameters` (`\def`), the parameter text after the name runs to the body.
 */
function definitionEnd(code: string, from: number, groups: number, parameters: boolean): number {
  let i = from; let left = groups;
  while (left > 0) {
    const p = i + execAt(/[ \t]*(?:\n[ \t]*)?/y, code, i)![0].length;
    const name = left === groups ? execAt(/\\(?:[A-Za-z@]+|[\s\S])/y, code, p) : null;
    if (name) {
      i = p + name[0].length; left--;
      if (!parameters) continue;
      const open = code.indexOf("{", i); const newline = code.indexOf("\n", i);
      if (open === -1 || (newline !== -1 && newline < open)) return i;
      i = open; continue;
    }
    const group = code[p] === "[" || code[p] === "{" ? balancedGroup(code, p) : null;
    if (!group) return i;
    i = group[1];
    if (code[p] === "{") left--;
  }
  return i;
}

/**
 * One source frame of a beamer talk: where `\\begin{frame}` starts, where its arguments start, where its content ends and the end of
 * the frame. `closed` is false for a frame without `\\end{frame}`: it ends before the next frame that starts a line.
 */
export interface LatexFrame { at: number; after: number; inner: number; stop: number; closed: boolean }

/**
 * The source frames of masked beamer code in order: each `\\begin{frame}` of the document body (after `\\begin{document}` when the file
 * has one) that stands outside the arguments of a definition or hook (`\\AtBeginSection`, `\\newcommand`, `\\def`, …). A frame ends at
 * the first `\\end{frame}` after it whatever braces it holds, so an unbalanced brace stays inside its frame.
 */
export function latexFrames(code: string): LatexFrame[] {
  const frames: LatexFrame[] = [];
  const next = /\\(?:begin\s*\{frame\}|([A-Za-z@]+)\*?|[\s\S])/g;
  next.lastIndex = latexDocumentStart(code);
  for (let match = next.exec(code); match; match = next.exec(code)) {
    const after = match.index + match[0].length;
    if (match[1] !== undefined) {
      const groups = definitionGroups(match[1]);
      if (groups) next.lastIndex = definitionEnd(code, after, groups, match[1].endsWith("def"));
      continue;
    }
    if (match[0].length === 2) continue;
    const close = execAt(/\\end\s*\{frame\}/g, code, after);
    const resync = execAt(/^[ \t]*\\begin\s*\{frame\}|\\end\s*\{document\}/gm, code, after);
    const closed = !!close && (!resync || close.index < resync.index);
    const inner = closed ? close!.index : trimmedEnd(code, after, resync ? resync.index : code.length);
    const stop = closed ? inner + close![0].length : inner;
    frames.push({ at: match.index, after, inner, stop, closed });
    next.lastIndex = stop;
  }
  return frames;
}

/**
 * A frame's title as its inner range (its first `{…}` after overlay specs and options, else its `\\frametitle` argument) and where its
 * body starts. A title that does not close inside the frame reads to the end of its line.
 */
export function latexFrameTitle(code: string, frame: LatexFrame): { title?: [number, number]; body: number } {
  const group = (open: number): [number, number] => {
    const found = balancedGroup(code, open);
    if (found && found[1] <= frame.inner) return [found[0], found[1] - 1];
    const newline = code.indexOf("\n", open);
    return [open + 1, trimmedEnd(code, open + 1, newline === -1 || newline > frame.inner ? frame.inner : newline)];
  };
  let body = frame.after; let p = skipSpace(code, body);
  for (;;) {
    const overlay = code[p] === "<" ? execAt(/<[^>\n]*>/y, code, p) : null;
    const option = code[p] === "[" ? balancedGroup(code, p) : null;
    if (overlay) body = p + overlay[0].length;
    else if (option && option[1] <= frame.inner) body = option[1];
    else break;
    p = skipSpace(code, body);
  }
  if (code[p] === "{" && p < frame.inner) {
    const title = group(p);
    return { title, body: Math.min(frame.inner, title[1] + (code[title[1]] === "}" ? 1 : 0)) };
  }
  body = Math.min(body, frame.inner);
  const named = execAt(/\\frametitle\s*(?:<[^>]*>)?\s*(?:\[[^\]]*\])?\s*\{/g, code, body);
  return named && named.index < frame.inner ? { title: group(named.index + named[0].length - 1), body } : { body };
}

function latexSlides(text: string): SourceDeckItem[] {
  const code = maskLatex(text);
  return latexFrames(code).map((frame) => {
    const range = latexFrameTitle(code, frame).title;
    const title = cleanTitle(range ? unmasked(text, code, range[0], range[1]) : /\\(titlepage|maketitle)\b/.test(code.slice(frame.after, frame.inner)) ? "Title page" : "");
    return { title: title || "Untitled slide", line: lineAt(text, frame.at), start: lineStart(text, frame.at), end: lineEnd(text, Math.max(frame.stop - 1, frame.at)) };
  });
}

function latexPosterBlocks(text: string): SourceDeckItem[] {
  const code = maskLatex(text);
  const items: SourceDeckItem[] = [];
  const block = /\\(?:block|headerbox)\b|\\begin\s*\{(?:block|alertblock|exampleblock|posterbox)\}/g;
  block.lastIndex = latexDocumentStart(code);
  for (let match = block.exec(code); match; match = block.exec(code)) {
    const range = firstArgument(code, match.index + match[0].length);
    const title = cleanTitle(range ? unmasked(text, code, range[0], range[1]) : "");
    const at = lineStart(text, match.index);
    items.push({ title: title || "Untitled block", line: lineAt(text, match.index), start: at, end: lineEnd(text, match.index) });
  }
  return items;
}

/** A Typst slide call (`#slide`, `#title-slide`, …) at line start. */
export const TYPST_SLIDE_CALL = /^#(?:[a-z-]+\.)?(?:slide|title-slide|focus-slide|polylux-slide|matrix-slide|new-section-slide|centered-slide)\b/;

/** The text of the Typst content or string argument after offset (`[…]`, `("…")` or a `title: [...]` named argument); null when there is none. */
function typstSlideTitle(text: string, from: number, to: number): string | null {
  const body = text.slice(from, to);
  const named = /title:\s*(?:\[([^\]]*)\]|"([^"]*)")/.exec(body);
  if (named) return named[1] ?? named[2] ?? null;
  const heading = /^[ \t]*\[?[ \t]*=+[ \t]+(.+)$/m.exec(body);
  return heading ? heading[1]!.replace(/\]\s*$/, "") : null;
}

/** Typst slides: `#slide`-style calls at line start when the source has any, else level-2 headings; a slide runs to the next slide or level-1 heading. */
function typstSlides(text: string): SourceDeckItem[] {
  const lines = text.split("\n");
  const offsets: number[] = [];
  let offset = 0;
  for (const line of lines) { offsets.push(offset); offset += line.length + 1; }
  const calls = lines.some((line) => TYPST_SLIDE_CALL.test(line));
  const starts: number[] = [];
  const stops: number[] = [];
  let inRaw = false;
  lines.forEach((line, index) => {
    if (/^\s*```/.test(line)) inRaw = !inRaw;
    if (inRaw) return;
    if (calls ? TYPST_SLIDE_CALL.test(line) : /^==[ \t]+\S/.test(line)) starts.push(index);
    else if (!calls && /^=[ \t]+\S/.test(line)) stops.push(index);
  });
  return starts.map((startLine, n) => {
    const nextStart = starts[n + 1] ?? lines.length;
    const nextStop = stops.find((stop) => stop > startLine && stop < nextStart) ?? nextStart;
    const start = offsets[startLine]!;
    const end = nextStop >= lines.length ? text.length : offsets[nextStop]!;
    const raw = calls ? typstSlideTitle(text, start, end) : lines[startLine]!.replace(/^==[ \t]+/, "");
    const title = cleanTitle(raw ?? "");
    return { title: title || `Slide ${n + 1}`, line: startLine + 1, start, end };
  });
}

function typstPosterBlocks(text: string): SourceDeckItem[] {
  const items: SourceDeckItem[] = [];
  const pattern = /^[ \t]*(=+)[ \t]+(.+)$|heading:\s*\[([^\]]*)\]/gm;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const title = cleanTitle(match[2] ?? match[3] ?? "");
    items.push({ title: title || "Untitled block", line: lineAt(text, match.index), start: lineStart(text, match.index), end: lineEnd(text, match.index) });
  }
  return items;
}

/** The slides of a talk or the blocks of a poster, in source order. */
export function readSourceDeckOutline(format: SourceDeckFormat, kind: DeckKind, text: string): SourceDeckItem[] {
  if (format === "latex") return kind === "talk" ? latexSlides(text) : latexPosterBlocks(text);
  return kind === "talk" ? typstSlides(text) : typstPosterBlocks(text);
}

/** The arguments of each `\note{…}` / `\note[…]{…}` (LaTeX) or `#speaker-note[…]` / `#speaker-note("…")` / `#pdfpc.speaker-note(…)` (Typst) in [from, to). */
function notesIn(format: SourceDeckFormat, text: string, from: number, to: number): string[] {
  const code = format === "latex" ? maskLatex(text) : text;
  const pattern = format === "latex" ? /\\note\b/g : /#(?:pdfpc\.)?speaker-note\b/g;
  pattern.lastIndex = from;
  const notes: string[] = [];
  for (let match = pattern.exec(code); match && match.index < to; match = pattern.exec(code)) {
    let i = skipSpace(code, match.index + match[0].length);
    if (format === "latex") {
      const body = firstArgument(code, i);
      if (body) notes.push(unmasked(text, code, body[0], body[1]));
      continue;
    }
    if (code[i] === "(") {
      const group = balancedGroup(code, i);
      if (!group) continue;
      const inner = code.slice(group[0], group[1] - 1).trim();
      notes.push(inner.replace(/^"([\s\S]*)"$/, "$1").replace(/^\[([\s\S]*)\]$/, "$1"));
      i = group[1];
    }
    if (code[i] === "[") {
      const group = balancedGroup(code, i);
      if (group) notes.push(code.slice(group[0], group[1] - 1));
    }
  }
  return notes.map((note) => note.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** The speaker notes of each slide of a talk, in slide order; "" for a slide without notes. */
export function readSourceDeckNotes(format: SourceDeckFormat, text: string): string[] {
  return readSourceDeckOutline(format, "talk", text).map((slide) => notesIn(format, text, slide.start, slide.end).join("\n\n"));
}

/** The source with slide `index` moved by `delta` places (-1 up, +1 down), the text between the two slides kept; null at either end. */
export function moveSourceSlide(text: string, slides: readonly SourceDeckItem[], index: number, delta: -1 | 1): string | null {
  const other = index + delta;
  if (index < 0 || other < 0 || index >= slides.length || other >= slides.length) return null;
  const [first, second] = delta === 1 ? [slides[index]!, slides[other]!] : [slides[other]!, slides[index]!];
  const a = withLineBreak(text.slice(first.start, first.end));
  const b = withLineBreak(text.slice(second.start, second.end));
  return text.slice(0, first.start) + b + text.slice(first.end, second.start) + a + text.slice(second.end);
}

/** The source with a copy of slide `index` right after it. */
export function duplicateSourceSlide(text: string, slides: readonly SourceDeckItem[], index: number): string | null {
  const slide = slides[index];
  if (!slide) return null;
  const copy = withLineBreak(text.slice(slide.start, slide.end));
  const before = withLineBreak(text.slice(0, slide.end));
  return before + copy + text.slice(slide.end);
}

/** The source without slide `index`. */
export function deleteSourceSlide(text: string, slides: readonly SourceDeckItem[], index: number): string | null {
  const slide = slides[index];
  if (!slide) return null;
  return text.slice(0, slide.start) + text.slice(slide.end);
}

const withLineBreak = (part: string): string => (part.endsWith("\n") || part === "" ? part : `${part}\n`);
