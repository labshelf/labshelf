/** Reads pasted office markup (Word HTML, Google Docs HTML, OMML) into a node tree with the shared tolerant tokenizer, plus the style and class lookups the converters use. */

import { decodeHtmlEntities, htmlTextContent, parseHtmlTree, type HtmlElement, type HtmlNode } from "../../encoding/htmlTree.js";

export type MarkupElement = HtmlElement;
export type MarkupNode = HtmlNode;

/** Elements that are blocks of the pasted document; each ends an open `<p>`. */
export const BLOCK: ReadonlySet<string> = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "pre", "blockquote", "table", "hr", "dl", "dt", "dd", "section", "article", "header", "footer", "body", "html", "tr", "td", "th", "tbody", "thead", "tfoot"]);
const SKIPPED: ReadonlySet<string> = new Set(["script", "style", "title", "xml"]);
const ENTITIES: ReadonlyMap<string, string> = new Map([
  ["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", "\""], ["apos", "'"], ["nbsp", " "], ["shy", "­"], ["hellip", "…"],
  ["mdash", "—"], ["ndash", "–"], ["lsquo", "‘"], ["rsquo", "’"], ["ldquo", "“"], ["rdquo", "”"], ["laquo", "«"], ["raquo", "»"],
  ["bull", "•"], ["middot", "·"], ["times", "×"], ["divide", "÷"], ["deg", "°"], ["plusmn", "±"], ["copy", "©"], ["reg", "®"],
  ["trade", "™"], ["euro", "€"], ["para", "¶"], ["sect", "§"], ["minus", "−"], ["ensp", " "], ["emsp", " "], ["thinsp", " "],
]);

/** Decodes the character references of office markup (`&nbsp;` stays a no-break space). */
export const decodeEntities = (text: string): string => decodeHtmlEntities(text, ENTITIES);

/** @returns the node tree of office markup; the head, styles and XML data islands are dropped. */
export const parseMarkup = (source: string): MarkupNode[] => parseHtmlTree(source, { blocks: BLOCK, skipped: SKIPPED, entities: ENTITIES });

export const textContent = htmlTextContent;

/** The inline style of `element` as lower-case property names to trimmed values. */
export function styleOf(element: MarkupElement): Map<string, string> {
  const style = new Map<string, string>();
  for (const part of (element.attrs.get("style") ?? "").split(";")) {
    const colon = part.indexOf(":");
    if (colon > 0) { style.set(part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim()); }
  }
  return style;
}

/** The class names of `element`. */
export function classesOf(element: MarkupElement): string[] {
  return (element.attrs.get("class") ?? "").split(/\s+/).filter((name) => name !== "");
}

/** The element children of `element`, text dropped. */
export function elementChildren(element: MarkupElement): MarkupElement[] {
  return element.children.filter((child): child is MarkupElement => child.type === "el");
}
