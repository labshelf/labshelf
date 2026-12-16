/** Turns a fetched page into what the library keeps: its decoded HTML made inert, its readable text as Markdown, and the facts it states. */
import { htmlTextContent, parseHtmlTree, type HtmlElement, type HtmlNode } from "../../encoding/htmlTree.js";
import { derivePageFacts, extractYear, parseHtmlPage } from "../../import/index.js";
import { htmlNodesToMarkdown } from "../../migration/index.js";

// ---- decoding ----

function decodeAs(label: string | undefined, bytes: Uint8Array): string | undefined {
  if (!label) { return undefined; }
  try { return new TextDecoder(label).decode(bytes); } catch { return undefined; }
}

/** Decodes the bytes by their byte order mark, the Content-Type, the page's own `<meta charset>`, else as UTF-8. */
export function decodePage(bytes: Uint8Array, contentType: string): string {
  const mark = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : bytes[0] === 0xef && bytes[1] === 0xbb ? "utf-8" : undefined;
  const sent = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1];
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
  const declared = /<meta\b[^>]*charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1];
  return decodeAs(mark, bytes) ?? decodeAs(sent, bytes) ?? decodeAs(declared, bytes) ?? new TextDecoder().decode(bytes);
}

// ---- the stored HTML ----

// SECURITY: page.html is data. Opened by accident in a browser, this policy, which comes before anything the page holds, keeps
// its scripts, frames, forms and remote files from loading.
const INERT_HEAD = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'">';

/** @returns the page with a policy in front that keeps a browser from running it */
export function createInertHtml(html: string): string {
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? "";
  return `${doctype}${INERT_HEAD}\n${html.slice(doctype.length)}`;
}

// ---- readable text ----

const BLOCKS = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "pre", "blockquote", "table", "hr", "section", "article", "main", "figure"]);
const SKIPPED = new Set([
  "script", "style", "noscript", "template", "svg", "iframe", "object", "nav", "footer", "aside", "form", "button", "select", "textarea", "dialog", "head", "title",
]);
const ENTITIES = new Map([
  ["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", "\""], ["apos", "'"], ["nbsp", " "], ["mdash", "—"], ["ndash", "–"], ["hellip", "…"],
  ["lsquo", "‘"], ["rsquo", "’"], ["ldquo", "“"], ["rdquo", "”"], ["copy", "©"], ["times", "×"], ["middot", "·"],
]);

const MIN_REGION_CHARS = 200;

function findElements(nodes: readonly HtmlNode[], name: string, found: HtmlElement[] = []): HtmlElement[] {
  for (const node of nodes) {
    if (node.type !== "el") { continue; }
    if (node.name === name) { found.push(node); } else { findElements(node.children, name, found); }
  }
  return found;
}

const textLength = (nodes: readonly HtmlNode[]): number => htmlTextContent(nodes).replace(/\s+/g, " ").trim().length;

/** The page's one `<main>` or only `<article>`, when it holds a real text; else the whole page. */
function pickRegion(nodes: HtmlNode[]): HtmlNode[] {
  for (const name of ["main", "article"]) {
    const regions = findElements(nodes, name);
    if (regions.length === 1 && textLength(regions[0]!.children) >= MIN_REGION_CHARS) { return regions[0]!.children; }
  }
  return nodes;
}

/** Makes links absolute and drops those that are not http(s) or mailto, and keeps text that looks like a tag from becoming one. */
function cleanNodes(nodes: readonly HtmlNode[], pageUrl: string, literal = false): HtmlNode[] {
  return nodes.map((node) => {
    if (node.type === "text") { return literal ? node : { ...node, text: node.text.replace(/<(?=[A-Za-z/!?])/g, "&lt;") }; }
    const attrs = new Map(node.attrs);
    for (const key of ["href", "src"]) {
      const value = attrs.get(key)?.trim();
      const target = value && URL.canParse(value, pageUrl) ? new URL(value, pageUrl) : undefined;
      if (target && /^(?:https?|mailto):$/.test(target.protocol)) { attrs.set(key, target.href); } else { attrs.delete(key); }
    }
    return { ...node, attrs, children: cleanNodes(node.children, pageUrl, literal || node.name === "pre" || node.name === "code") };
  });
}

/** @returns the readable text as Markdown, "" for a page that has none without its scripts */
export function derivePageMarkdown(html: string, pageUrl: string): string {
  const tree = parseHtmlTree(html, { blocks: BLOCKS, skipped: SKIPPED, entities: ENTITIES });
  return htmlNodesToMarkdown(cleanNodes(pickRegion(tree), pageUrl));
}

// ---- facts ----

export interface WebPageFacts { title?: string; authors?: string[]; year?: number; description?: string }

const AUTHOR_KEYS = ["author", "article:author", "parsely-author", "twitter:creator"];
const DATE_KEYS = ["article:published_time", "og:published_time", "datepublished", "date", "pubdate", "parsely-pub-date", "article:modified_time"];

/** Reads the title, authors, year and description from the page's meta tags, then its `<title>`. */
export function deriveWebPageFacts(html: string, pageUrl: string): WebPageFacts {
  const raw = parseHtmlPage(html, pageUrl);
  const { metadata, structured } = derivePageFacts(raw);
  const first = (keys: string[], accept: (value: string) => boolean = () => true): string | undefined => keys.flatMap((key) => raw.meta[key] ?? []).find(accept);
  const title = (structured ? metadata.title : first(["og:title", "twitter:title"])) ?? raw.documentTitle;
  // article:author is often the address of a profile, and twitter:creator a handle.
  const author = first(AUTHOR_KEYS, (value) => !/^(?:https?:|@)/i.test(value));
  const authors = metadata.authors ?? author?.replace(/\s+/g, " ").split(/\s*[;,]\s*|\s+and\s+/).filter(Boolean);
  const year = metadata.year ?? extractYear(first(DATE_KEYS));
  const description = first(["og:description", "description", "twitter:description"]);
  return {
    ...(title ? { title: title.replace(/\s+/g, " ").trim() } : {}), ...(authors?.length ? { authors } : {}), ...(year ? { year } : {}), ...(description ? { description } : {}),
  };
}
