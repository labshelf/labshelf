/** Writes the office document tree as qmd Markdown: # headings, ** and *, nested lists, pipe tables, $ math, [^n] footnotes and [@key] citations. */

import { officeHtmlToDocument } from "./document.js";
import { wrapCore } from "../../encoding/htmlTree.js";
import { citeKeys } from "./latex.js";
import type { OfficeBlock, OfficeCitationResolver, OfficeInline, OfficeMarkdownOptions } from "./types.js";

interface Context { resolve: OfficeCitationResolver | undefined; baseLevel: number }

const escapeText = (text: string): string => text.replace(/([\\`*_[\]$])/g, "\\$1").replace(/(^|[\s(])@/g, "$1\\@");

function code(text: string): string {
  const fence = "`".repeat(Math.max(1, ...[...text.matchAll(/`+/g)].map((run) => run[0].length + 1)));
  return fence === "`" ? `\`${text}\`` : `${fence} ${text} ${fence}`;
}

function inline(node: OfficeInline, context: Context): string {
  switch (node.type) {
    case "text": return escapeText(node.text);
    case "bold": return wrapCore(inlines(node.children, context), (core) => `**${core}**`);
    case "italic": case "underline": return wrapCore(inlines(node.children, context), (core) => `*${core}*`);
    case "code": return code(node.text);
    case "link": {
      const label = inlines(node.children, context);
      if (label.trim() === escapeText(node.href)) { return `<${node.href}>`; }
      return wrapCore(label, (core) => `[${core}](${node.href.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29")})`);
    }
    case "math": return `$${node.tex}$`;
    case "footnoteRef": return `[^${node.id}]`;
    case "citation": {
      const keys = citeKeys(node.items, context.resolve);
      return keys === undefined ? escapeText(node.text) : `[${keys.map((key) => `@${key}`).join("; ")}]`;
    }
    case "break": return "\\\n";
  }
}

const inlines = (nodes: readonly OfficeInline[], context: Context): string => nodes.map((node) => inline(node, context)).join("");

// Keeps a paragraph that starts like a heading, quote or list item a paragraph.
const escapeStart = (text: string): string => text.replace(/^(#{1,6}\s|>|[-+]\s)/, "\\$1").replace(/^(\d+)([.)]\s)/, "$1\\$2");

const indent = (text: string, by: number): string => text.split("\n").map((line, at) => at === 0 || line === "" ? line : " ".repeat(by) + line).join("\n");

function renderList(block: OfficeBlock & { type: "list" }, context: Context): string {
  return block.items.map((item, at) => {
    const marker = block.ordered ? `${at + 1}. ` : "- ";
    let content = "";
    item.blocks.forEach((inner, index) => {
      const text = renderBlock(inner, context);
      if (text === "") { return; }
      content += content === "" ? (inner.type === "list" && index === 0 ? `\n${text}` : text) : `${inner.type === "list" ? "\n" : "\n\n"}${text}`;
    });
    return `${marker}${indent(content, marker.length)}`.replace(/[ ]+$/gm, "");
  }).join("\n");
}

function renderBlock(block: OfficeBlock, context: Context): string {
  switch (block.type) {
    case "heading": return `${"#".repeat(Math.min(6, Math.max(1, block.level + context.baseLevel)))} ${inlines(block.inlines, context)}`;
    case "paragraph": return escapeStart(inlines(block.inlines, context));
    case "list": return renderList(block, context);
    case "table": {
      const columns = Math.max(...block.rows.map((row) => row.length));
      const line = (row: OfficeInline[][]): string => `| ${Array.from({ length: columns }, (_, at) => inlines(row[at] ?? [], context).replace(/\\\n/g, " ").replace(/\|/g, "\\|")).join(" | ")} |`;
      return [line(block.rows[0]!), `| ${Array.from({ length: columns }, () => "---").join(" | ")} |`, ...block.rows.slice(1).map(line)].join("\n");
    }
    case "quote": return block.blocks.map((inner) => renderBlock(inner, context)).join("\n\n").split("\n").map((line) => line === "" ? ">" : `> ${line}`).join("\n");
    case "math": return block.display ? `$$\n${block.tex}\n$$` : `$${block.tex}$`;
    case "image": return `![${escapeText(block.alt)}](${block.src.replace(/ /g, "%20")})`;
    case "footnote": {
      const body = block.blocks.map((inner) => renderBlock(inner, context)).filter((text) => text !== "").join("\n\n");
      return `[^${block.id}]: ${body.split("\n").map((line, at) => at === 0 || line === "" ? line : `    ${line}`).join("\n")}`;
    }
  }
}

/** @returns the qmd Markdown of HTML pasted from Word or Google Docs: blocks one blank line apart, footnote definitions last, no final newline. */
export function officeHtmlToMarkdown(html: string, options: OfficeMarkdownOptions = {}): string {
  const context: Context = { resolve: options.resolveCitation, baseLevel: Math.max(0, options.baseLevel ?? 0) };
  return officeHtmlToDocument(html).map((block) => renderBlock(block, context)).filter((text) => text !== "").join("\n\n").replace(/[ \t]+$/gm, "").trim();
}
