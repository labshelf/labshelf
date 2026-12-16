// Builds the preview pane content as styled lines: a paper's tabs or a summary of the hovered folder.
// Pure functions of the snapshot and the sidecar, so tests render them without a terminal.
import {
  type Annotation, type FolderNode, type LibrarySnapshot, type PaperEntry, type PaperRecord, normalizePdfText, formatAuthors, formatBytes, listPapersUnderFolder, describeTextLayer, formatVenueLine, type PaperSidecar, type ItemFile, type ItemSegment,
} from "@labshelf/core";

import type { Style } from "../screen/index.js";
import { splitWrapped } from "../screen/index.js";
import { STATUS_GLYPH, theme } from "./theme.js";

interface Segment {
  text: string;
  style?: Style;
}
export type Line = Segment[];

export const PREVIEW_TABS = ["Info", "Abstract", "Notes", "BibTeX"] as const;
export type PreviewTab = (typeof PREVIEW_TABS)[number];

export interface PaperPreview {
  lines: Line[];
  /** Info tab only: room below the text for the first-page thumbnail. */
  wantsImage: boolean;
}

// Wraps one line of code-like text, keeping its indentation on every continuation line.
function wrapIndented(line: string, width: number): string[] {
  const indent = /^\s*/.exec(line)?.[0] ?? "";
  const text = line.trim().replace(/\s+/g, " ");
  const [head = "", ...more] = splitWrapped(text, Math.max(4, width - indent.length));
  if (!more.length) { return [indent + head]; }
  // Continuation lines are indented two more cells, so only they are wrapped narrower.
  const pad = indent.length + 2 < width ? indent + "  " : "";
  const rest = text.slice(head.length).trim();
  return [indent + head, ...splitWrapped(rest, Math.max(4, width - pad.length)).map((part) => pad + part)];
}

function para(text: string, width: number, style?: Style, maxLines = Infinity): Line[] {
  const lines = splitWrapped(text, width);
  const kept = lines.slice(0, maxLines);
  if (lines.length > maxLines && kept.length) {
    kept[kept.length - 1] = kept[kept.length - 1]!.replace(/.?$/, "…");
  }
  return kept.map((t) => [{ text: t, ...(style ? { style } : {}) }]);
}

function field(label: string, value: string, width: number, valueStyle?: Style): Line[] {
  const pad = 7;
  const lines = splitWrapped(value, Math.max(4, width - pad));
  return lines.map((text, i) => [
    { text: (i === 0 ? label : "").padEnd(pad), style: theme.label },
    { text, ...(valueStyle ? { style: valueStyle } : {}) },
  ]);
}

/**
 * The Info tab: title, authors, venue, status and tags, identifiers, where it lives, PDF and reading state, note.
 * @returns the lines
 */
