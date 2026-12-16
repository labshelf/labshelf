/** Converts the HTML of Zotero and Mendeley notes into Markdown with a small tolerant tokenizer, so it runs in Node, the terminal and the browser alike. */

import { htmlTextContent, parseHtmlTree, wrapCore, type HtmlElement, type HtmlNode } from "../../encoding/htmlTree.js";

type ElementNode = HtmlElement;
type Node = HtmlNode;
interface Block { text: string; list: boolean }

const BLOCK = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "pre", "blockquote", "table", "hr"]);
const FORMAT = new Set(["strong", "b", "em", "i", "code", "a", "br", "img"]);
const TREE = { blocks: BLOCK, skipped: new Set(["script", "style"]), entities: new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", "\""], ["apos", "'"], ["nbsp", " "]]) };

const parseHtml = (html: string): Node[] => parseHtmlTree(html, TREE);
const textContent = htmlTextContent;

function hasBlock(nodes: Node[]): boolean {
  return nodes.some((node) => node.type === "el" && (BLOCK.has(node.name) || hasBlock(node.children)));
}

const escapeText = (text: string): string => text.replace(/([\\`*_[\]])/g, "\\$1");

function renderCode(nodes: Node[]): string {
  return wrapCore(textContent(nodes).replace(/\s+/g, " "), (core) => {
    const fence = core.includes("`") ? "``" : "`";
    return fence === "`" ? `\`${core}\`` : `${fence} ${core} ${fence}`;
  });
}

function renderLink(element: ElementNode): string {
  const label = renderInline(element.children);
  const href = element.attrs.get("href")?.trim() ?? "";
  if (label.trim() === "" || href === "") { return label; }
  if (textContent(element.children).replace(/\s+/g, " ").trim() === href) { return wrapCore(label, () => `<${href}>`); }
  const target = href.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
  return wrapCore(label, (core) => `[${core}](${target})`);
}

function renderInlineElement(element: ElementNode): string {
  switch (element.name) {
    case "strong": case "b": return wrapCore(renderInline(element.children), (core) => `**${core}**`);
    case "em": case "i": return wrapCore(renderInline(element.children), (core) => `*${core}*`);
    case "code": return renderCode(element.children);
    case "a": return renderLink(element);
    case "br": return "\\\n";
    case "img": return escapeText(element.attrs.get("alt")?.trim() ?? "");
    default: return BLOCK.has(element.name) ? ` ${renderInline(element.children)} ` : renderInline(element.children);
  }
}

function renderInline(nodes: Node[]): string {
  return nodes.map((node) => node.type === "text" ? escapeText(node.text.replace(/\s+/g, " ")) : renderInlineElement(node)).join("");
}

// One line of text: hard breaks and runs of spaces collapse, the ends are trimmed.
function inlineLine(nodes: Node[]): string {
  return renderInline(nodes).replace(/\\\n/g, " ").replace(/\s+/g, " ").trim();
}

function paragraph(nodes: Node[]): string {
  return renderInline(nodes).replace(/ {2,}/g, " ").replace(/ *\\\n */g, "\\\n").replace(/^(?:\\\n| )+|(?:\\\n| )+$/g, "");
}

// Expands elements that are neither blocks nor inline formatting but hold blocks (body, section, a span around a paragraph).
function flatten(nodes: Node[]): Node[] {
  return nodes.flatMap((node) => node.type === "el" && !BLOCK.has(node.name) && !FORMAT.has(node.name) && hasBlock(node.children) ? flatten(node.children) : [node]);
}

function renderBlocks(nodes: Node[]): Block[] {
  const out: Block[] = [];
  let run: Node[] = [];
  const flush = (): void => {
    const text = paragraph(run);
    if (text !== "") { out.push({ text, list: false }); }
    run = [];
  };
  for (const node of flatten(nodes)) {
    if (node.type === "el" && BLOCK.has(node.name)) { flush(); out.push(...renderBlock(node)); } else { run.push(node); }
  }
  flush();
  return out;
}

// Blocks are one blank line apart; inside a list item a list sits directly under the text before it.
function joinBlocks(blocks: Block[], tight = false): string {
  return blocks.map((block, at) => `${at === 0 ? "" : tight && (block.list || blocks[at - 1]!.list) ? "\n" : "\n\n"}${block.text}`).join("");
}

function indent(text: string, by: number): string {
  return text.split("\n").map((line, at) => at === 0 || line === "" ? line : " ".repeat(by) + line).join("\n");
}

