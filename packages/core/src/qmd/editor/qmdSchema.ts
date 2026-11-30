// Builds the ProseMirror schema of LabShelf Markdown item bodies and reads its citations.
// CONTRACT: documents/contracts/qmd-items.md#format
import { Schema, type AttributeSpec, type NodeSpec, type MarkSpec } from "prosemirror-model";
import { tableNodes } from "./tableSchema.js";

/** `marker` is the delimiter character, `*` or `_`; strong writes it twice. */
const marker = { marker: { default: "*", validate: "string" } };

const marks: Record<string, MarkSpec> = {
  em: {
    attrs: marker,
    parseDOM: [{ tag: "em" }, { tag: "i" }],
    toDOM: () => ["em", 0],
  },
  strong: {
    attrs: marker,
    parseDOM: [{ tag: "strong" }, { tag: "b" }],
    toDOM: () => ["strong", 0],
  },
  /** `ticks` is the length of the backtick run around the code. */
  code: {
    attrs: { ticks: { default: 1, validate: "number" } },
    parseDOM: [{ tag: "code" }],
    toDOM: () => ["code", 0],
  },
  /** `labshelf:` hrefs are ordinary links. */
  link: {
    attrs: { href: { validate: "string" } },
    inclusive: false,
    toDOM: (mark) => ["a", { href: mark.attrs.href as string }, 0],
  },
};

function validateKeys(value: unknown): void {
  if (!Array.isArray(value) || !value.every((key) => typeof key === "string")) { throw new RangeError("citation keys must be strings"); }
}

const inlineNodes: Record<string, NodeSpec> = {
  text: { group: "inline" },
  /** `marker` is what precedes the line ending: `\` for a hard break, the trailing spaces or nothing for a soft one. */
  hard_break: {
    group: "inline",
    inline: true,
    selectable: false,
    attrs: { marker: { default: "\\", validate: "string" } },
    parseDOM: [{ tag: "br" }],
    toDOM: () => ["br"],
  },
  math_inline: {
    group: "inline",
    inline: true,
    atom: true,
    attrs: { tex: { default: "", validate: "string" } },
    leafText: (node) => node.attrs.tex as string,
    toDOM: (node) => ["span", { "data-math": "inline" }, node.attrs.tex as string],
  },
  /** `[$tex$]{.labshelf-result engine=… source=…}`; `source` dates the result against the expression and the cells above. */
  math_result: {
    group: "inline",
    inline: true,
    atom: true,
    attrs: {
      tex: { default: "", validate: "string" },
      engine: { default: "", validate: "string" },
      source: { default: "", validate: "string" },
    },
    leafText: (node) => node.attrs.tex as string,
    toDOM: (node) => ["span", { "data-math": "result", "data-engine": node.attrs.engine as string, "data-source": node.attrs.source as string }, node.attrs.tex as string],
  },
  /** `attributes` is the text between the braces of a `{…}` block after the image (`width=60%`), or null without one. */
  image: {
    group: "inline",
    inline: true,
    atom: true,
    attrs: { src: { default: "", validate: "string" }, alt: { default: "", validate: "string" }, attributes: { default: null, validate: "string|null" } },
    toDOM: (node) => ["img", { src: node.attrs.src as string, alt: node.attrs.alt as string }],
  },
  /** `raw` is the exact source, used while it still reads as `keys`. */
  citation: {
    group: "inline",
    inline: true,
    atom: true,
    attrs: { keys: { default: [], validate: validateKeys }, raw: { default: null, validate: "string|null" } },
    toDOM: (node) => ["span", { "data-citation": (node.attrs.keys as string[]).join(" ") }, (node.attrs.keys as string[]).map((key) => `@${key}`).join("; ")],
  },
  /** `@eq-…` in prose: `label` is the `eq-…` label of a display equation; `raw` the exact source, used while it still reads as `label`. */
  eq_ref: {
    group: "inline",
    inline: true,
    atom: true,
    attrs: { label: { default: "", validate: "string" }, raw: { default: null, validate: "string|null" } },
    leafText: (node) => `@${node.attrs.label as string}`,
    toDOM: (node) => ["span", { "data-eq-ref": node.attrs.label as string }, `@${node.attrs.label as string}`],
  },
};

const text = (fallback: string | null): AttributeSpec => ({ default: fallback, validate: fallback === null ? "string|null" : "string" });

/**
 * `gap` holds the exact blank lines before a block, line endings included; null means the canonical gap: none for
 * the first block of its container and for lists and items inside an item, one empty line otherwise.
 */
const gap = { gap: text(null) };

