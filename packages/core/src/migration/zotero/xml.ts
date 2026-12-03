/** A small tolerant XML parser for the Zotero RDF reader; runtime-neutral because core also runs where there is no DOMParser. */

export interface XmlElement { name: string; attributes: Record<string, string>; children: Array<XmlElement | string> }

const NOT_RDF = "Not an RDF file";
const NAMED_ENTITIES: Readonly<Record<string, string>> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const ENTITY = /&(#x[0-9a-fA-F]+|#\d+|[A-Za-z]+);/g;
const NAME_END = /[\s/>]/;
const ATTRIBUTE = /\s*([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

function decodeEntity(whole: string, body: string): string {
  if (body.startsWith("#")) {
    const code = body[1] === "x" ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  }
  return NAMED_ENTITIES[body] ?? whole;
}

const decodeText = (text: string): string => text.replace(ENTITY, decodeEntity);

/** @returns the index just past `terminator`, searching from `from`; throws when the text ends first. */
function skipPast(text: string, terminator: string, from: number): number {
  const at = text.indexOf(terminator, from);
  if (at < 0) { throw new Error(NOT_RDF); }
  return at + terminator.length;
}

/** @returns the index just past a `<!DOCTYPE …>` declaration that starts at `from`, internal subset included. */
function skipDoctype(text: string, from: number): number {
  const open = text.indexOf("[", from);
  const close = text.indexOf(">", from);
  if (close < 0) { throw new Error(NOT_RDF); }
  return open >= 0 && open < close ? skipPast(text, ">", skipPast(text, "]", open)) : close + 1;
}

function parseAttributes(text: string, from: number): { attributes: Record<string, string>; end: number } {
  const attributes: Record<string, string> = {};
  let at = from;
  for (;;) {
    ATTRIBUTE.lastIndex = at;
    const match = ATTRIBUTE.exec(text);
    if (match === null) { break; }
    attributes[match[1] as string] = decodeText((match[2] ?? match[3]) as string);
    at = ATTRIBUTE.lastIndex;
  }
  while (/\s/.test(text[at] ?? "")) { at++; }
  return { attributes, end: at };
}

/** Drops text that is only whitespace between the element children of `element`; text of an element with no element child is kept as written. */
function tidy(element: XmlElement): void {
  if (element.children.some((child) => typeof child !== "string")) {
    element.children = element.children.filter((child) => typeof child !== "string" || child.trim() !== "");
  }
}

function appendText(element: XmlElement, text: string): void {
  if (text === "") { return; }
  const last = element.children[element.children.length - 1];
  if (typeof last === "string") { element.children[element.children.length - 1] = last + text; } else { element.children.push(text); }
}

/** @returns the root element of `text`; throws Error("Not an RDF file") when it is not well-formed enough to read. */
export function parseXml(text: string): XmlElement {
  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  let at = text.startsWith("﻿") ? 1 : 0;
  while (at < text.length) {
    const open = text.indexOf("<", at);
    const current = stack[stack.length - 1];
    const chunk = text.slice(at, open < 0 ? text.length : open);
    if (current !== undefined) { appendText(current, decodeText(chunk)); } else if (chunk.trim() !== "") { throw new Error(NOT_RDF); }
    if (open < 0) { break; }
    if (text.startsWith("<!--", open)) { at = skipPast(text, "-->", open + 4); continue; }
    if (text.startsWith("<![CDATA[", open)) {
      const end = skipPast(text, "]]>", open + 9);
      if (current === undefined) { throw new Error(NOT_RDF); }
      appendText(current, text.slice(open + 9, end - 3));
      at = end;
      continue;
    }
    if (text.startsWith("<?", open)) { at = skipPast(text, "?>", open + 2); continue; }
    if (text.startsWith("<!", open)) { at = skipDoctype(text, open + 2); continue; }
    if (text[open + 1] === "/") {
      const end = skipPast(text, ">", open + 2);
      const closed = stack.pop();
      if (closed === undefined || text.slice(open + 2, end - 1).trim() !== closed.name) { throw new Error(NOT_RDF); }
      tidy(closed);
      at = end;
      continue;
    }
    let nameEnd = open + 1;
    while (nameEnd < text.length && !NAME_END.test(text[nameEnd] as string)) { nameEnd++; }
    const name = text.slice(open + 1, nameEnd);
    if (name === "" || (current === undefined && root !== undefined)) { throw new Error(NOT_RDF); }
    const { attributes, end } = parseAttributes(text, nameEnd);
    const element: XmlElement = { name, attributes, children: [] };
    if (current === undefined) { root = element; } else { current.children.push(element); }
    if (text.startsWith("/>", end)) { at = end + 2; } else if (text[end] === ">") { stack.push(element); at = end + 1; } else { throw new Error(NOT_RDF); }
  }
  if (root === undefined || stack.length > 0) { throw new Error(NOT_RDF); }
  return root;
}