function renderList(element: ElementNode): Block[] {
  const ordered = element.name === "ol";
  let number = Number.parseInt(element.attrs.get("start") ?? "", 10);
  if (!Number.isFinite(number)) { number = 1; }
  const items: Node[][] = [];
  let loose: Node[] = [];
  const closeLoose = (): void => { if (loose.some((node) => node.type === "el" || node.text.trim() !== "")) { items.push(loose); } loose = []; };
  for (const child of element.children) {
    if (child.type === "el" && child.name === "li") { closeLoose(); items.push(child.children); } else { loose.push(child); }
  }
  closeLoose();
  const lines: string[] = [];
  for (const item of items) {
    const content = joinBlocks(renderBlocks(item), true);
    if (content === "") { continue; }
    const marker = ordered ? `${number++}. ` : "- ";
    lines.push(marker + indent(content, marker.length));
  }
  return lines.length === 0 ? [] : [{ text: lines.join("\n"), list: true }];
}

function renderPre(element: ElementNode): Block[] {
  const code = textContent(element.children).replace(/^\r?\n/, "").replace(/(?<!\s)\s+$/, "");
  if (code.trim() === "") { return []; }
  const fence = "`".repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((run) => run[0].length + 1)));
  return [{ text: `${fence}\n${code}\n${fence}`, list: false }];
}

function renderQuote(element: ElementNode): Block[] {
  const content = joinBlocks(renderBlocks(element.children));
  return content === "" ? [] : [{ text: content.split("\n").map((line) => line === "" ? ">" : `> ${line}`).join("\n"), list: false }];
}

function collectRows(nodes: Node[]): ElementNode[][] {
  const rows: ElementNode[][] = [];
  for (const node of nodes) {
    if (node.type !== "el") { continue; }
    if (node.name === "tr") { rows.push(node.children.filter((cell): cell is ElementNode => cell.type === "el" && (cell.name === "td" || cell.name === "th"))); }
    else if (node.name !== "table") { rows.push(...collectRows(node.children)); }
  }
  return rows.filter((row) => row.length > 0);
}

const cellText = (cell: ElementNode): string => inlineLine(cell.children);

function renderTable(element: ElementNode): Block[] {
  const rows = collectRows(element.children);
  if (rows.length === 0) { return []; }
  const spans = (cell: ElementNode): boolean => ["rowspan", "colspan"].some((name) => !["", "1"].includes(cell.attrs.get(name)?.trim() ?? ""));
  const simple = rows.every((row) => row.length === rows[0]!.length && !row.some((cell) => spans(cell) || hasBlock(cell.children)));
  if (!simple) {
    const lines = rows.map((row) => row.map(cellText).filter((text) => text !== "").join(" — ")).filter((line) => line !== "");
    return lines.length === 0 ? [] : [{ text: lines.join("\n"), list: false }];
  }
  const line = (row: ElementNode[]): string => `| ${row.map((cell) => cellText(cell).replace(/\|/g, "\\|")).join(" | ")} |`;
  const separator = `| ${rows[0]!.map(() => "---").join(" | ")} |`;
  return [{ text: [line(rows[0]!), separator, ...rows.slice(1).map(line)].join("\n"), list: false }];
}

function renderBlock(element: ElementNode): Block[] {
  const heading = /^h([1-6])$/.exec(element.name);
  if (heading !== null) {
    const text = inlineLine(element.children);
    return text === "" ? [] : [{ text: `${"#".repeat(Number(heading[1]))} ${text}`, list: false }];
  }
  switch (element.name) {
    case "ul": case "ol": return renderList(element);
    case "pre": return renderPre(element);
    case "blockquote": return renderQuote(element);
    case "table": return renderTable(element);
    case "hr": return [{ text: "---", list: false }];
    default: return renderBlocks(element.children);
  }
}

/** @returns the Markdown for `html`: blocks separated by one blank line, trimmed, no trailing spaces and no final newline. */
export function htmlToMarkdown(html: string): string {
  return htmlNodesToMarkdown(parseHtml(html));
}

/** Like htmlToMarkdown, for a tree the caller has parsed and filtered. */
export function htmlNodesToMarkdown(nodes: HtmlNode[]): string {
  return joinBlocks(renderBlocks(nodes)).replace(/(?<![ \t])[ \t]+$/gm, "").trim();
}
