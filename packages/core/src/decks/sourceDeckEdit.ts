// Edits a LaTeX or Typst talk or poster at the editor cursor: a new slide or block from a layout, a speaker note on the current slide,
// and the talk's aspect ratio or the poster's size rewritten in the document class, the beamerposter options or `#set page`.
import { lineEnd } from "../text/index.js";
import type { DeckKind, DeckSize } from "./deckSizes.js";
import { readSourceDeckBlocks, type SourceDeckNode, type SourceDeckRange } from "./sourceDeckBlocks.js";
import { balancedGroup, lineStart, maskLatex, readSourceDeckOutline, skipSpace, type SourceDeckItem } from "./sourceDeckOutline.js";
import { isBalancedSourceText } from "./sourceDeckProps.js";
import { LATEX_POSTER_PAPERS, listSourceDeckShapes, tikzposterType, type LatexPosterPaper, type SourceDeckShape } from "./sourceDeckScaffold.js";
import type { SourceDeckFormat } from "./sourceDecks.js";

/** The text after an edit and where the cursor goes. */
export interface SourceDeckChange { text: string; cursor: number }

export type SlideLayout = "bullets" | "two-columns" | "figure" | "equation" | "title";
export type BlockLayout = "text" | "figure" | "equation" | "list";

export const SLIDE_LAYOUTS: ReadonlyArray<{ id: SlideLayout; label: string }> = [
  { id: "bullets", label: "Title and bullets" },
  { id: "two-columns", label: "Two columns" },
  { id: "figure", label: "Figure" },
  { id: "equation", label: "Equation" },
  { id: "title", label: "Section title" },
];

export const BLOCK_LAYOUTS: ReadonlyArray<{ id: BlockLayout; label: string }> = [
  { id: "text", label: "Text block" },
  { id: "list", label: "List block" },
  { id: "figure", label: "Figure block" },
  { id: "equation", label: "Equation block" },
];

/** The marker the cursor lands on in a snippet. */
export const SNIPPET_CURSOR = "\u0000";

/**
 * A figure's source at a width ("0.8" of the line in LaTeX, "80%" in Typst): the image at `src`, or without one a framed empty box of a
 * figure's proportions with the word Figure, which builds with no file and no package.
 */
export function sourceDeckFigure(format: SourceDeckFormat, width: string, src?: string): string {
  if (format === "latex") return src === undefined ? `\\fbox{\\parbox[c][0.4\\linewidth][c]{${width}\\linewidth}{\\centering Figure}}` : `\\includegraphics[width=${width}\\linewidth]{${src}}`;
  return src === undefined ? `rect(width: ${width}, height: 5cm, align(center + horizon)[Figure])` : `image("${src}", width: ${width})`;
}

/** The untouched placeholder sourceDeckFigure writes without an image, with its width. */
export const FIGURE_PLACEHOLDER: Record<SourceDeckFormat, RegExp> = {
  latex: /\\fbox\{\\parbox\[c\]\[0\.4\\linewidth\]\[c\]\{([\d.]+)\\linewidth\}\{\\centering Figure\}\}/,
  typst: /rect\(width: (\d+%), height: 5cm, align\(center \+ horizon\)\[Figure\]\)/,
};

/** The leading whitespace of the line that holds `offset`. */
export const indentAt = (text: string, offset: number): string => /^[ \t]*/.exec(text.slice(lineStart(text, offset)))![0];

const LATEX_SLIDE_BODY: Record<Exclude<SlideLayout, "figure">, string> = {
  bullets: "  \\begin{itemize}\n    \\item First point\n    \\item Second point\n  \\end{itemize}",
  "two-columns": "  \\begin{columns}\n    \\column{0.5\\textwidth}\n      Left\n    \\column{0.5\\textwidth}\n      Right\n  \\end{columns}",
  equation: "  \\[\n    E = mc^2\n  \\]",
  title: "  \\centering\\Large Section",
};

const TYPST_SLIDE_BODY: Record<Exclude<SlideLayout, "figure">, string> = {
  bullets: "- First point\n- Second point",
  "two-columns": "#grid(columns: (1fr, 1fr), gutter: 1cm,\n  [Left],\n  [Right],\n)",
  equation: "$ E = m c^2 $",
  title: "#align(center + horizon, text(size: 32pt)[Section])",
};

