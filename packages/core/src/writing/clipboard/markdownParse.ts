// A small reader of the qmd Markdown a note fragment carries, into blocks and inline pieces that the LaTeX and Typst
// writers turn into source; anything it does not know stays text.
import { parsePaperLink } from "../../library/record.js";

export interface CitePart { key: string; locator?: string }

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "math"; tex: string; display: boolean }
  /** `[see @a, p. 4; @b]`: the text before the first key, then each key with its locator. */
  | { kind: "cite"; prefix: string; parts: CitePart[] }
  /** A `labshelf:` page link, cited at its page. */
  | { kind: "pageCite"; key: string; page?: number }
  | { kind: "link"; url: string; children: Inline[] }
  /** A Quarto cross-reference, `@fig-a`, `@eq-a`, `@tbl-a`, `@sec-a`. */
  | { kind: "ref"; prefix: RefPrefix; name: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "em"; children: Inline[] }
  | { kind: "image"; alt: string; path: string };

export type RefPrefix = "fig" | "eq" | "tbl" | "sec";

export interface ListItem { depth: number; ordered: boolean; text: string }
type Align = "l" | "c" | "r";

export type Block =
  | { kind: "heading"; level: number; text: string; id?: string }
  | { kind: "paragraph"; text: string }
  /** Display math; `raw` is the original lines, kept when the equation has no label. */
  | { kind: "math"; tex: string; raw: string; id?: string }
  | { kind: "list"; items: ListItem[] }
  | { kind: "quote"; text: string }
  | { kind: "figure"; alt: string; path: string; id?: string }
  | { kind: "table"; align: Align[]; header: string[]; rows: string[][]; caption?: string; id?: string }
  | { kind: "code"; text: string };

// ---------- inline ----------

