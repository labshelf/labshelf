// Writes a note fragment (qmd Markdown) as LaTeX or Typst source, for a paste into a manuscript: headings, emphasis,
// lists, quotes, math, figures, pipe tables, citations and cross-references; anything else stays text, escaped.
import { escapeLatexText } from "../../latex/index.js";
import { parseBlocks, parseInline, type Block, type CitePart, type Inline, type ListItem, type RefPrefix } from "./markdownParse.js";

export interface MarkdownToLatexOptions {
  /** The project's cite command (`\\citep`); `\\cite` when absent. */
  citeCommand?: string;
}

const LATEX_HEADINGS = ["\\section", "\\subsection", "\\subsubsection"];

/** A Quarto id (`eq-energy`) as a LaTeX label (`eq:energy`); an id of no known kind stays as it is. */
export function deriveLatexLabel(id: string): string {
  return id.replace(/^(fig|eq|tbl|sec)-/, "$1:");
}

/** Text escaped line by line, so the fragment keeps its line breaks. */
const escapeLines = (text: string): string => text.split("\n").map(escapeLatexText).join("\n");

/** `p. 4` → `p.~4`, `pp. 4-6` → `pp.~4--6`; any other locator escaped as text. */
function formatLatexLocator(locator: string): string {
  const page = /^(pp?\.)\s*(\d+)(?:\s*[-–]+\s*(\d+))?$/.exec(locator.trim());
  if (!page) return escapeLatexText(locator);
  return `${page[1]}~${page[2]}${page[3] === undefined ? "" : `--${page[3]}`}`;
}

function writeLatexCite(prefix: string, parts: readonly CitePart[], command: string): string {
  const lead = prefix === "" ? "" : `${escapeLatexText(prefix)} `;
  if (parts.every((part) => part.locator === undefined)) return `${lead}${command}{${parts.map((part) => part.key).join(",")}}`;
  return lead + parts.map((part) => `${command}${part.locator === undefined ? "" : `[${formatLatexLocator(part.locator)}]`}{${part.key}}`).join(", ");
}

const latexRef = (prefix: RefPrefix, name: string): string => `${prefix === "eq" ? "\\eqref" : "\\ref"}{${prefix}:${name}}`;