/** A layout's scaffold body; the figure layout shows the image at `src`, or the placeholder without one. */
function slideBody(format: SourceDeckFormat, layout: SlideLayout, src?: string): string {
  if (layout !== "figure") return (format === "latex" ? LATEX_SLIDE_BODY : TYPST_SLIDE_BODY)[layout];
  const figure = sourceDeckFigure(format, format === "latex" ? "0.8" : "80%", src);
  return format === "latex" ? `  \\begin{center}\n    ${figure}\n  \\end{center}` : `#align(center, ${figure})`;
}

function slideSnippet(format: SourceDeckFormat, layout: SlideLayout, callStyle: boolean, src?: string): string {
  const body = slideBody(format, layout, src);
  if (format === "latex") return `\\begin{frame}{${SNIPPET_CURSOR}Title}\n${body}\n\\end{frame}\n`;
  return callStyle ? `#slide[\n  == ${SNIPPET_CURSOR}Title\n  ${body.replace(/\n/g, "\n  ")}\n]\n` : `== ${SNIPPET_CURSOR}Title\n${body}\n`;
}

/** The text with the snippet at `at`, the cursor where the snippet's marker stood (its start without one). */
export const placeSnippet = (text: string, at: number, snippet: string): SourceDeckChange => {
  const marker = snippet.indexOf(SNIPPET_CURSOR);
  const clean = snippet.replace(SNIPPET_CURSOR, "");
  return { text: text.slice(0, at) + clean + text.slice(at), cursor: at + Math.max(marker, 0) };
};

/** The slide or block holding the offset: the last one starting at or before it. */
export function findItemAt(items: readonly SourceDeckItem[], offset: number): number {
  let found = -1;
  items.forEach((item, index) => { if (item.start <= offset) found = index; });
  return found;
}

/**
 * A new slide of the layout after the slide at the cursor, never inside one (before the first slide when the cursor is above them all,
 * before `\end{document}` in a LaTeX talk without slides). `src` is the image of the figure layout; without one it gets a placeholder.
 */
export function insertSourceSlide(format: SourceDeckFormat, text: string, cursor: number, layout: SlideLayout, src?: string): SourceDeckChange {
  const slides = readSourceDeckOutline(format, "talk", text);
  const index = findItemAt(slides, cursor);
  const callStyle = format === "typst" && /^#(?:[a-z-]+\.)?(?:slide|polylux-slide)\b/m.test(text);
  let at: number;
  if (index >= 0) at = slides[index]!.end;
  else if (slides.length > 0) at = slides[0]!.start;
  else {
    const end = format === "latex" ? text.search(/\\end\s*\{document\}/) : -1;
    at = end >= 0 ? end : text.length;
  }
  const before = at > 0 && text[at - 1] !== "\n" ? "\n" : "";
  const gap = format === "typst" && !callStyle ? "\n" : "";
  return placeSnippet(text, at, `${before}${slideSnippet(format, layout, callStyle, src)}${gap}`);
}

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

/** The image path of a figure body, as sourceDeckFigure writes it. */
const FIGURE_SRC: Record<SourceDeckFormat, RegExp> = { latex: /\\includegraphics\[[^\]]*\]\{([^{}]*)\}/, typst: /image\("([^"]*)"/ };

