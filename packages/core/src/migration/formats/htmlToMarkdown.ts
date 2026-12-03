/** Converts the HTML of Zotero and Mendeley notes into Markdown with a small tolerant tokenizer, so it runs in Node, the terminal and the browser alike. */

interface TextNode { type: "text"; text: string }
interface ElementNode { type: "el"; name: string; attrs: Map<string, string>; children: Node[] }
type Node = TextNode | ElementNode;
interface Block { text: string; list: boolean }

const VOID = new Set(["br", "hr", "img", "input", "meta", "link", "area", "base", "col", "embed", "source", "wbr"]);
const BLOCK = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "pre", "blockquote", "table", "hr"]);
const FORMAT = new Set(["strong", "b", "em", "i", "code", "a", "br", "img"]);
const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", "\""], ["apos", "'"], ["nbsp", " "]]);
// Where an opening tag implies closing an open element: the names it closes and the names that stop the search.
const IMPLIED: ReadonlyMap<string, { closes: string[]; stops: string[] }> = new Map([
  ["li", { closes: ["li"], stops: ["ul", "ol"] }],
  ["td", { closes: ["td", "th"], stops: ["tr", "table"] }],
  ["th", { closes: ["td", "th"], stops: ["tr", "table"] }],
  ["tr", { closes: ["tr"], stops: ["table", "thead", "tbody", "tfoot"] }],
]);
const TAG = /<(\/?)([A-Za-z][A-Za-z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/y;
const ATTRIBUTE = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z]+));/g, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) { return NAMED_ENTITIES.get(name) ?? whole; }
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function parseAttributes(source: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const match of source.matchAll(ATTRIBUTE)) {
    attrs.set(match[1]!.toLowerCase(), decodeEntities(match[2] ?? match[3] ?? match[4] ?? ""));
  }
  return attrs;
}

// Pops the stack down to the open element an opening `name` tag implicitly ends (a new `li` ends the open `li`, a new block ends an open `p`).
function closeImplied(stack: ElementNode[], name: string): void {
  if (BLOCK.has(name) && name !== "li" && stack.at(-1)?.name === "p") { stack.pop(); return; }
  const rule = IMPLIED.get(name);
  if (rule === undefined) { return; }
  for (let at = stack.length - 1; at > 0; at--) {
    const open = stack[at]!.name;
    if (rule.stops.includes(open)) { return; }
    if (rule.closes.includes(open)) { stack.length = at; return; }
  }
}

function parseHtml(html: string): Node[] {
  const root: ElementNode = { type: "el", name: "#root", attrs: new Map(), children: [] };
  const stack: ElementNode[] = [root];
  const add = (node: Node): void => { stack.at(-1)!.children.push(node); };
  const lower = html.toLowerCase();
  let at = 0;
  let text = "";
  const flushText = (): void => { if (text !== "") { add({ type: "text", text: decodeEntities(text) }); text = ""; } };
  while (at < html.length) {
    if (html[at] !== "<") {
      const next = html.indexOf("<", at);
      const end = next === -1 ? html.length : next;
      text += html.slice(at, end);
      at = end;
      continue;
    }
    if (html.startsWith("<!--", at)) {
      const end = html.indexOf("-->", at + 4);
      at = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html[at + 1] === "!" || html[at + 1] === "?") {
      const end = html.indexOf(">", at);
      at = end === -1 ? html.length : end + 1;
      continue;
    }
    TAG.lastIndex = at;
    const match = TAG.exec(html);
    if (match === null) { text += "<"; at += 1; continue; }
    flushText();
    at += match[0].length;
    const name = match[2]!.toLowerCase();
    if (match[1] === "/") {
      for (let open = stack.length - 1; open > 0; open--) {
        if (stack[open]!.name === name) { stack.length = open; break; }
      }
      continue;
    }
    if (name === "script" || name === "style") {
      const close = lower.indexOf(`</${name}`, at);
      const end = close === -1 ? -1 : html.indexOf(">", close);
      at = end === -1 ? html.length : end + 1;
      continue;
    }
    closeImplied(stack, name);
    const element: ElementNode = { type: "el", name, attrs: parseAttributes(match[3]!), children: [] };
    add(element);
    if (!VOID.has(name) && !match[3]!.trimEnd().endsWith("/")) { stack.push(element); }
  }
  flushText();
  return root.children;
}

function textContent(nodes: Node[]): string {
  return nodes.map((node) => node.type === "text" ? node.text : node.name === "br" ? "\n" : textContent(node.children)).join("");
}

function hasBlock(nodes: Node[]): boolean {
  return nodes.some((node) => node.type === "el" && (BLOCK.has(node.name) || hasBlock(node.children)));
}

const escapeText = (text: string): string => text.replace(/([\\`*_[\]])/g, "\\$1");

// Moves the whitespace around `inner` outside of `wrap`, which only sees the trimmed core; an empty core gives back the whitespace alone.
function wrapCore(inner: string, wrap: (core: string) => string): string {
  const core = inner.trim();
  if (core === "") { return inner === "" ? "" : " "; }
  return `${/^\s/.test(inner) ? " " : ""}${wrap(core)}${/\s$/.test(inner) ? " " : ""}`;
}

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
  const code = textContent(element.children).replace(/^\r?\n/, "").replace(/\s+$/, "");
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
  return joinBlocks(renderBlocks(parseHtml(html))).replace(/[ \t]+$/gm, "").trim();
}