const WORD = /[\p{L}\p{N}_]/u;
const ESCAPE = /\\([\\`*_{}[\]()#+\-.!$@<>~|])/y;
const CODE = /`([^`\n]+)`/y;
const DISPLAY_MATH = /\$\$([\s\S]+?)\$\$/y;
// Pandoc's rule: no space just inside the dollars, and no digit right after the closing one ("$5 and $6" is not math).
const MATH = /\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/y;
const IMAGE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)(?:\{[^}]*\})?/y;
const LINK = /\[((?:[^[\]]|\[[^\]]*\])*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/y;
const CITE_GROUP = /\[([^[\]]*@[^[\]]*)\](?!\()/y;
const REF = /@(fig|eq|tbl|sec)-([\p{L}\p{N}_-]*[\p{L}\p{N}_])/uy;
const STRONG = /(\*\*|__)(?=\S)([\s\S]+?)(?<=\S)\1/y;
const EM = /(\*|_)(?=[^\s*_])([\s\S]+?)(?<=[^\s*_])\1/y;
const CITE_PART = /^\s*(?:([\s\S]*?)\s)?-?@([\p{L}\p{N}_][\p{L}\p{N}_:.#$%&+?<>~/-]*?)[.:]*\s*(?:,\s*([\s\S]*?))?\s*$/u;

/** The keys of a citation group, or undefined when a part has no key (the brackets are then text). */
function parseCiteGroup(content: string): Inline | undefined {
  const parts: CitePart[] = [];
  let prefix = "";
  for (const [index, raw] of content.split(";").entries()) {
    const match = CITE_PART.exec(raw);
    if (!match) return undefined;
    const [, before = "", key = "", locator] = match;
    if (index === 0) prefix = before.trim();
    else if (before.trim() !== "") return undefined;
    parts.push(locator === undefined || locator === "" ? { key } : { key, locator });
  }
  return { kind: "cite", prefix, parts };
}

type Rule = (text: string, at: number) => { inline: Inline[]; end: number } | null | undefined;

const sticky = (pattern: RegExp, text: string, at: number): RegExpExecArray | null => {
  pattern.lastIndex = at;
  return pattern.exec(text);
};

const isWordBefore = (text: string, at: number): boolean => at > 0 && WORD.test(text[at - 1]!);

const RULES: readonly Rule[] = [
  (text, at) => { const m = sticky(ESCAPE, text, at); return m && { inline: [{ kind: "text", text: m[1]! }], end: at + m[0].length }; },
  (text, at) => { const m = sticky(CODE, text, at); return m && { inline: [{ kind: "code", text: m[1]! }], end: at + m[0].length }; },
  (text, at) => { const m = sticky(DISPLAY_MATH, text, at); return m && { inline: [{ kind: "math", tex: m[1]!, display: true }], end: at + m[0].length }; },
  (text, at) => { const m = sticky(MATH, text, at); return m && { inline: [{ kind: "math", tex: m[1]!, display: false }], end: at + m[0].length }; },
  (text, at) => { const m = sticky(IMAGE, text, at); return m && { inline: [{ kind: "image", alt: m[1]!, path: m[2]! }], end: at + m[0].length }; },
  (text, at) => {
    const m = sticky(LINK, text, at);
    if (!m) return undefined;
    const page = parsePaperLink(m[2]!);
    const inline: Inline = page ? { kind: "pageCite", key: page.citeKey, ...(page.page === undefined ? {} : { page: page.page }) } : { kind: "link", url: m[2]!, children: parseInline(m[1]!) };
    return { inline: [inline], end: at + m[0].length };
  },
  (text, at) => {
    const m = sticky(CITE_GROUP, text, at);
    const cite = m && parseCiteGroup(m[1]!);
    return cite ? { inline: [cite], end: at + m[0].length } : undefined;
  },
  (text, at) => {
    if (isWordBefore(text, at)) return undefined;
    const m = sticky(REF, text, at);
    return m && { inline: [{ kind: "ref", prefix: m[1] as RefPrefix, name: m[2]! }], end: at + m[0].length };
  },
  (text, at) => {
    const m = sticky(STRONG, text, at);
    if (!m || (m[1] === "__" && (isWordBefore(text, at) || WORD.test(text[at + m[0].length] ?? "")))) return undefined;
    return { inline: [{ kind: "strong", children: parseInline(m[2]!) }], end: at + m[0].length };
  },
  (text, at) => {
    const m = sticky(EM, text, at);
    // An underscore inside a word (snake_case) is no emphasis.
    if (!m || (m[1] === "_" && (isWordBefore(text, at) || WORD.test(text[at + m[0].length] ?? "")))) return undefined;
    return { inline: [{ kind: "em", children: parseInline(m[2]!) }], end: at + m[0].length };
  },
];

const TRIGGERS = new Set(["\\", "`", "$", "!", "[", "@", "*", "_"]);

/** The inline pieces of a run of text; adjacent text is merged. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const pushText = (piece: string): void => {
    const last = out.at(-1);
    if (last?.kind === "text") last.text += piece;
    else out.push({ kind: "text", text: piece });
  };
  let at = 0;
  while (at < text.length) {
    const found = TRIGGERS.has(text[at]!) ? RULES.reduce<ReturnType<Rule>>((hit, rule) => hit ?? rule(text, at) ?? undefined, undefined) : undefined;
    if (!found) { pushText(text[at]!); at += 1; continue; }
    for (const piece of found.inline) {
      if (piece.kind === "text") pushText(piece.text);
      else out.push(piece);
    }
    at = found.end;
  }
  return out;
}

// ---------- blocks ----------

const HEADING = /^(#{1,6})\s+(.*?)(?:\s+\{#([^}\s]+)[^}]*\})?\s*#*\s*$/;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const FIGURE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)(?:\{([^}]*)\})?$/;
const FENCE = /^(`{3,}|~{3,})/;
const TABLE_SEPARATOR = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;
const TABLE_CAPTION = /^(?::|Table:)\s*(.*?)(?:\s*\{#([^}\s]+)[^}]*\})?\s*$/;
const ATTRIBUTE_ID = /\{#([^}\s]+)[^}]*\}/;

/** The cells of a pipe-table row, without the outer pipes; `\|` stays in its cell. */
function splitRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
}

function readAlign(cell: string): Align {
  if (/^:-+:$/.test(cell)) return "c";
  if (/-+:$/.test(cell)) return "r";
  return "l";
}

const isBlank = (line: string): boolean => line.trim() === "";

/** Whether the line opens a block other than a paragraph, so a paragraph ends before it. */
function startsBlock(lines: readonly string[], index: number): boolean {
  const line = lines[index]!;
  const trimmed = line.trim();
  return HEADING.test(line) || ITEM.test(line) || trimmed.startsWith("$$") || trimmed.startsWith(">") || FENCE.test(trimmed) || FIGURE.test(trimmed)
    || (trimmed.startsWith("|") && TABLE_SEPARATOR.test(lines[index + 1]?.trim() ?? ""));
}

type Reader = (lines: readonly string[], index: number) => { block: Block; next: number } | undefined;

const readHeading: Reader = (lines, index) => {
  const m = HEADING.exec(lines[index]!);
  return m ? { block: { kind: "heading", level: m[1]!.length, text: m[2]!, ...(m[3] ? { id: m[3] } : {}) }, next: index + 1 } : undefined;
};

const readMath: Reader = (lines, index) => {
  const first = lines[index]!.trim();
  if (!first.startsWith("$$")) return undefined;
  let end = index;
  let body = first.slice(2);
  // The closing `$$` is on the first line or on a later one; without one the line is text.
  while (!body.includes("$$")) {
    end += 1;
    if (end >= lines.length) return undefined;
    body += `\n${lines[end]!}`;
  }
  const close = body.indexOf("$$");
  const id = ATTRIBUTE_ID.exec(body.slice(close + 2))?.[1];
  const raw = lines.slice(index, end + 1).join("\n").replace(/\s*\{#[^}]*\}\s*$/, "");
  return { block: { kind: "math", tex: body.slice(0, close).trim(), raw, ...(id ? { id } : {}) }, next: end + 1 };
};

const readFence: Reader = (lines, index) => {
  const fence = FENCE.exec(lines[index]!.trim())?.[1];
  if (!fence) return undefined;
  let end = index + 1;
  while (end < lines.length && !lines[end]!.trim().startsWith(fence)) end += 1;
  return { block: { kind: "code", text: lines.slice(index + 1, end).join("\n") }, next: Math.min(end + 1, lines.length) };
};

const readFigure: Reader = (lines, index) => {
  const m = FIGURE.exec(lines[index]!.trim());
  if (!m) return undefined;
  const id = m[3] && /#([^\s}]+)/.exec(m[3])?.[1];
  return { block: { kind: "figure", alt: m[1]!, path: m[2]!, ...(id ? { id } : {}) }, next: index + 1 };
};

const readQuote: Reader = (lines, index) => {
  let end = index;
  while (end < lines.length && lines[end]!.trim().startsWith(">")) end += 1;
  if (end === index) return undefined;
  const text = lines.slice(index, end).map((line) => line.trim().replace(/^>\s?/, "")).join("\n");
  return { block: { kind: "quote", text }, next: end };
};

const readTable: Reader = (lines, index) => {
  if (!lines[index]!.trim().startsWith("|") || !TABLE_SEPARATOR.test(lines[index + 1]?.trim() ?? "")) return undefined;
  const header = splitRow(lines[index]!);
  const align = splitRow(lines[index + 1]!).map(readAlign);
  let end = index + 2;
  const rows: string[][] = [];
  while (end < lines.length && lines[end]!.trim().startsWith("|")) rows.push(splitRow(lines[end++]!));
  // A Quarto caption, `: Caption {#tbl-a}`, after one blank line at most.
  const captionAt = isBlank(lines[end] ?? "x") ? end + 1 : end;
  const caption = TABLE_CAPTION.exec(lines[captionAt] ?? "");
  const table: Block = { kind: "table", align, header, rows };
  if (!caption) return { block: table, next: end };
  return { block: { ...table, caption: caption[1]!, ...(caption[2] ? { id: caption[2] } : {}) }, next: captionAt + 1 };
};

/** A list, nested by indent; an indented line that is no item continues the item before it. */
const readList: Reader = (lines, index) => {
  if (!ITEM.test(lines[index]!)) return undefined;
  const items: ListItem[] = [];
  const indents: number[] = [];
  let end = index;
  for (; end < lines.length; end += 1) {
    const line = lines[end]!;
    const m = ITEM.exec(line);
    if (m) {
      const indent = m[1]!.replace(/\t/g, "    ").length;
      while (indents.length > 0 && indents.at(-1)! > indent) indents.pop();
      if (indents.length === 0 || indents.at(-1)! < indent) indents.push(indent);
      items.push({ depth: indents.length - 1, ordered: /\d/.test(m[2]!), text: m[3]! });
    } else if (!isBlank(line) && /^\s/.test(line) && items.length > 0) {
      items.at(-1)!.text += `\n${line.trim()}`;
    } else break;
  }
  return { block: { kind: "list", items }, next: end };
};

const READERS: readonly Reader[] = [readFence, readMath, readHeading, readFigure, readTable, readQuote, readList];

/** The blocks of a Markdown fragment, blank lines dropped. */
export function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    if (isBlank(lines[index]!)) { index += 1; continue; }
    const read = READERS.reduce<ReturnType<Reader>>((hit, reader) => hit ?? reader(lines, index), undefined);
    if (read) { blocks.push(read.block); index = read.next; continue; }
    let end = index + 1;
    while (end < lines.length && !isBlank(lines[end]!) && !startsBlock(lines, end)) end += 1;
    blocks.push({ kind: "paragraph", text: lines.slice(index, end).join("\n") });
    index = end;
  }
  return blocks;
}