/** The scaffold layout a slide's body still is, with the figure layout's picked image; undefined for an edited body. */
function scaffoldLayout(format: SourceDeckFormat, text: string, slide: Pick<SourceDeckNode, "bodyRange">): { layout: SlideLayout; body: string } | undefined {
  if (!slide.bodyRange) return undefined;
  let body = squash(text.slice(slide.bodyRange[0], slide.bodyRange[1]));
  // A Typst slide's heading is its title, not part of the layout.
  if (format === "typst") body = body.replace(/^=+ [^\n]*?(?= -|#| \$|$)/, "").trim();
  const src = FIGURE_SRC[format].exec(body)?.[1];
  for (const { id } of SLIDE_LAYOUTS) {
    for (const scaffold of id === "figure" && src !== undefined ? [slideBody(format, id), slideBody(format, id, src)] : [slideBody(format, id)]) {
      const flat = squash(scaffold);
      if (flat === body || (format === "typst" && body.endsWith(flat) && body.length - flat.length < 40 && /^=/.test(body))) return { layout: id, body: scaffold };
    }
  }
  return undefined;
}

/** The scaffold layout a slide's body still is (ignoring whitespace; a figure with its placeholder or a picked image), else undefined: the body was edited by hand. */
export function readSourceSlideLayout(format: SourceDeckFormat, text: string, slide: Pick<SourceDeckNode, "bodyRange" | "children">): SlideLayout | undefined {
  return scaffoldLayout(format, text, slide)?.layout;
}

/** The slide's body replaced by another layout's scaffold body; null unless the body is still a scaffold layout's (readSourceSlideLayout). */
export function setSourceSlideLayout(format: SourceDeckFormat, text: string, slide: Pick<SourceDeckNode, "bodyRange" | "children" | "range">, layout: SlideLayout): SourceDeckChange | null {
  const current = scaffoldLayout(format, text, slide);
  if (!current || !slide.bodyRange) return null;
  const [from, to] = slide.bodyRange;
  const old = current.body.trim();
  const at = text.slice(from, to).indexOf(old);
  if (at === -1) return null;
  // The scaffold's later lines carry their own indentation, as insertSourceSlide wrote them.
  const start = from + at;
  return { text: text.slice(0, start) + slideBody(format, layout).trim() + text.slice(start + old.length), cursor: start };
}

/** The poster flavour a source is written in: tikzposter `\block`, LaTeX `block` environments, Typst column boxes, or Typst headings. */
function posterFlavor(format: SourceDeckFormat, text: string): "tikz" | "env" | "column-box" | "heading" {
  if (format === "typst") return /#column-box\b/.test(text) ? "column-box" : "heading";
  return /\\documentclass\s*(?:\[[^\]]*\])?\s*\{tikzposter\}/.test(text) || /\\block\s*\{/.test(text) ? "tikz" : "env";
}

const LATEX_BLOCK_BODY: Record<Exclude<BlockLayout, "figure">, string> = {
  text: `${SNIPPET_CURSOR}Text of the block.`,
  list: `\\begin{itemize}\n  \\item ${SNIPPET_CURSOR}First point\n  \\item Second point\n\\end{itemize}`,
  equation: `\\[ ${SNIPPET_CURSOR}E = mc^2 \\]`,
};

const TYPST_BLOCK_BODY: Record<Exclude<BlockLayout, "figure">, string> = {
  text: `${SNIPPET_CURSOR}Text of the block.`,
  list: `- ${SNIPPET_CURSOR}First point\n- Second point`,
  equation: `$ ${SNIPPET_CURSOR}E = m c^2 $`,
};

/** A block layout's body, the cursor's marker on its placeholder; the figure layout shows the image at `src`, or the placeholder without one. */
function blockBody(format: SourceDeckFormat, layout: BlockLayout, src?: string): string {
  if (layout !== "figure") return (format === "latex" ? LATEX_BLOCK_BODY : TYPST_BLOCK_BODY)[layout];
  return format === "latex" ? `\\begin{center}\n  ${SNIPPET_CURSOR}${sourceDeckFigure(format, "0.9", src)}\n\\end{center}` : `${SNIPPET_CURSOR}#${sourceDeckFigure(format, "100%", src)}`;
}

/** Where whole lines go after `end`: the next line's start when nothing else stands on the rest of its line, else `end` itself. */
function afterLine(text: string, end: number): number {
  const rest = /^[ \t]*(?:\r?\n|$)/.exec(text.slice(end));
  return rest ? end + rest[0].length : end;
}

const BLANK_LINE = /\n[ \t]*\r?\n/;

/**
 * Where a new block of a LaTeX poster goes, how far it is indented and whether a blank line sets it apart, as its siblings are: after
 * the block holding the cursor (or standing on its lines), else at the end of the column the cursor is in or after, the first column
 * before them all; before `\end{frame}` or `\end{document}` in a poster without content. Never inside a block.
 */
function latexBlockPlace(text: string, cursor: number): { at: number; indent: string; apart: boolean } {
  const columns = readSourceDeckBlocks("latex", "poster", text).filter((node) => node.kind === "column");
  const lineBreak = (offset: number): number => { const at = text.indexOf("\n", offset); return at === -1 ? text.length : at; };
  const blocks = columns.flatMap((column) => (column.children ?? []).filter((node) => node.kind === "block").map((block) => ({ column, block })));
  const held = blocks.find(({ block }) => cursor >= block.range[0] && cursor <= block.range[1])
    ?? blocks.find(({ block }) => cursor >= lineStart(text, block.range[0]) && cursor <= lineBreak(block.range[1]));
  const column = held?.column ?? [...columns].reverse().find((node) => lineStart(text, node.range[0]) <= cursor) ?? columns[0];
  if (!column) {
    const code = maskLatex(text);
    const frame = /\\end\s*\{frame\}/.exec(code);
    const close = frame ?? /\\end\s*\{document\}/.exec(code);
    if (!close) return { at: text.length, indent: "", apart: false };
    const start = lineStart(text, close.index);
    return { at: text.slice(start, close.index).trim() ? close.index : start, indent: frame ? `${indentAt(text, close.index)}  ` : "", apart: false };
  }
  const children = column.children ?? [];
  const anchor = held?.block ?? children.at(-1);
  if (!anchor) {
    const environment = /^\\begin\s*\{column\}/.test(text.slice(column.range[0]));
    return { at: afterLine(text, column.bodyRange?.[0] ?? column.range[1]), indent: indentAt(text, column.range[0]) + (environment ? "  " : ""), apart: false };
  }
  const index = children.indexOf(anchor);
  const previous = children[index - 1]; const next = children[index + 1];
  const apart = (previous !== undefined && BLANK_LINE.test(text.slice(previous.range[1], anchor.range[0]))) || (next !== undefined && BLANK_LINE.test(text.slice(anchor.range[1], next.range[0])));
  const sibling = anchor.kind === "block" ? anchor : [...children].reverse().find((node) => node.kind === "block") ?? anchor;
  return { at: afterLine(text, anchor.range[1]), indent: indentAt(text, sibling.range[0]), apart };
}

/**
 * A new block of the layout, written in the poster's own flavour, the cursor on its placeholder body. In LaTeX it is always a sibling:
 * after the block holding the cursor, else at the end of the cursor's column (latexBlockPlace). In Typst it goes on the line after the
 * cursor. `src` is the image of the figure layout; without one it gets a placeholder.
 */
export function insertSourceBlock(format: SourceDeckFormat, text: string, cursor: number, layout: BlockLayout, src?: string): SourceDeckChange {
  const flavor = posterFlavor(format, text);
  const body = blockBody(format, layout, src);
  if (flavor === "column-box" || flavor === "heading") {
    const at = lineEnd(text, cursor);
    const before = at > 0 && text[at - 1] !== "\n" ? "\n" : "";
    const snippet = flavor === "column-box" ? `#column-box(heading: [Title])[\n  ${body.replace(/\n/g, "\n  ")}\n]\n` : `\n= Title\n${body}\n`;
    return placeSnippet(text, at, before + snippet);
  }
  const { at, indent, apart } = latexBlockPlace(text, cursor);
  const before = at > 0 && text[at - 1] !== "\n" ? "\n" : "";
  const inner = body.replace(/^/gm, `${indent}  `);
  const snippet = flavor === "tikz" ? `${indent}\\block{Title}{\n${inner}\n${indent}}\n` : `${indent}\\begin{block}{Title}\n${inner}\n${indent}\\end{block}\n`;
  return placeSnippet(text, at, `${before}${apart ? "\n" : ""}${snippet}`);
}

/** A speaker note at the end of the slide holding the cursor (before `\end{frame}` in LaTeX); null outside any slide. */
export function insertSourceNote(format: SourceDeckFormat, text: string, cursor: number): SourceDeckChange | null {
  const slides = readSourceDeckOutline(format, "talk", text);
  const slide = slides[findItemAt(slides, cursor)];
  if (!slide) return null;
  if (format === "latex") {
    // The masked code: an `\\end{frame}` printed in a comment or a verbatim is not the frame's end.
    const close = maskLatex(text).slice(slide.start, slide.end).search(/\\end\s*\{frame\}/);
    if (close < 0) return null;
    const at = slide.start + close;
    return placeSnippet(text, at, `  \\note{${SNIPPET_CURSOR}}\n`);
  }
  const at = slide.end;
  const before = at > 0 && text[at - 1] !== "\n" ? "\n" : "";
  return placeSnippet(text, at, `${before}#speaker-note[${SNIPPET_CURSOR}]\n`);
}

/** A written note: the whole command and the range of its text (inside `{}`, `[]` or the quotes of a Typst string). */
interface NoteForm { range: SourceDeckRange; body: SourceDeckRange; quoted: boolean }

/** The notes in [from, to), found as readSourceDeckNotes finds them. */
function noteForms(format: SourceDeckFormat, text: string, from: number, to: number): NoteForm[] {
  const code = format === "latex" ? maskLatex(text) : text;
  const pattern = format === "latex" ? /\\note\b/g : /#(?:pdfpc\.)?speaker-note\b/g;
  pattern.lastIndex = from;
  const forms: NoteForm[] = [];
  for (let match = pattern.exec(code); match && match.index < to; match = pattern.exec(code)) {
    let i = skipSpace(code, match.index + match[0].length);
    if (format === "latex") {
      for (let skip = /<[^>]*>|\[[^\]]*\]/y; (skip.lastIndex = i, skip.test(code)); ) i = skipSpace(code, skip.lastIndex);
      const group = code[i] === "{" ? balancedGroup(code, i) : null;
      if (group) forms.push({ range: [match.index, group[1]], body: [group[0], group[1] - 1], quoted: false });
      continue;
    }
    let form: NoteForm | null = null;
    if (code[i] === "(") {
      const group = balancedGroup(code, i);
      if (!group) continue;
      const inner = code.slice(group[0], group[1] - 1); const lead = inner.length - inner.trimStart().length; const trimmed = inner.trim();
      const quoted = /^"[\s\S]*"$/.test(trimmed);
      if (quoted || /^\[[\s\S]*\]$/.test(trimmed)) form = { range: [match.index, group[1]], body: [group[0] + lead + 1, group[0] + lead + trimmed.length - 1], quoted };
      i = group[1];
    }
    const content = code[i] === "[" ? balancedGroup(code, i) : null;
    if (content) form = { range: [match.index, content[1]], body: [content[0], content[1] - 1], quoted: false };
    if (form) forms.push(form);
  }
  return forms;
}

/** The text without the range, and without its line when nothing else stands on it. */
function removeLine(text: string, [from, to]: SourceDeckRange): { text: string; at: number } {
  const start = lineStart(text, from); const end = lineEnd(text, to);
  const alone = !text.slice(start, from).trim() && !text.slice(to, end).trim();
  return alone ? { text: text.slice(0, start) + text.slice(end), at: start } : { text: text.slice(0, from) + text.slice(to), at: from };
}

/**
 * The text with the speaker note of `slide` (a slide node or any node starting in it) set to `note`: the first note's text replaced
 * and any later note of the slide removed, a new note in insertSourceNote's form when it has none, every note removed when `note` is empty.
 * Null outside any slide, or when the text would not stay inside the note (an unbalanced `{}`/`[]`, or a quote in a Typst string).
 */
export function setSourceNote(format: SourceDeckFormat, text: string, slide: Pick<SourceDeckNode, "range">, note: string): SourceDeckChange | null {
  const slides = readSourceDeckOutline(format, "talk", text);
  const item = slides[findItemAt(slides, slide.range[0])];
  if (!item) return null;
  const forms = noteForms(format, text, item.start, item.end);
  let out = text;
  for (const form of forms.slice(note.trim() ? 1 : 0).reverse()) out = removeLine(out, form.range).text;
  if (!note.trim()) return { text: out, cursor: forms[0] ? removeLine(text, forms[0].range).at : item.start };
  const first = forms[0];
  if (first ? !fitsNote(format, note, first.quoted) : !fitsNote(format, note, false)) return null;
  if (first) return { text: out.slice(0, first.body[0]) + note + out.slice(first.body[1]), cursor: first.body[0] + note.length };
  const added = insertSourceNote(format, text, item.start);
  return added && { text: added.text.slice(0, added.cursor) + note + added.text.slice(added.cursor), cursor: added.cursor + note.length };
}

const fitsNote = (format: SourceDeckFormat, note: string, quoted: boolean): boolean => (quoted ? !note.includes('"') : isBalancedSourceText(format, note));

export const DOCUMENT_CLASS = /\\documentclass\s*(\[[^\]]*\])?\s*\{([A-Za-z0-9-]+)\}/;
export const BEAMERPOSTER = /\\usepackage\s*(\[[^\]]*\])?\s*\{beamerposter\}/;
const TYPST_PAGE = /#set\s+page\s*\(([^)]*)\)/;

