/** A small tolerant HTML tokenizer shared by the note and clipboard converters: unclosed tags, unquoted attributes and namespaced names (m:, o:) never throw, and it runs without a DOM. */

interface HtmlText { type: "text"; text: string }
export interface HtmlElement { type: "el"; name: string; attrs: Map<string, string>; children: HtmlNode[] }
export type HtmlNode = HtmlText | HtmlElement;

/** How a caller's HTML reads: the elements that end an open `<p>`, the elements whose content is dropped, and the named entities it decodes. */
export interface HtmlTreeOptions { blocks: ReadonlySet<string>; skipped: ReadonlySet<string>; entities: ReadonlyMap<string, string> }

const VOID = new Set(["br", "hr", "img", "input", "meta", "link", "area", "base", "col", "embed", "source", "wbr"]);
// Where an opening tag implies closing an open element: the names it closes and the names that stop the search.
const IMPLIED: ReadonlyMap<string, { closes: string[]; stops: string[] }> = new Map([
  ["li", { closes: ["li"], stops: ["ul", "ol"] }],
  ["td", { closes: ["td", "th"], stops: ["tr", "table"] }],
  ["th", { closes: ["td", "th"], stops: ["tr", "table"] }],
  ["tr", { closes: ["tr"], stops: ["table", "thead", "tbody", "tfoot"] }],
]);
const TAG_NAME = /<(\/?)([A-Za-z][A-Za-z0-9:_.-]*)/y;
// Deeper elements become siblings, as in a browser, so no reader of the tree runs out of stack.
const MAX_DEPTH = 512;
const ATTRIBUTE = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

/** Decodes numeric character references and the named ones in `entities`; unknown references stay as written. */
export function decodeHtmlEntities(text: string, entities: ReadonlyMap<string, string>): string {
  return text.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z]+));/g, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) { return entities.get(name) ?? whole; }
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function parseAttributes(source: string, entities: ReadonlyMap<string, string>): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const match of source.matchAll(ATTRIBUTE)) {
    attrs.set(match[1]!.toLowerCase(), decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? "", entities));
  }
  return attrs;
}

// Pops the stack down to the open element an opening `name` tag implicitly ends (a new block ends an open `p`, a new `li` ends the open `li`).
function closeImplied(stack: HtmlElement[], name: string, blocks: ReadonlySet<string>): void {
  if (blocks.has(name) && name !== "li" && stack.at(-1)?.name === "p") { stack.pop(); }
  const rule = IMPLIED.get(name);
  if (rule === undefined) { return; }
  for (let at = stack.length - 1; at > 0; at--) {
    const open = stack[at]!.name;
    if (rule.stops.includes(open)) { return; }
    if (rule.closes.includes(open)) { stack.length = at; return; }
  }
}

/**
 * Finds the `>` that ends a tag, past quoted attribute values; -1 without one.
 * INVARIANT: a position an earlier failed search passed outside quotes fails again at once, so all searches together are linear.
 */
function createTagEndSearch(html: string): (from: number) => number {
  let passed: Uint8Array | undefined;
  return (from) => {
    passed ??= new Uint8Array(html.length);
    for (let at = from; at < html.length && passed[at] === 0; at++) {
      const char = html[at]!;
      if (char === ">") { return at; }
      passed[at] = 1;
      if (char === "\"" || char === "'") {
        at = html.indexOf(char, at + 1);
        if (at === -1) { return -1; }
      }
    }
    return -1;
  };
}

/** @returns the position after the comment, doctype or instruction at `at`, undefined when there is none */
function skipDeclaration(html: string, at: number): number | undefined {
  const isComment = html.startsWith("<!--", at);
  if (!isComment && html[at + 1] !== "!" && html[at + 1] !== "?") { return undefined; }
  const end = isComment ? html.indexOf("-->", at + 4) : html.indexOf(">", at);
  return end === -1 ? html.length : end + (isComment ? 3 : 1);
}

/** @returns the node tree of `html`; comments, declarations and the content of the `skipped` elements are dropped. */
export function parseHtmlTree(html: string, options: HtmlTreeOptions): HtmlNode[] {
  const root: HtmlElement = { type: "el", name: "#root", attrs: new Map(), children: [] };
  const stack: HtmlElement[] = [root];
  const add = (node: HtmlNode): void => { stack.at(-1)!.children.push(node); };
  const lower = html.toLowerCase();
  const findTagEnd = createTagEndSearch(html);
  let at = 0;
  let text = "";
  const flushText = (): void => { if (text !== "") { add({ type: "text", text: decodeHtmlEntities(text, options.entities) }); text = ""; } };
  while (at < html.length) {
    if (html[at] !== "<") {
      const next = html.indexOf("<", at);
      const end = next === -1 ? html.length : next;
      text += html.slice(at, end);
      at = end;
      continue;
    }
    const pastDeclaration = skipDeclaration(html, at);
    if (pastDeclaration !== undefined) { at = pastDeclaration; continue; }
    TAG_NAME.lastIndex = at;
    const match = TAG_NAME.exec(html);
    const tagEnd = match === null ? -1 : findTagEnd(at + match[0].length);
    if (match === null || tagEnd === -1) { text += "<"; at += 1; continue; }
    flushText();
    const inside = html.slice(at + match[0].length, tagEnd);
    at = tagEnd + 1;
    const name = match[2]!.toLowerCase();
    if (match[1] === "/") {
      for (let open = stack.length - 1; open > 0; open--) {
        if (stack[open]!.name === name) { stack.length = open; break; }
      }
      continue;
    }
    const selfClosing = inside.trimEnd().endsWith("/");
    if (options.skipped.has(name) && !selfClosing) {
      const close = lower.indexOf(`</${name}`, at);
      const end = close === -1 ? -1 : html.indexOf(">", close);
      at = end === -1 ? html.length : end + 1;
      continue;
    }
    closeImplied(stack, name, options.blocks);
    const element: HtmlElement = { type: "el", name, attrs: parseAttributes(inside, options.entities), children: [] };
    add(element);
    if (!VOID.has(name) && !selfClosing && stack.length < MAX_DEPTH) { stack.push(element); }
  }
  flushText();
  return root.children;
}

/** The text of `nodes`, with `<br>` as a line break. */
export function htmlTextContent(nodes: readonly HtmlNode[]): string {
  return nodes.map((node) => node.type === "text" ? node.text : node.name === "br" ? "\n" : htmlTextContent(node.children)).join("");
}

/** Wraps the trimmed core of `inner` with `wrap` and keeps one space outside for any white space at its edges (`** bold **` never forms); an all-space `inner` gives one space. */
export function wrapCore(inner: string, wrap: (core: string) => string): string {
  const core = inner.trim();
  if (core === "") { return inner === "" ? "" : " "; }
  return `${/^\s/.test(inner) ? " " : ""}${wrap(core)}${/\s$/.test(inner) ? " " : ""}`;
}