/** `\href` reads `#` and `%` as its own, so they are escaped in the URL. */
const escapeUrl = (url: string): string => url.replace(/[#%]/g, (char) => `\\${char}`);

function writeLatexInline(pieces: readonly Inline[], command: string): string {
  return pieces.map((piece): string => {
    switch (piece.kind) {
      case "text": return escapeLines(piece.text);
      case "code": return `\\texttt{${escapeLatexText(piece.text)}}`;
      case "math": return piece.display ? `$$${piece.tex}$$` : `$${piece.tex}$`;
      case "cite": return writeLatexCite(piece.prefix, piece.parts, command);
      case "pageCite": return `${command}${piece.page === undefined ? "" : `[p.~${piece.page}]`}{${piece.key}}`;
      case "link": return `\\href{${escapeUrl(piece.url)}}{${writeLatexInline(piece.children, command)}}`;
      case "ref": return latexRef(piece.prefix, piece.name);
      case "strong": return `\\textbf{${writeLatexInline(piece.children, command)}}`;
      case "em": return `\\emph{${writeLatexInline(piece.children, command)}}`;
      case "image": return `\\includegraphics{${piece.path}}`;
    }
  }).join("");
}

/** itemize and enumerate environments opened and closed by each item's depth and kind. */
function writeLatexList(items: readonly ListItem[], inline: (text: string) => string): string {
  const out: string[] = [];
  const open: boolean[] = [];
  const indent = (depth: number): string => "  ".repeat(depth);
  const close = (): void => { const ordered = open.pop()!; out.push(`${indent(open.length)}\\end{${ordered ? "enumerate" : "itemize"}}`); };
  for (const item of items) {
    while (open.length > item.depth + 1) close();
    if (open.length === item.depth + 1 && open.at(-1) !== item.ordered) close();
    while (open.length < item.depth + 1) { out.push(`${indent(open.length)}\\begin{${item.ordered ? "enumerate" : "itemize"}}`); open.push(item.ordered); }
    out.push(`${indent(open.length)}\\item ${inline(item.text)}`);
  }
  while (open.length > 0) close();
  return out.join("\n");
}

function writeLatexBlock(block: Block, inline: (text: string) => string): string {
  switch (block.kind) {
    case "heading": {
      const command = LATEX_HEADINGS[block.level - 1] ?? "\\paragraph";
      return `${command}{${inline(block.text)}}${block.id ? `\\label{${deriveLatexLabel(block.id)}}` : ""}`;
    }
    case "paragraph": return inline(block.text);
    case "math": return block.id ? `\\begin{equation}\n${block.tex}\n\\label{${deriveLatexLabel(block.id)}}\n\\end{equation}` : block.raw;
    case "list": return writeLatexList(block.items, inline);
    case "quote": return `\\begin{quote}\n${inline(block.text)}\n\\end{quote}`;
    case "figure":
      return ["\\begin{figure}[htbp]", "  \\centering", `  \\includegraphics{${block.path}}`, `  \\caption{${inline(block.alt)}}`,
        ...(block.id ? [`  \\label{${deriveLatexLabel(block.id)}}`] : []), "\\end{figure}"].join("\n");
    case "table": {
      const row = (cells: readonly string[]): string => `  ${cells.map(inline).join(" & ")} \\\\`;
      const tabular = [`\\begin{tabular}{${block.align.join("")}}`, "  \\hline", row(block.header), "  \\hline", ...block.rows.map(row), "  \\hline", "\\end{tabular}"];
      if (block.caption === undefined) return tabular.join("\n");
      return ["\\begin{table}[htbp]", "\\centering", `\\caption{${inline(block.caption)}}`, ...(block.id ? [`\\label{${deriveLatexLabel(block.id)}}`] : []), ...tabular, "\\end{table}"].join("\n");
    }
    case "code": return `\\begin{verbatim}\n${block.text}\n\\end{verbatim}`;
  }
}

/**
 * A qmd note fragment as LaTeX: headings as `\section` and below, `**bold**`, `*em*`, `` `code` ``, math kept (a labelled
 * `$$…$$ {#eq-a}` becomes an `equation` with `\label{eq:a}`), lists as itemize or enumerate, `[@a; @b]` as one citation,
 * a `labshelf:key#pN` link as a citation of page N, other links as `\href`, quotes, figures, pipe tables, `@fig-a` and
 * `@eq-a` as `\ref` and `\eqref`, and LaTeX's special characters in the text escaped.
 */
export function markdownToLatex(markdown: string, options: MarkdownToLatexOptions = {}): string {
  const command = options.citeCommand ?? "\\cite";
  const inline = (text: string): string => writeLatexInline(parseInline(text), command);
  return parseBlocks(markdown).map((block) => writeLatexBlock(block, inline)).join("\n\n");
}

// ---------- Typst ----------

const TYPST_SPECIAL = /[\\#$@*_<>`[\]]/g;
const escapeTypst = (text: string): string => text.replace(TYPST_SPECIAL, (char) => `\\${char}`);
const typstString = (text: string): string => `"${text.replace(/["\\]/g, (char) => `\\${char}`)}"`;

function writeTypstCite(prefix: string, parts: readonly CitePart[]): string {
  const lead = prefix === "" ? "" : `${escapeTypst(prefix)} `;
  return lead + parts.map((part) => `@${part.key}${part.locator === undefined ? "" : `[${escapeTypst(part.locator)}]`}`).join(" ");
}

function writeTypstInline(pieces: readonly Inline[]): string {
  return pieces.map((piece): string => {
    switch (piece.kind) {
      case "text": return escapeTypst(piece.text);
      case "code": return `\`${piece.text}\``;
      case "math": return piece.display ? `$ ${piece.tex.trim()} $` : `$${piece.tex}$`;
      case "cite": return writeTypstCite(piece.prefix, piece.parts);
      case "pageCite": return `@${piece.key}${piece.page === undefined ? "" : `[p. ${piece.page}]`}`;
      case "link": return `#link(${typstString(piece.url)})[${writeTypstInline(piece.children)}]`;
      case "ref": return `@${piece.prefix}-${piece.name}`;
      case "strong": return `*${writeTypstInline(piece.children)}*`;
      case "em": return `_${writeTypstInline(piece.children)}_`;
      case "image": return `#image(${typstString(piece.path)})`;
    }
  }).join("");
}

function writeTypstBlock(block: Block, inline: (text: string) => string): string {
  const label = (id: string | undefined): string => (id ? ` <${id}>` : "");
  switch (block.kind) {
    case "heading": return `${"=".repeat(block.level)} ${inline(block.text)}${label(block.id)}`;
    case "paragraph": return inline(block.text);
    case "math": return `$ ${block.tex} $${label(block.id)}`;
    case "list": return block.items.map((item) => `${"  ".repeat(item.depth)}${item.ordered ? "+" : "-"} ${inline(item.text)}`).join("\n");
    case "quote": return `#quote(block: true)[${inline(block.text)}]`;
    case "figure": return `#figure(image(${typstString(block.path)}), caption: [${inline(block.alt)}])${label(block.id)}`;
    case "table": {
      const cells = [...block.header, ...block.rows.flat()].map((cell) => `[${inline(cell)}]`).join(", ");
      const table = `table(columns: ${block.header.length}, ${cells})`;
      return block.caption === undefined ? `#${table}` : `#figure(${table}, caption: [${inline(block.caption)}])${label(block.id)}`;
    }
    case "code": return `\`\`\`\n${block.text}\n\`\`\``;
  }
}

/** A qmd note fragment as Typst: headings as `=`, `*bold*`, `_em_`, lists, math, `@key` citations, links, quotes, figures and tables, text escaped. */
export function markdownToTypst(markdown: string): string {
  const inline = (text: string): string => writeTypstInline(parseInline(text));
  return parseBlocks(markdown).map((block) => writeTypstBlock(block, inline)).join("\n\n");
}