/** Options `[a, b=c]` as a list, kept in order. */
const readOptions = (group: string | undefined): string[] => (group ? group.slice(1, -1).split(",").map((o) => o.trim()).filter(Boolean) : []);

/** The options with every one matching `drop` removed and `add` appended. */
const withOptions = (options: string[], drop: RegExp, add: string[]): string => `[${[...options.filter((o) => !drop.test(o)), ...add].join(", ")}]`;

const typstLength = (value: number, unit: DeckSize["unit"]): string => `${value}${unit === "in" ? "in" : "mm"}`;

function setTypstPage(text: string, width: string, height: string): string {
  const match = TYPST_PAGE.exec(text);
  if (!match) return `#set page(width: ${width}, height: ${height})\n${text}`;
  const args = match[1]!.split(",").map((a) => a.trim()).filter((a) => a && !/^(width|height|paper|flipped)\s*:/.test(a));
  const call = `#set page(${[`width: ${width}`, `height: ${height}`, ...args].join(", ")})`;
  return text.slice(0, match.index) + call + text.slice(match.index + match[0].length);
}

/** The text with the talk's aspect ratio or the poster's size changed; null when the source has no place LabShelf knows to write it. */
export function setSourceDeckShape(format: SourceDeckFormat, text: string, shape: SourceDeckShape): string | null {
  if (format === "typst") {
    if (shape.kind === "talk") return setTypstPage(text, "254mm", shape.aspect === "16:9" ? "142.88mm" : "190.5mm");
    return setTypstPage(text, typstLength(shape.size.w, shape.size.unit), typstLength(shape.size.h, shape.size.unit));
  }
  const documentClass = DOCUMENT_CLASS.exec(text);
  if (!documentClass) return null;
  const classOptions = readOptions(documentClass[1]);
  const writeClass = (options: string, rest = text.slice(documentClass.index + documentClass[0].length)): string => text.slice(0, documentClass.index) + `\\documentclass${options}{${documentClass[2]}}` + rest;
  if (shape.kind === "talk") return writeClass(withOptions(classOptions, /^aspectratio\s*=/, [`aspectratio=${shape.aspect === "16:9" ? "169" : "43"}`]));
  const paper = shape.paper;
  if (!paper) return null;
  const orientation = shape.landscape ? "landscape" : "portrait";
  const poster = BEAMERPOSTER.exec(text);
  if (poster) {
    const options = withOptions(readOptions(poster[1]), /^(size|orientation)\s*=/, [`size=${paper}`, `orientation=${orientation}`]);
    return text.slice(0, poster.index) + `\\usepackage${options}{beamerposter}` + text.slice(poster.index + poster[0].length);
  }
  const resize = (options: string[]): string => withOptions(options, /^(a\dpaper|portrait|landscape)$/, [`${paper}paper`, orientation]);
  const retyped = documentClass[2] === "tikzposter" ? retypeTikzposter(classOptions, text.slice(documentClass.index + documentClass[0].length), paper) : null;
  return retyped ? writeClass(resize(retyped.options), retyped.rest) : writeClass(resize(classOptions));
}

