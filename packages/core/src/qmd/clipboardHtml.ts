// The text/html flavour of a copy from a note: the Markdown read as the note reads it and written as plain HTML that
// Word and Google Docs paste with their own styles (headings, paragraphs, marks, lists, tables, links, images, math).
import type { Mark, Node } from "prosemirror-model";
import { escapeHtml } from "../ui/index.js";
import { bodyToDoc } from "./editor/index.js";

/** Converts TeX to a MathML element, or undefined when it cannot; without one math is written as its TeX in `<code>`. */
export type TexToMathml = (tex: string, display: boolean) => string | undefined;

export interface ClipboardHtmlOptions { mathml?: TexToMathml }

/** An attribute block at the end of a heading's text (`{#sec-x}`), which a word processor would show as text. */
const TRAILING_ATTRIBUTES = /\s*\{[#.][^{}]*\}\s*$/;

function mathHtml(tex: string, display: boolean, options: ClipboardHtmlOptions): string {
  const trimmed = tex.trim();
  const mathml = options.mathml?.(trimmed, display);
  if (mathml !== undefined) return display ? `<p>${mathml}</p>` : mathml;
  return display ? `<p><code>$$${escapeHtml(trimmed)}$$</code></p>` : `<code>$${escapeHtml(trimmed)}$</code>`;
}

function wrapMark(mark: Mark, html: string): string {
  switch (mark.type.name) {
    case "strong": return `<strong>${html}</strong>`;
    case "em": return `<em>${html}</em>`;
    case "code": return `<code>${html}</code>`;
    case "link": {
      const href = mark.attrs.href as string;
      // A paper link means nothing outside LabShelf: its text ("key, p. 3") stays.
      return href.startsWith("labshelf:") ? html : `<a href="${escapeHtml(href)}">${html}</a>`;
    }
    default: return html;
  }
}

function inlineNodeHtml(node: Node, options: ClipboardHtmlOptions): string {
  switch (node.type.name) {
    case "text": return escapeHtml(node.text ?? "");
    // A soft line break (no marker) is a space in HTML too.
    case "hard_break": return node.attrs.marker === "" ? "\n" : "<br>";
    case "math_inline": case "math_result": return mathHtml(node.attrs.tex as string, false, options);
    case "image": return `<img src="${escapeHtml(node.attrs.src)}" alt="${escapeHtml(node.attrs.alt)}">`;
    case "citation": {
      const keys = node.attrs.keys as string[];
      return escapeHtml((node.attrs.raw as string | null) ?? `[${keys.map((key) => `@${key}`).join("; ")}]`);
    }
    case "eq_ref": return escapeHtml((node.attrs.raw as string | null) ?? `@${node.attrs.label as string}`);
    default: return escapeHtml(node.textContent);
  }
}

function inlineHtml(parent: Node, options: ClipboardHtmlOptions): string {
  let html = "";
  parent.forEach((child) => {
    html += child.marks.reduceRight((inner, mark) => wrapMark(mark, inner), inlineNodeHtml(child, options));
  });
  return html;
}

function childrenHtml(parent: Node, options: ClipboardHtmlOptions): string {
  let html = "";
  parent.forEach((child) => { html += blockHtml(child, options); });
  return html;
}

/** The lines of a fenced block without its first and last fence lines. */
function fencedInner(raw: string): string {
  const lines = raw.replace(/\r?\n$/, "").split(/\r?\n/);
  return lines.length >= 2 && /^:{3,}/.test(lines[0]!) && /^:{3,}\s*$/.test(lines.at(-1)!) ? lines.slice(1, -1).join("\n") : raw;
}

/** Markdown the note keeps as source: a `>` quote read again inside a blockquote, anything else as its text. */
function rawHtml(text: string, options: ClipboardHtmlOptions): string {
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  if (lines.every((line) => line.startsWith(">"))) {
    return `<blockquote>${render(lines.map((line) => line.replace(/^> ?/, "")).join("\n"), options)}</blockquote>`;
  }
  return `<p>${lines.map(escapeHtml).join("<br>")}</p>`;
}

function blockHtml(node: Node, options: ClipboardHtmlOptions): string {
  switch (node.type.name) {
    case "paragraph": return `<p>${inlineHtml(node, options)}</p>`;
    case "heading": {
      const level = Math.min(Math.max(node.attrs.level as number, 1), 6);
      return `<h${level}>${inlineHtml(node, options).replace(TRAILING_ATTRIBUTES, "")}</h${level}>`;
    }
    case "bullet_list": return `<ul>${childrenHtml(node, options)}</ul>`;
    case "ordered_list": {
      const order = node.attrs.order as number;
      return `<ol${order === 1 ? "" : ` start="${order}"`}>${childrenHtml(node, options)}</ol>`;
    }
    case "list_item": return `<li>${childrenHtml(node, options)}</li>`;
    case "task_item": return `<li>${node.attrs.checked ? "☑" : "☐"} ${childrenHtml(node, options)}</li>`;
    case "math_display": return mathHtml(node.attrs.tex as string, true, options);
    case "code_cell": return `<pre><code>${escapeHtml(node.attrs.code)}</code></pre>`;
    case "output": return "";
    case "table": return `<table>${childrenHtml(node, options)}</table>`;
    case "table_row": return `<tr>${childrenHtml(node, options)}</tr>`;
    case "table_header": return `<th>${inlineHtml(node, options)}</th>`;
    case "table_cell": return `<td>${inlineHtml(node, options)}</td>`;
    case "figure": return `<div>${render(fencedInner(node.attrs.raw as string), options)}</div>`;
    case "div_block": return `<div>${childrenHtml(node, options)}</div>`;
    case "raw_block": return rawHtml(node.attrs.text as string, options);
    default: return node.isTextblock ? `<p>${inlineHtml(node, options)}</p>` : childrenHtml(node, options);
  }
}

function render(markdown: string, options: ClipboardHtmlOptions): string {
  const doc = bodyToDoc(markdown);
  // An empty body reads as one empty paragraph, which a paste would turn into a blank line.
  return doc.childCount === 1 && doc.firstChild?.type.name === "paragraph" && doc.firstChild.childCount === 0 ? "" : childrenHtml(doc, options);
}

/**
 * The HTML a word processor pastes for a note fragment: headings h1-h6, paragraphs, strong/em/code, lists, tables, links
 * (a `labshelf:` link as its text), citations and cross references as their source text, images with their note-relative
 * `src`, a `>` quote as a blockquote, and math as MathML through `mathml` (else its TeX in `<code>`). Code cells show their
 * code, outputs nothing.
 */
export function markdownToClipboardHtml(markdown: string, options: ClipboardHtmlOptions = {}): string {
  return render(markdown, options);
}
