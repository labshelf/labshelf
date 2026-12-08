/** Reads HTML pasted from Word (Windows and Mac) or Google Docs into the office document tree: headings, paragraphs, nested lists, tables, equations, footnotes and citation fields. */

import { prepareOfficeHtml } from "./conditionals.js";
import { BLOCK, classesOf, parseMarkup, styleOf, textContent, type MarkupElement, type MarkupNode } from "./markup.js";
import { ommlToLatexList } from "./omml.js";
import type { OfficeBlock, OfficeCitationItem, OfficeInline, OfficeSource } from "./types.js";

type Segment = OfficeInline | { type: "block"; block: OfficeBlock };
interface Citation { items: OfficeCitationItem[]; text: string; fallback: string }
interface Build { equations: string[]; fields: string[]; citations: Citation[]; footnotes: Map<string, OfficeBlock[]> }
interface ListEntry { level: number; ordered: boolean; blocks: OfficeBlock[]; margin?: number; group?: string }

const ORDERED_MARKER = /^\(?(?:\d+(?:\.\d+)*|[A-Za-z]|[ivxlcdm]+|[IVXLCDM]+)[.)]?$/;
const ORDERED_STYLE = /^(?:decimal|lower-|upper-|decimal-leading-zero)/;
const FOOTNOTE_REF = /^#_(ftn|edn)(\d+)$/i;
const FOOTNOTE_BACKREF = /^#_(?:ftn|edn)ref\d+$/i;
const FOOTNOTE_DEFINITION = /^(ftn|edn)(\d+)$/i;
const CODE_FONT = /^['"]?(?:courier|consolas|monaco|menlo|source code|roboto mono|monospace)/i;

/** @returns where pasted HTML comes from: Word, Google Docs or anything else. */
export function detectOfficeSource(html: string): OfficeSource {
  if (/id=["']?docs-internal-guid-/i.test(html)) { return "google-docs"; }
  if (/urn:schemas-microsoft-com:office:word/i.test(html) || /mso-[a-z-]+\s*:/i.test(html) || /class=["']?Mso[A-Z]/.test(html)) { return "word"; }
  return "other";
}

const isBold = (weight: string | undefined): boolean => weight !== undefined && (/^bold/i.test(weight) || Number(weight) >= 600);

function unwrapGoogleUrl(href: string): string {
  if (!/^https?:\/\/(?:www\.)?google\.[a-z.]+\/url\?/i.test(href)) { return href; }
  try { return new URL(href).searchParams.get("q") ?? href; } catch { return href; }
}

// Wraps every run of inline segments in `make`, leaving block segments (display equations, images) between them.
function wrapRuns(segments: Segment[], make: (children: OfficeInline[]) => OfficeInline): Segment[] {
  const out: Segment[] = [];
  let run: OfficeInline[] = [];
  const flush = (): void => { if (run.length > 0) { out.push(make(run)); run = []; } };
  for (const segment of segments) {
    if (segment.type === "block") { flush(); out.push(segment); } else { run.push(segment); }
  }
  flush();
  return out;
}

function parseCslJson(instruction: string): Citation | undefined {
  if (!/\bCSL_CITATION\b/.test(instruction)) { return undefined; }
  const citation: Citation = { items: [], text: "", fallback: "" };
  const start = instruction.indexOf("{");
  if (start < 0) { return citation; }
  let data: unknown;
  try { data = JSON.parse(instruction.slice(start, instruction.lastIndexOf("}") + 1)); } catch { return citation; }
  const record = (value: unknown): Record<string, unknown> => typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const root = record(data);
  const shown = record(root.properties).plainCitation ?? record(root.properties).formattedCitation ?? record(root.mendeley).formattedCitation;
  if (typeof shown === "string") { citation.fallback = shown.replace(/<[^>]*>/g, ""); }
  for (const entry of Array.isArray(root.citationItems) ? root.citationItems : []) {
    const itemData = record(record(entry).itemData);
    const item: OfficeCitationItem = {};
    const id = itemData.id ?? record(entry).id;
    if (typeof id === "string" || typeof id === "number") { item.id = String(id); }
    if (typeof itemData.DOI === "string") { item.doi = itemData.DOI; }
    if (typeof itemData.title === "string") { item.title = itemData.title; }
    citation.items.push(item);
  }
  return citation;
}

// Replaces each citation field (begin marker, visible result, end marker) by one `x-cite` element; the result text is kept on the citation.
function resolveFields(nodes: MarkupNode[], build: Build): MarkupNode[] {
  const open: Array<Citation | undefined> = [];
  let capturing: Citation | undefined;
  const walk = (children: MarkupNode[]): MarkupNode[] => {
    const out: MarkupNode[] = [];
    for (const node of children) {
      if (node.type === "text") {
        if (capturing !== undefined) { capturing.text += node.text; } else { out.push(node); }
        continue;
      }
      if (node.name === "x-field-begin") {
        const citation = parseCslJson(build.fields[Number(node.attrs.get("data-i"))] ?? "");
        open.push(citation);
        if (citation !== undefined && capturing === undefined) {
          build.citations.push(citation);
          capturing = citation;
          out.push({ type: "el", name: "x-cite", attrs: new Map([["data-i", String(build.citations.length - 1)]]), children: [] });
        }
        continue;
      }
      if (node.name === "x-field-end") {
        if (open.pop() === capturing && capturing !== undefined && !open.includes(capturing)) { capturing = undefined; }
        continue;
      }
      if (capturing !== undefined && node.name === "img") { continue; }
      out.push({ ...node, children: walk(node.children) });
    }
    return out;
  };
  return walk(nodes);
}

function linkSegments(element: MarkupElement, build: Build): Segment[] {
  const href = element.attrs.get("href")?.trim() ?? "";
  const footnote = FOOTNOTE_REF.exec(href);
  if (footnote !== null) { return [{ type: "footnoteRef", id: `${footnote[1]!.toLowerCase()}${footnote[2]}` }]; }
  if (FOOTNOTE_BACKREF.test(href)) { return []; }
  const children = inlineSegments(element.children, build, true);
  if (href === "" || href.startsWith("#")) { return children; }
  const target = unwrapGoogleUrl(href);
  return wrapRuns(children, (inner) => ({ type: "link", href: target, children: inner }));
}

function equationSegments(element: MarkupElement, build: Build): Segment[] {
  const omml = build.equations[Number(element.attrs.get("data-i"))] ?? "";
  const equations = ommlToLatexList(omml);
  if (/<m:oMathPara/i.test(omml)) { return equations.map((tex) => ({ type: "block", block: { type: "math", tex, display: true } })); }
  return equations.map((tex) => ({ type: "math", tex }));
}

// The formatting an element's tag and inline style give, innermost first.
function formats(element: MarkupElement, inLink: boolean): Array<"bold" | "italic" | "underline" | "code"> {
  const style = styleOf(element);
  const out: Array<"bold" | "italic" | "underline" | "code"> = [];
  const name = element.name;
  const weight = style.get("font-weight");
  if (["code", "tt", "kbd", "samp"].includes(name) || (name === "span" && CODE_FONT.test(style.get("font-family") ?? ""))) { out.push("code"); }
  const decoration = `${style.get("text-decoration") ?? ""} ${style.get("text-decoration-line") ?? ""}`;
  if (!inLink && (name === "u" || name === "ins" || decoration.includes("underline"))) { out.push("underline"); }
  if (((name === "i" || name === "em") && style.get("font-style") !== "normal") || /^(?:italic|oblique)/.test(style.get("font-style") ?? "")) { out.push("italic"); }
  const boldTag = (name === "b" || name === "strong") && !(weight !== undefined && !isBold(weight)) && !(element.attrs.get("id") ?? "").startsWith("docs-internal-guid");
  if (boldTag || isBold(weight)) { out.push("bold"); }
  return out;
}

function elementSegments(element: MarkupElement, build: Build, inLink: boolean): Segment[] {
  const name = element.name;
  if (name === "x-listmarker" || name.startsWith("o:") || name.startsWith("v:") || name.startsWith("w:")) { return []; }
  if (name === "span" && /ignore/i.test(styleOf(element).get("mso-list") ?? "")) { return []; }
  switch (name) {
    case "x-omml": return equationSegments(element, build);
    case "x-cite": {
      const citation = build.citations[Number(element.attrs.get("data-i"))];
      if (citation === undefined) { return []; }
      const text = citation.text.replace(/\s+/g, " ").trim() || citation.fallback;
      return [{ type: "citation", items: citation.items, text }];
    }
    case "br": return [{ type: "break" }];
    case "img": {
      const src = element.attrs.get("src")?.trim() ?? "";
      return src === "" ? [] : [{ type: "block", block: { type: "image", src, alt: element.attrs.get("alt")?.trim() ?? "" } }];
    }
    case "a": return linkSegments(element, build);
    default: break;
  }
  const applied = formats(element, inLink);
  if (applied.includes("code")) { return [{ type: "code", text: textContent(element.children).replace(/\s+/g, " ") }]; }
  let segments = inlineSegments(element.children, build, inLink);
  for (const format of applied) { segments = wrapRuns(segments, (children) => ({ type: format as "bold", children })); }
  return BLOCK.has(name) ? [...segments, { type: "text", text: " " }] : segments;
}

function inlineSegments(nodes: readonly MarkupNode[], build: Build, inLink = false): Segment[] {
  return nodes.flatMap((node): Segment[] => node.type === "text"
    ? [{ type: "text", text: node.text.replace(/­/g, "") }]
    : elementSegments(node, build, inLink));
}

// Collapses runs of white space across formatting boundaries, trims the ends and spaces around line breaks.
function collapseSpaces(inlines: OfficeInline[]): void {
  let previousSpace = true;
  let lastText: { type: "text"; text: string } | undefined;
  const visit = (nodes: OfficeInline[]): void => {
    for (const node of nodes) {
      if (node.type === "text") {
        node.text = node.text.replace(/\s+/g, " ");
        if (previousSpace) { node.text = node.text.replace(/^ /, ""); }
        if (node.text !== "") { previousSpace = node.text.endsWith(" "); lastText = node; }
      } else if (node.type === "break") {
        if (lastText !== undefined) { lastText.text = lastText.text.replace(/ $/, ""); }
        previousSpace = true;
      } else if ("children" in node) {
        visit(node.children);
      } else {
        previousSpace = false;
        lastText = undefined;
      }
    }
  };
  visit(inlines);
  if (lastText !== undefined && previousSpace) { lastText.text = lastText.text.replace(/ $/, ""); }
}

// Drops empty text and formatting, and merges neighbours of the same kind (`<b>a</b><b>b</b>`).
function tidy(inlines: OfficeInline[]): OfficeInline[] {
  const out: OfficeInline[] = [];
  for (const node of inlines) {
    if (node.type === "text" && node.text === "") { continue; }
    const current = "children" in node ? { ...node, children: tidy(node.children) } : node;
    if ("children" in current && current.children.length === 0) { continue; }
    const previous = out.at(-1);
    if (previous?.type === "text" && current.type === "text") { out[out.length - 1] = { type: "text", text: previous.text + current.text }; continue; }
    if (previous !== undefined && "children" in previous && "children" in current && previous.type === current.type
      && (previous.type !== "link" || (current.type === "link" && previous.href === current.href))) {
      out[out.length - 1] = { ...previous, children: tidy([...previous.children, ...current.children]) };
      continue;
    }
    out.push(current);
  }
  return out;
}

function normalizeInlines(inlines: OfficeInline[]): OfficeInline[] {
  const copy = structuredClone(inlines);
  collapseSpaces(copy);
  const out = tidy(copy);
  while (out[0]?.type === "break") { out.shift(); }
  while (out.at(-1)?.type === "break") { out.pop(); }
  return out;
}

/** Splits segments into paragraphs around their block segments; empty paragraphs are dropped. */
function paragraphs(segments: Segment[]): OfficeBlock[] {
  const out: OfficeBlock[] = [];
  let run: OfficeInline[] = [];
  const flush = (): void => {
    const inlines = normalizeInlines(run);
    if (inlines.length > 0) { out.push({ type: "paragraph", inlines }); }
    run = [];
  };
  for (const segment of segments) {
    if (segment.type === "block") { flush(); out.push(segment.block); } else { run.push(segment); }
  }
  flush();
  return out;
}

const inlineOnly = (segments: Segment[]): OfficeInline[] => segments.flatMap((segment): OfficeInline[] =>
  segment.type !== "block" ? [segment] : segment.block.type === "math" ? [{ type: "math", tex: segment.block.tex }] : []);

function stripBold(inlines: OfficeInline[]): OfficeInline[] {
  return inlines.flatMap((node): OfficeInline[] => node.type === "bold" ? stripBold(node.children) : "children" in node ? [{ ...node, children: stripBold(node.children) }] : [node]);
}

function heading(level: number, element: MarkupElement, build: Build): OfficeBlock[] {
  const segments = inlineSegments(element.children, build);
  const inlines = normalizeInlines(stripBold(inlineOnly(segments.filter((segment) => segment.type !== "block" || segment.block.type !== "image"))));
  return inlines.length === 0 ? [] : [{ type: "heading", level: Math.min(Math.max(level, 1), 6), inlines }];
}

function hasBlock(nodes: readonly MarkupNode[]): boolean {
  return nodes.some((node) => node.type === "el" && (BLOCK.has(node.name) || hasBlock(node.children)));
}

// Expands wrappers that hold blocks (body, the Google Docs `<b id=docs-internal-guid…>`, a span around paragraphs).
function flatten(nodes: readonly MarkupNode[]): MarkupNode[] {
  return nodes.flatMap((node) => node.type === "el" && !BLOCK.has(node.name) && hasBlock(node.children) ? flatten(node.children) : [node]);
}

function findMarker(nodes: readonly MarkupNode[]): MarkupElement | undefined {
  for (const node of nodes) {
    if (node.type !== "el") { continue; }
    if (node.name === "x-listmarker" || (node.name === "span" && /ignore/i.test(styleOf(node).get("mso-list") ?? ""))) { return node; }
    const inner = findMarker(node.children);
    if (inner !== undefined) { return inner; }
  }
  return undefined;
}

// A Word list paragraph (class MsoListParagraph…, style `mso-list:l0 level2 lfo1`) as a list entry; undefined for any other block.
function wordListEntry(element: MarkupElement, build: Build): ListEntry | undefined {
  if (element.name !== "p") { return undefined; }
  const list = styleOf(element).get("mso-list") ?? "";
  const listClass = classesOf(element).some((name) => /^MsoListParagraph/i.test(name));
  const level = /level(\d+)/i.exec(list);
  if (level === null && !listClass) { return undefined; }
  if (/^(?:none|ignore)/i.test(list) && !listClass) { return undefined; }
  const marker = findMarker(element.children);
  const markerText = marker === undefined ? "" : textContent(marker.children).replace(/[\s ]+/g, " ").trim().split(" ")[0] ?? "";
  const entry: ListEntry = { level: level === null ? 1 : Number(level[1]), ordered: markerText !== "" && ORDERED_MARKER.test(markerText) && /[.)\d]/.test(markerText), blocks: paragraphs(inlineSegments(element.children, build)) };
  const group = /\b(l\d+)\b/i.exec(list)?.[1];
  if (group !== undefined) { entry.group = group; }
  return entry;
}

/** Builds nested lists from flat entries: a deeper entry opens a list inside the previous item. */
function buildList(entries: ListEntry[]): OfficeBlock {
  const root: OfficeBlock & { type: "list" } = { type: "list", ordered: entries[0]!.ordered, items: [] };
  const stack: Array<{ level: number; list: OfficeBlock & { type: "list" } }> = [{ level: entries[0]!.level, list: root }];
  for (const entry of entries) {
    while (stack.length > 1 && entry.level < stack.at(-1)!.level) { stack.pop(); }
    const top = stack.at(-1)!;
    if (entry.level > top.level) {
      if (top.list.items.length === 0) { top.list.items.push({ blocks: [] }); }
      const nested: OfficeBlock & { type: "list" } = { type: "list", ordered: entry.ordered, items: [] };
      top.list.items.at(-1)!.blocks.push(nested);
      stack.push({ level: entry.level, list: nested });
    }
    stack.at(-1)!.list.items.push({ blocks: entry.blocks });
  }
  return root;
}

function collectHtmlList(element: MarkupElement, depth: number, build: Build, out: ListEntry[]): void {
  const ordered = element.name === "ol";
  for (const node of element.children) {
    if (node.type !== "el") { continue; }
    if (node.name === "ul" || node.name === "ol") { collectHtmlList(node, depth + 1, build, out); continue; }
    const style = styleOf(node);
    const type = style.get("list-style-type") ?? "";
    const aria = Number(node.attrs.get("aria-level"));
    const margin = Number.parseFloat(style.get("margin-left") ?? "");
    const entry: ListEntry = {
      level: Number.isInteger(aria) && aria > 0 ? aria : depth,
      ordered: type === "" || type === "none" ? ordered : ORDERED_STYLE.test(type),
      blocks: buildBlocks(node.children.filter((child) => child.type === "text" || (child.name !== "ul" && child.name !== "ol")), build),
    };
    if (Number.isFinite(margin)) { entry.margin = margin; }
    out.push(entry);
    for (const child of node.children) {
      if (child.type === "el" && (child.name === "ul" || child.name === "ol")) { collectHtmlList(child, entry.level + 1, build, out); }
    }
  }
}

function htmlList(element: MarkupElement, build: Build): OfficeBlock[] {
  const entries: ListEntry[] = [];
  collectHtmlList(element, 1, build, entries);
  if (entries.length === 0) { return []; }
  const margins = [...new Set(entries.map((entry) => entry.margin ?? 0))].sort((a, b) => a - b);
  if (margins.length > 1 && entries.every((entry) => entry.level === 1) && !element.children.some((node) => node.type === "el" && node.attrs.has("aria-level"))) {
    for (const entry of entries) { entry.level = margins.indexOf(entry.margin ?? 0) + 1; }
  }
  return [buildList(entries)];
}

function collectRows(nodes: readonly MarkupNode[]): MarkupElement[][] {
  const rows: MarkupElement[][] = [];
  for (const node of nodes) {
    if (node.type !== "el" || node.name === "table") { continue; }
    if (node.name === "tr") { rows.push(node.children.filter((cell): cell is MarkupElement => cell.type === "el" && (cell.name === "td" || cell.name === "th"))); }
    else { rows.push(...collectRows(node.children)); }
  }
  return rows.filter((row) => row.length > 0);
}

function table(element: MarkupElement, build: Build): OfficeBlock[] {
  const rows = collectRows(element.children).map((row) => row.map((cell) => normalizeInlines(inlineOnly(inlineSegments(cell.children, build)))));
  return rows.length === 0 ? [] : [{ type: "table", rows }];
}

function paragraphBlock(element: MarkupElement, build: Build): OfficeBlock[] {
  const style = styleOf(element);
  const classes = classesOf(element);
  const outline = Number(style.get("mso-outline-level"));
  if (Number.isInteger(outline) && outline > 0) { return heading(outline, element, build); }
  if (classes.includes("MsoTitle")) { return heading(1, element, build); }
  const blocks = paragraphs(inlineSegments(element.children, build));
  if (classes.some((name) => /^Mso(?:Intense)?Quote$/.test(name)) && blocks.length > 0) { return [{ type: "quote", blocks }]; }
  return blocks;
}

function blockOf(element: MarkupElement, build: Build): OfficeBlock[] {
  const level = /^h([1-6])$/.exec(element.name);
  if (level !== null) { return heading(Number(level[1]), element, build); }
  switch (element.name) {
    case "p": return paragraphBlock(element, build);
    case "ul": case "ol": return htmlList(element, build);
    case "table": return table(element, build);
    case "blockquote": {
      const blocks = buildBlocks(element.children, build);
      return blocks.length === 0 ? [] : [{ type: "quote", blocks }];
    }
    case "pre": {
      const text = textContent(element.children).trim();
      return text === "" ? [] : [{ type: "paragraph", inlines: [{ type: "code", text }] }];
    }
    case "hr": return [];
    case "div": {
      const footnote = FOOTNOTE_DEFINITION.exec(element.attrs.get("id") ?? "");
      if (footnote !== null) { build.footnotes.set(`${footnote[1]!.toLowerCase()}${footnote[2]}`, buildBlocks(element.children, build)); return []; }
      return buildBlocks(element.children, build);
    }
    default: return buildBlocks(element.children, build);
  }
}

function buildBlocks(nodes: readonly MarkupNode[], build: Build): OfficeBlock[] {
  const out: OfficeBlock[] = [];
  let run: MarkupNode[] = [];
  let listRun: ListEntry[] = [];
  const flushRun = (): void => { if (run.length > 0) { out.push(...paragraphs(inlineSegments(run, build))); run = []; } };
  const flushList = (): void => { if (listRun.length > 0) { out.push(buildList(listRun)); listRun = []; } };
  for (const node of flatten(nodes)) {
    if (node.type === "text" || !BLOCK.has(node.name)) {
      if (node.type === "text" && run.length === 0 && node.text.trim() === "") { continue; }
      flushList();
      run.push(node);
      continue;
    }
    flushRun();
    const entry = wordListEntry(node, build);
    if (entry !== undefined) {
      if (listRun.length > 0 && entry.group !== listRun[0]!.group) { flushList(); }
      listRun.push(entry);
      continue;
    }
    flushList();
    out.push(...blockOf(node, build));
  }
  flushRun();
  flushList();
  return out;
}

function mapInlines(blocks: OfficeBlock[], map: (inline: OfficeInline) => OfficeInline[]): OfficeBlock[] {
  const inlines = (nodes: OfficeInline[]): OfficeInline[] => nodes.flatMap((node) => "children" in node ? map({ ...node, children: inlines(node.children) }) : map(node));
  return blocks.map((block): OfficeBlock => {
    switch (block.type) {
      case "heading": case "paragraph": return { ...block, inlines: inlines(block.inlines) };
      case "list": return { ...block, items: block.items.map((item) => ({ blocks: mapInlines(item.blocks, map) })) };
      case "table": return { ...block, rows: block.rows.map((row) => row.map(inlines)) };
      case "quote": case "footnote": return { ...block, blocks: mapInlines(block.blocks, map) };
      default: return block;
    }
  });
}

// Numbers footnotes 1, 2 … in order of first reference, drops references without a definition and appends the definitions.
function numberFootnotes(blocks: OfficeBlock[], footnotes: Map<string, OfficeBlock[]>): OfficeBlock[] {
  const numbers = new Map<string, string>();
  const body = mapInlines(blocks, (inline) => {
    if (inline.type !== "footnoteRef") { return [inline]; }
    if (!footnotes.has(inline.id)) { return []; }
    if (!numbers.has(inline.id)) { numbers.set(inline.id, String(numbers.size + 1)); }
    return [{ type: "footnoteRef", id: numbers.get(inline.id)! }];
  });
  const definitions = [...numbers].map(([source, id]): OfficeBlock => ({ type: "footnote", id, blocks: mapInlines(footnotes.get(source)!, (inline) => inline.type === "footnoteRef" ? [] : [inline]) }));
  return [...body, ...definitions];
}

/** @returns the document tree of HTML pasted from Word, Google Docs or a web page; never throws. */
export function officeHtmlToDocument(html: string): OfficeBlock[] {
  try {
    const prepared = prepareOfficeHtml(html);
    const build: Build = { equations: prepared.equations, fields: prepared.fields, citations: [], footnotes: new Map() };
    const nodes = resolveFields(parseMarkup(prepared.html), build);
    return numberFootnotes(buildBlocks(nodes, build), build.footnotes);
  } catch {
    return [];
  }
}