export function listMetadataLines(entry: PaperEntry, data: PaperSidecar | undefined, width: number, notes?: ItemFile): Line[] {
  const r = entry.record;
  const lines: Line[] = [];
  lines.push(...para(r.title, width, theme.title, 4));
  if (r.authors?.length) { lines.push(...para(r.authors.join(", "), width, theme.text, 3)); }
  const venue = formatVenueLine(r);
  if (venue) { lines.push(...para(venue, width, theme.dim, 2)); }
  lines.push([]);

  lines.push([
    { text: "Status ".padEnd(7), style: theme.label },
    { text: `${STATUS_GLYPH[r.status]} ${r.status}`, style: theme.status[r.status] },
  ]);
  if (r.tags?.length) {
    const tagLine: Line = [{ text: "Tags".padEnd(7), style: theme.label }];
    r.tags.forEach((tag, i) => tagLine.push({ text: (i ? " " : "") + "#" + tag, style: theme.tag }));
    lines.push(tagLine);
  }
  lines.push(...field("Key", r.citeKey, width));
  if (r.doi) { lines.push(...field("DOI", r.doi, width, theme.link)); } else if (r.url) { lines.push(...field("URL", r.url, width, theme.link)); }
  lines.push(...field("In", entry.collection ? entry.collection.split("/").join(" › ") : "library root", width));
  lines.push(...field("PDF", r.hasPdf === false ? "not on this device" : entry.pdfBytes !== undefined ? formatBytes(entry.pdfBytes) : "yes", width,
    r.hasPdf === false ? theme.warn : undefined));
  if (r.textLayer) { lines.push(...field("Text", describeTextLayer({ hasPdf: r.hasPdf !== false, textLayer: r.textLayer }, undefined), width)); }
  if (data) {
    const highlights = data.annotations.length;
    if (highlights) { lines.push(...field("Notes", `${highlights} highlight${highlights === 1 ? "" : "s"} — Tab to read`, width)); }
    if (data.reading?.page) { lines.push(...field("Read", `stopped at page ${data.reading.page}`, width)); }
  }
  const lastNote = [...(notes?.segments ?? [])].reverse().find((segment): segment is ItemSegment => segment.kind === "item" && segment.body.trim() !== "");
  if (lastNote) {
    lines.push([]);
    lines.push([{ text: "Note", style: theme.label }]);
    lines.push(...para(lastNote.body.trim(), width, theme.text, 6));
  }
  return lines;
}

function abstractLines(record: PaperRecord, width: number): Line[] {
  const lines: Line[] = [];
  if (record.summary?.trim()) {
    lines.push(...para(record.summary.trim(), width));
  } else {
    lines.push([{ text: "No abstract stored for this paper.", style: theme.dim }]);
  }
  if (record.keywords?.length) {
    lines.push([]);
    lines.push([{ text: "Keywords", style: theme.label }]);
    lines.push(...para(record.keywords.join(", "), width, theme.tag));
  }
  return lines;
}

function annotationLines(annotations: Annotation[], width: number): Line[] {
  if (!annotations.length) {
    return [
      [{ text: "No highlights or notes yet.", style: theme.dim }],
      [],
      ...para("Highlights made in the VS Code or browser reader appear here.", width, theme.dim),
    ];
  }
  const lines: Line[] = [];
  let page = -1;
  for (const annotation of annotations) {
    if (annotation.pageNumber !== page) {
      page = annotation.pageNumber;
      if (lines.length) { lines.push([]); }
      lines.push([{ text: `p. ${page}`, style: theme.label }]);
    }
    const bar = theme.annotation[annotation.color ?? "yellow"] ?? theme.annotation["yellow"]!;
    // Text-layer selections carry the PDF's line breaks; the reader's own cleanup makes them read as prose.
    const text = (annotation.type === "highlight" ? normalizePdfText(annotation.content) : annotation.content.trim()) || "(empty)";
    for (const row of splitWrapped(text, Math.max(4, width - 2))) {
      lines.push([{ text: "▌ ", style: bar }, { text: row, ...(annotation.type === "highlight" ? {} : { style: theme.bold }) }]);
    }
  }
  return lines;
}

/**
 * Lines of one preview tab of a paper.
 * @returns the lines and whether a thumbnail fits under them
 */
export function createPaperPreview(
  entry: PaperEntry, data: PaperSidecar | undefined, tab: PreviewTab, width: number, bibtex: string, notes?: ItemFile,
): PaperPreview {
  switch (tab) {
    case "Info": return { lines: listMetadataLines(entry, data, width, notes), wantsImage: entry.record.hasPdf !== false };
    case "Abstract": return { lines: abstractLines(entry.record, width), wantsImage: false };
    case "Notes": return { lines: annotationLines(data?.annotations ?? [], width), wantsImage: false };
    case "BibTeX": return { lines: bibtex.split("\n").flatMap((l) => wrapIndented(l, width).map((t) => [{ text: t }])), wantsImage: false };
  }
}

/**
 * The tab bar of the paper preview.
 * @returns one line
 */