const isPosterPaper = (paper: string | undefined): paper is LatexPosterPaper => (LATEX_POSTER_PAPERS as readonly string[]).includes(paper ?? "");

/**
 * The class options and the source after `\\documentclass` of a tikzposter moved to `paper`, with the type the scaffold gives that paper
 * (tikzposterType: the class does not scale type with the paper). Only while the type is still the scaffold's for the paper it leaves:
 * null when the `NNpt` option is another one, so a size chosen by hand stays.
 */
function retypeTikzposter(classOptions: string[], rest: string, paper: LatexPosterPaper): { options: string[]; rest: string } | null {
  const from = classOptions.find((o) => /^a\dpaper$/.test(o))?.slice(0, 2);
  if (!isPosterPaper(from)) return null;
  const before = tikzposterType(from, 1); const after = tikzposterType(paper, 1);
  if (!classOptions.includes(`${before.option}pt`)) return null;
  const options = classOptions.map((o) => (o === `${before.option}pt` ? `${after.option}pt` : o));
  const lines = (type: { lines: string[] }): string => type.lines.map((line) => `${line}\n`).join("");
  if (lines(before) === lines(after)) return { options, rest };
  if (before.lines.length > 0) {
    // Size lines edited since the scaffold wrote them are the author's: they stay, and none is added beside them.
    return { options, rest: rest.includes(lines(before)) ? rest.replace(lines(before), () => lines(after)) : rest };
  }
  const anchor = /\\tikzposterlatexaffectionproofoff[ \t]*\r?\n/.exec(rest) ?? /\r?\n/.exec(rest);
  const at = anchor ? anchor.index + anchor[0].length : rest.length;
  return { options, rest: rest.slice(0, at) + (anchor ? "" : "\n") + lines(after) + rest.slice(at) };
}