const blockNodes: Record<string, NodeSpec> = {
  /** `eol` is the body's line ending; `trailing` the exact blank lines after the last block; `unterminated` a last line without ending. */
  doc: {
    content: "block+",
    attrs: { eol: text("\n"), trailing: text(""), unterminated: { default: false, validate: "boolean" } },
  },
  paragraph: {
    group: "block",
    content: "inline*",
    attrs: gap,
    parseDOM: [{ tag: "p" }],
    toDOM: () => ["p", 0],
  },
  /** `space` is the whitespace between the hashes and the text. */
  heading: {
    group: "block",
    content: "inline*",
    defining: true,
    attrs: { level: { default: 1, validate: "number" }, space: text(null), ...gap },
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
    toDOM: (node) => [`h${node.attrs.level as number}`, 0],
  },
  bullet_list: {
    group: "block",
    content: "(list_item | task_item)+",
    attrs: { marker: text("-"), ...gap },
    parseDOM: [{ tag: "ul" }],
    toDOM: () => ["ul", 0],
  },
  ordered_list: {
    group: "block",
    content: "list_item+",
    attrs: { order: { default: 1, validate: "number" }, delimiter: text("."), ...gap },
    parseDOM: [{ tag: "ol" }],
    toDOM: (node) => ["ol", { start: node.attrs.order as number }, 0],
  },
  /** `prefix` is the exact marker text before the item's content, such as `2. ` or `-   `. */
  list_item: {
    content: "paragraph block*",
    defining: true,
    attrs: { prefix: text(null), ...gap },
    parseDOM: [{ tag: "li" }],
    toDOM: () => ["li", 0],
  },
  /** `prefix` is the text before `[`, `mark` the checked letter (`x` or `X`), `space` the text between `]` and the content. */
  task_item: {
    content: "paragraph block*",
    defining: true,
    attrs: { checked: { default: false, validate: "boolean" }, mark: text("x"), prefix: text(null), space: text(null), ...gap },
    toDOM: (node) => ["li", { "data-task": node.attrs.checked ? "done" : "open" }, 0],
  },
  /** `label` is `eq-…` or null. */
  math_display: {
    group: "block",
    atom: true,
    attrs: { tex: text(""), label: text(null), ...gap },
    leafText: (node) => node.attrs.tex as string,
    toDOM: (node) => ["div", { "data-math": "display" }, node.attrs.tex as string],
  },
  /**
   * `options` and `code` hold whole lines, each ending with `\n`. `fence` is the opening fence, `info` the exact text
   * after it, `close` the exact closing line; they are used while they still agree with `lang` and `fence`.
   */
  code_cell: {
    group: "block",
    atom: true,
    attrs: {
      lang: text(null), options: text(""), code: text(""), fence: text("```"), info: text(null), close: text(null), ...gap,
    },
    leafText: (node) => (node.attrs.options as string) + (node.attrs.code as string),
    toDOM: (node) => ["pre", { "data-lang": (node.attrs.lang as string | null) ?? "" }, node.attrs.code as string],
  },
  /** `raw` is the exact bytes of the whole output block; the other attributes are read from its opening line. */
  output: {
    group: "block",
    atom: true,
    attrs: { cell: text(""), source: text(""), engine: text(null), ran: text(null), raw: text(""), ...gap },
    leafText: (node) => node.attrs.raw as string,
    toDOM: (node) => ["pre", { "data-output": node.attrs.cell as string }, node.attrs.raw as string],
  },
  /** `raw` is the exact bytes of the whole figure block (D1); the figure is derived from it, never stored. */
  figure: {
    group: "block",
    atom: true,
    attrs: { raw: text(""), ...gap },
    leafText: (node) => node.attrs.raw as string,
    toDOM: (node) => ["pre", { "data-figure": "" }, node.attrs.raw as string],
  },
  /**
   * A fenced div drawn as a box: a callout, a theorem-like block, a proof, a row of columns or one column (DIV_KINDS). `opener` and `close` are its
   * exact fence lines without their endings, `kind` what it shows as, `trailing` the exact blank lines before the closing fence. Code cells and
   * outputs never go inside one: the notebook reads cells at the top level only.
   */
  div_block: {
    group: "block",
    content: "(paragraph | heading | bullet_list | ordered_list | math_display | table | figure | raw_block | div_block)+",
    defining: true,
    attrs: { opener: text(":::"), close: text(":::"), kind: text("note"), trailing: text(""), ...gap },
    toDOM: (node) => ["div", { class: "qmd-div", "data-kind": node.attrs.kind as string }, 0],
  },
  /** Markdown outside the subset, kept byte for byte (line endings included) and shown as source. */
  raw_block: {
    group: "block",
    atom: true,
    attrs: { text: text(""), ...gap },
    leafText: (node) => node.attrs.text as string,
    toDOM: (node) => ["pre", { "data-raw": "" }, node.attrs.text as string],
  },
};

export const qmdSchema = new Schema({ nodes: { ...blockNodes, ...tableNodes, ...inlineNodes }, marks });

const CITATION = /^\[(@[^\s;[\]]+(?:;[ \t]*@[^\s;[\]]+)*)\]/;

/** Returns the citation at the start of `source` with its length, or null. */
export function matchCitation(source: string): { keys: string[]; length: number } | null {
  const match = CITATION.exec(source);
  if (!match?.[1]) return null;
  return { keys: match[1].split(";").map((key) => key.trim().slice(1)), length: match[0].length };
}

// A trailing `:` or `-` ends the sentence, not the label, as Pandoc reads a reference.
const EQ_REF = /@(eq-[A-Za-z0-9_:-]*[A-Za-z0-9_])/y;
const WORD = /[\p{L}\p{N}_]/u;

/** Returns the `@eq-…` reference at `at` of `source` (the `eq-…` label and the source length), or null; an `@` after a word character, as in an email, is none. */
export function matchEquationRef(source: string, at: number): { label: string; length: number } | null {
  if (at > 0 && WORD.test(source[at - 1] ?? "")) return null;
  EQ_REF.lastIndex = at;
  const match = EQ_REF.exec(source);
  return match?.[1] ? { label: match[1], length: match[0].length } : null;
}