export function createTabBar(active: PreviewTab, annotationCount: number): Line {
  const line: Line = [];
  for (const tab of PREVIEW_TABS) {
    const label = tab === "Notes" && annotationCount ? `Notes ${annotationCount}` : tab;
    line.push({ text: ` ${label} `, style: tab === active ? theme.tabActive : theme.tabInactive });
  }
  return line;
}

function countByStatus(entries: Iterable<PaperEntry>): Record<PaperRecord["status"], number> {
  const counts = { unread: 0, reading: 0, done: 0 };
  for (const { record } of entries) { counts[record.status]++; }
  return counts;
}

/**
 * Preview of a hovered folder: how many papers it holds by status, its subfolders, and its papers.
 * @returns the lines
 */
export function createFolderPreview(
  node: FolderNode,
  snapshot: LibrarySnapshot,
  papers: PaperEntry[],
  label = node.name,
  options: { directOnly?: boolean } = {},
): Line[] {
  const lines: Line[] = [[{ text: label, style: theme.title }]];
  // "Unfiled" is the library root seen as a folder: only the papers directly in it, no subfolders.
  const children = options.directOnly ? [] : node.children;
  const total = options.directOnly ? papers.length : node.total;
  const subs = children.length;
  lines.push([
    { text: `${total} source${total === 1 ? "" : "s"}`, style: theme.dim },
    { text: subs ? ` · ${subs} subfolder${subs === 1 ? "" : "s"}` : "", style: theme.dim },
  ]);
  const counts = countByStatus(options.directOnly ? papers : listPapersUnderFolder(snapshot, node.rel));
  if (total) {
    lines.push([
      { text: `${STATUS_GLYPH.reading} ${counts.reading} reading  `, style: theme.status.reading },
      { text: `${STATUS_GLYPH.unread} ${counts.unread} unread  `, style: theme.status.unread },
      { text: `${STATUS_GLYPH.done} ${counts.done} done`, style: theme.status.done },
    ]);
  }
  lines.push([]);
  for (const childRel of children) {
    const child = snapshot.collections.get(childRel);
    if (child) { lines.push([{ text: child.name + "/", style: theme.collection }, { text: ` ${child.total}`, style: theme.count }]); }
  }
  if (children.length && papers.length) { lines.push([]); }
  for (const paper of papers) {
    const r = paper.record;
    lines.push([
      { text: STATUS_GLYPH[r.status] + " ", style: theme.status[r.status] },
      { text: r.title, ...(r.hasPdf === false ? { style: theme.noPdf } : {}) },
    ]);
  }
  if (!children.length && !papers.length) { lines.push([{ text: "Empty folder", style: theme.dim }]); }
  return lines;
}

/**
 * Library-wide numbers for the parent pane at the root.
 * @returns the lines
 */
export function createLibraryOverview(snapshot: LibrarySnapshot): Line[] {
  const counts = countByStatus(snapshot.papers.values());
  const withPdf = [...snapshot.papers.values()].filter(({ record }) => record.hasPdf !== false).length;
  const lines: Line[] = [
    [{ text: "Sources", style: theme.bold }],
    [{ text: `${snapshot.papers.size} sources`, style: theme.dim }],
    [],
    [{ text: `${STATUS_GLYPH.reading} ${counts.reading} reading`, style: theme.status.reading }],
    [{ text: `${STATUS_GLYPH.unread} ${counts.unread} unread`, style: theme.status.unread }],
    [{ text: `${STATUS_GLYPH.done} ${counts.done} done`, style: theme.status.done }],
    [],
    [{ text: `${withPdf} with PDF`, style: theme.dim }],
  ];
  return lines;
}

/** Short one-line description of a paper for pickers and messages. */
export function formatPaperLabel(record: PaperRecord): string {
  const authors = formatAuthors(record.authors);
  return [record.title, authors, record.year].filter(Boolean).join(" · ");
}