const toMm = (value: number, unit: string): number => (unit === "in" ? value * 25.4 : unit === "cm" ? value * 10 : value);

/** The page of a Typst source in mm from its `#set page(width:, height:)`, or undefined. */
function readTypstPageMm(text: string): [number, number] | undefined {
  const args = TYPST_PAGE.exec(text)?.[1] ?? "";
  const width = /width\s*:\s*([\d.]+)\s*(mm|cm|in)/.exec(args);
  const height = /height\s*:\s*([\d.]+)\s*(mm|cm|in)/.exec(args);
  return width && height ? [toMm(Number(width[1]), width[2]!), toMm(Number(height[1]), height[2]!)] : undefined;
}

/** The label of the size choice the source is at now (as listSourceDeckShapes names it), or undefined when it matches none. */
export function readSourceDeckShape(format: SourceDeckFormat, kind: DeckKind, text: string): string | undefined {
  const choices = listSourceDeckShapes(kind, format);
  if (format === "typst") {
    const page = readTypstPageMm(text);
    if (!page) return undefined;
    const [w, h] = page;
    return choices.find(({ shape }) => (shape.kind === "talk"
      ? Math.abs(h / w - (shape.aspect === "16:9" ? 9 / 16 : 3 / 4)) < 0.01
      : Math.abs(toMm(shape.size.w, shape.size.unit) - w) < 1 && Math.abs(toMm(shape.size.h, shape.size.unit) - h) < 1))?.label;
  }
  const classOptions = readOptions(DOCUMENT_CLASS.exec(text)?.[1]);
  if (kind === "talk") {
    // Beamer's default aspect ratio is 4:3.
    const ratio = classOptions.find((o) => /^aspectratio\s*=/.test(o))?.split("=")[1]?.trim() ?? "43";
    return ratio === "169" ? "16:9" : ratio === "43" ? "4:3" : undefined;
  }
  const posterOptions = readOptions(BEAMERPOSTER.exec(text)?.[1]);
  const paper = posterOptions.find((o) => /^size\s*=/.test(o))?.split("=")[1]?.trim() ?? classOptions.find((o) => /^a\dpaper$/.test(o))?.slice(0, 2);
  const landscape = posterOptions.some((o) => /^orientation\s*=\s*landscape$/.test(o)) || classOptions.includes("landscape");
  return choices.find(({ shape }) => shape.kind === "poster" && shape.paper === paper && (shape.landscape === true) === landscape)?.label;
}
