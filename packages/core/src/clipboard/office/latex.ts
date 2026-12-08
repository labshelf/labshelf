/** Writes the office document tree as LaTeX: sectioning by heading level, itemize/enumerate, tabular, \footnote, inline and display math and \cite. */

import { wrapCore } from "../../encoding/htmlTree.js";
import { escapeLatexText } from "../../latex/escape.js";
import { officeHtmlToDocument } from "./document.js";
import type { OfficeBlock, OfficeCitationResolver, OfficeInline, OfficeLatexOptions } from "./types.js";

interface Context { footnotes: Map<string, OfficeBlock[]>; resolve: OfficeCitationResolver | undefined }

const SECTIONS = ["section", "subsection", "subsubsection", "paragraph", "subparagraph"];

const escapeUrl = (url: string): string => url.replace(/[\\#%{}]/g, (character) => `\\${character}`);

/** The cite keys of every cited work, or undefined when one of them has none. */
export function citeKeys(items: ReadonlyArray<{ doi?: string; title?: string }>, resolve: OfficeCitationResolver | undefined): string[] | undefined {
  if (resolve === undefined || items.length === 0) { return undefined; }
  const keys: string[] = [];
  for (const item of items) {
    const query: { doi?: string; title?: string } = {};
    if (item.doi !== undefined) { query.doi = item.doi; }
    if (item.title !== undefined) { query.title = item.title; }
    const key = resolve(query);
    if (key === undefined || key === "") { return undefined; }
    keys.push(key);
  }
  return keys;
}

function inline(node: OfficeInline, context: Context): string {
  switch (node.type) {
    case "text": return escapeLatexText(node.text);
    case "bold": return wrapCore(inlines(node.children, context), (core) => `\\textbf{${core}}`);
    case "italic": case "underline": return wrapCore(inlines(node.children, context), (core) => `\\emph{${core}}`);
    case "code": return `\\texttt{${escapeLatexText(node.text)}}`;
    case "link": {
      const label = inlines(node.children, context);
      return label.trim() === node.href ? `\\url{${escapeUrl(node.href)}}` : wrapCore(label, (core) => `\\href{${escapeUrl(node.href)}}{${core}}`);
    }
    case "math": return `$${node.tex}$`;
    case "footnoteRef": {
      const blocks = context.footnotes.get(node.id);
      return blocks === undefined ? "" : `\\footnote{${blocks.map((block) => renderBlock(block, context)).filter((text) => text !== "").join("\n\n")}}`;
    }
    case "citation": {
      const keys = citeKeys(node.items, context.resolve);
      return keys === undefined ? escapeLatexText(node.text) : `\\cite{${keys.join(",")}}`;
    }
    case "break": return "\\\\\n";
  }
}

const inlines = (nodes: readonly OfficeInline[], context: Context): string => nodes.map((node) => inline(node, context)).join("");

const indent = (text: string): string => text.split("\n").map((line) => line === "" ? line : `  ${line}`).join("\n");

function renderBlock(block: OfficeBlock, context: Context, sections: readonly string[] = SECTIONS): string {
  switch (block.type) {
    case "heading": return `\\${sections[Math.min(block.level - 1, sections.length - 1)]}{${inlines(block.inlines, context)}}`;
    case "paragraph": return inlines(block.inlines, context);
    case "list": {
      const environment = block.ordered ? "enumerate" : "itemize";
      const items = block.items.map((item) => {
        const parts = item.blocks.map((inner) => renderBlock(inner, context, sections)).filter((text) => text !== "");
        const first = parts[0] !== undefined && item.blocks[0]?.type !== "list" ? parts.shift()! : "";
        return [`\\item${first === "" ? "" : ` ${first}`}`, ...parts].join("\n");
      });
      return `\\begin{${environment}}\n${indent(items.join("\n"))}\n\\end{${environment}}`;
    }
    case "table": {
      const columns = Math.max(...block.rows.map((row) => row.length));
      const rows = block.rows.map((row) => `${Array.from({ length: columns }, (_, at) => row[at] === undefined ? "" : inlines(row[at]!, context).replace(/\\\\\n/g, " ")).join(" & ")} \\\\`);
      return ["\\begin{tabular}{" + "l".repeat(columns) + "}", "\\hline", rows[0]!, "\\hline", ...rows.slice(1), ...(rows.length > 1 ? ["\\hline"] : []), "\\end{tabular}"].join("\n");
    }
    case "quote": return `\\begin{quote}\n${block.blocks.map((inner) => renderBlock(inner, context, sections)).join("\n\n")}\n\\end{quote}`;
    case "math": return block.display ? `\\[\n${block.tex}\n\\]` : `$${block.tex}$`;
    case "image": return `% \\includegraphics{${block.src}}${block.alt === "" ? "" : ` % ${block.alt.replace(/\s+/g, " ")}`}`;
    case "footnote": return "";
  }
}

/** @returns the LaTeX of HTML pasted from Word or Google Docs: blocks one blank line apart, footnotes at their reference, no final newline. */
export function officeHtmlToLatex(html: string, options: OfficeLatexOptions = {}): string {
  const blocks = officeHtmlToDocument(html);
  const footnotes = new Map(blocks.flatMap((block) => block.type === "footnote" ? [[block.id, block.blocks] as const] : []));
  const chapters = /^(?:book|report|scrbook|scrreprt|memoir)$/.test(options.documentClass ?? "");
  const sections = (chapters ? ["chapter", ...SECTIONS] : SECTIONS).slice(Math.max(0, options.baseLevel ?? 0));
  const context: Context = { footnotes, resolve: options.resolveCitation };
  return blocks.map((block) => renderBlock(block, context, sections.length > 0 ? sections : ["subparagraph"])).filter((text) => text !== "").join("\n\n").replace(/[ \t]+$/gm, "").trim();
}
