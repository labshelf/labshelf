// The build preview's document map layout: lists the map's headings (with included files expanded) and the marks under them (comments,
// suggested edits, equations, figures, tables, images) as a fixed table of contents, scrolls the PDF to what the rail picks and links the
// PDF and the source both ways. It draws nothing and does not follow the PDF's scroll:
// it publishes the layout over a rail channel to the rail in the split's sash (mountDocumentMapRail) and carries out what the rail asks.
import type { PagePoint, WebviewToHost } from "../protocol/index.js";
import {
  deriveDocumentMapOrder, findDocumentMapLine, groupDocumentMapMarks, interpolateDocumentMap, invertDocumentMap, matchDocumentMapOutline,
  type DocumentMap, type DocumentMapHeading, type DocumentMapPlace,
} from "../../writing/documentMap/index.js";
import type { RailHeading, RailMark, RailToReader, ReaderRailChannel } from "../../ui/dom/index.js";
import { deriveOutlineRows, type OutlineRow, type RawOutlineNode } from "../outline.js";
import type { ReaderContext } from "./readerSession.js";
import { DOCUMENT_REPLACED } from "./pdfLoader.js";
import { derivePagePoint, derivePixelOffset, deriveSelectionStartPoint, type PageViewportLike } from "./navigation.js";

/** The event bus name of the reader's Show in source key (keymap.ts): the layout opens the source behind the selection or the view. */
export const SHOW_IN_SOURCE = "labshelfshowinsource";

// Where a reached place lands and where "here" is read, as a fraction of the view's height from its top; the same as SourceSync.
const VIEW_LINE = 1 / 3;
// Heading depths the rail draws, as dashes that shorten with depth. Deeper headings are left to the editor's outline.
const SHOWN_DEPTHS = 3;

interface SyncPageView {
  div: HTMLElement;
  viewport?: PageViewportLike;
}

/** The page point of an outline destination: XYZ carries [left, top, zoom], FitH and FitBH carry [top]; other kinds point at the page's top. */
async function readOutlinePoint(ctx: ReaderContext, dest: OutlineRow["dest"]): Promise<PagePoint | undefined> {
  const doc = ctx.pdfDocument;
  try {
    const explicit = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(explicit)) { return undefined; }
    const ref: unknown = explicit[0];
    const index = typeof ref === "number" ? ref : ref && typeof ref === "object" ? await doc.getPageIndex(ref as Parameters<typeof doc.getPageIndex>[0]) : undefined;
    if (index === undefined) { return undefined; }
    const viewTop = (ctx.pdfViewer.getPageView(index) as SyncPageView | undefined)?.viewport?.viewBox[3] ?? 0;
    const kind = (explicit[1] as { name?: string } | undefined)?.name;
    const top = kind === "XYZ" ? explicit[3] : kind === "FitH" || kind === "FitBH" ? explicit[2] : undefined;
    return { page: index + 1, x: 0, y: typeof top === "number" ? Math.max(0, viewTop - top) : 0 };
  } catch {
    return undefined;
  }
}

/** Measures the map the host sends against the pages and keeps the rail at the other end of `rail` current; silent until the first map. */
export class DocumentMapLayout {
  private map: DocumentMap | undefined;
  private linked = false;
  // Heading index to its outline point, for a build without SyncTeX; read again for every document.
  private outlinePoints = new Map<number, PagePoint>();
  private outlineFor: unknown;
  private anchors: { at: number; y: number }[] = [];
  // The places behind the last layout's headings and marks, in the rail's order.
  private railHeadings: DocumentMapHeading[] = [];
  private railMarks: DocumentMapPlace[] = [];
  private readonly container: HTMLElement;

  constructor(private readonly ctx: ReaderContext, private readonly post: (message: WebviewToHost) => void, private readonly rail: ReaderRailChannel) {
    this.container = ctx.container;
    this.listen();
  }

  private listen(): void {
    const { ctx } = this;
    // The rail's layout follows the source only; the pages matter for where a click scrolls, read at the click.
    ctx.eventBus.on(DOCUMENT_REPLACED, () => { void this.readOutline(); });
    ctx.host.on("documentMap", (msg) => this.show(msg.map));
    ctx.host.on("revealSourceLine", (msg) => this.revealSourceLine(msg.file, msg.line));
    // A root with SyncTeX data lets the arrows ask the host for exact positions.
    ctx.host.on("previewRoots", ({ roots }) => { this.linked = roots.roots.find((root) => root.path === roots.shown)?.sourceLinks ?? false; });
    ctx.eventBus.on(SHOW_IN_SOURCE, () => this.syncToSource());
    this.rail.onMessage((message) => this.answer(message));
  }

  private answer(message: RailToReader): void {
    switch (message.type) {
      case "hello": this.layout(); break;
      case "toSource": this.syncToSource(); break;
      // The host handles it as it handled the reader's own arrow.
      case "toPdf": this.post({ command: "revealCursor" }); break;
      case "go": {
        const entry = (message.entry === "mark" ? this.railMarks : this.railHeadings)[message.index];
        if (entry) { this.go(entry); }
        break;
      }
    }
  }

  show(map: DocumentMap): void {
    this.map = map;
    this.outlineFor = undefined;
    this.layout();
    void this.readOutline();
  }

  /** Scrolls to where the rail places a source line. */
  revealSourceLine(file: string, line: number): void {
    this.readAnchors();
    const at = this.map && deriveDocumentMapOrder(this.map.segments, file, line);
    if (at === undefined || !this.map) { return; }
    this.scrollToY(interpolateDocumentMap(this.anchors, at, this.map.body, this.container.scrollHeight));
  }

  private scrollToY(y: number): void {
    this.container.scrollTop = Math.max(0, y - this.container.clientHeight * VIEW_LINE);
  }

  // --- Positions: a place's height in the scrolled pages, from its point, else between the headings that have one ---

  private pointY(point: PagePoint): number | undefined {
    const page = this.ctx.pdfViewer.getPageView(point.page - 1) as SyncPageView | undefined;
    if (!page?.viewport || point.page > this.ctx.pdfDocument.numPages) { return undefined; }
    const [, pixelY] = derivePixelOffset(page.viewport, point);
    const box = this.container.getBoundingClientRect();
    return this.container.scrollTop + page.div.getBoundingClientRect().top - box.top + page.div.clientTop + pixelY;
  }

  private yOf(entry: DocumentMapPlace): number {
    const exact = entry.point && this.pointY(entry.point);
    return exact ?? interpolateDocumentMap(this.anchors, entry.at, this.map!.body, this.container.scrollHeight);
  }

  /** The headings with a known height, kept only while heights grow with source order. */
  private readAnchors(): void {
    this.anchors = [];
    let last = -Infinity;
    this.map?.headings.forEach((heading, index) => {
      const point = heading.point ?? this.outlinePoints.get(index);
      const y = point && this.pointY(point);
      if (y === undefined || y < last) { return; }
      this.anchors.push({ at: heading.at, y });
      last = y;
    });
  }

  /** Places the headings SyncTeX did not through the PDF's outline, matched by title. */
  private async readOutline(): Promise<void> {
    const { map, ctx } = this;
    const doc = ctx.pdfDocument;
    if (!map || this.outlineFor === doc) { return; }
    this.outlineFor = doc;
    this.outlinePoints = new Map();
    if (map.headings.every((heading) => heading.point)) { return; }
    let raw: RawOutlineNode[] | null = null;
    try { raw = (await doc.getOutline()) as RawOutlineNode[] | null; } catch { return; }
    const rows = deriveOutlineRows(raw);
    const found = new Map<number, PagePoint>();
    for (const [heading, row] of matchDocumentMapOutline(map.headings, rows)) {
      const point = await readOutlinePoint(ctx, rows[row]!.dest);
      if (doc !== ctx.pdfDocument || map !== this.map) { return; }
      if (point) { found.set(heading, point); }
    }
    this.outlinePoints = found;
    this.layout();
  }

  // --- Publishing ---

  /** Scrolls the PDF to the place and opens its source line. */
  private go(entry: DocumentMapPlace): void {
    this.readAnchors();
    this.scrollToY(this.yOf(entry));
    this.post({ command: "openSourceLine", file: entry.file, line: entry.line });
  }

  private layout(): void {
    if (!this.map) { return; }
    this.rail.post({ type: "layout", headings: this.layoutHeadings(), marks: this.layoutMarks() });
  }

  /** The headings of the top three depths, in source order. */
  private layoutHeadings(): RailHeading[] {
    const all = this.map?.headings ?? [];
    const levels = [...new Set(all.map((heading) => heading.level))].sort((a, b) => a - b);
    this.railHeadings = all.filter((heading) => levels.indexOf(heading.level) < SHOWN_DEPTHS);
    let number = 0;
    return this.railHeadings.map((heading) => {
      const depth = levels.indexOf(heading.level);
      if (depth === 0) { number++; }
      return { depth, ...(depth === 0 ? { number } : {}), title: heading.title, file: heading.file, line: heading.line };
    });
  }

  /** The marks under the rail heading before each, in source order; a click on a folded one goes to its first. */
  private layoutMarks(): RailMark[] {
    const grouped = groupDocumentMapMarks(this.railHeadings, this.map?.marks ?? []);
    this.railMarks = grouped.map(({ mark }) => mark);
    return grouped.map(({ mark, under, count }) => ({ under, kind: mark.kind, ...(mark.label ? { label: mark.label } : {}), ...(count > 1 ? { count } : {}) }));
  }

  // --- Linking the PDF and the source ---

  /** The page point at the view line, a quarter in from the page's left (in the text of one- and two-column layouts); undefined between pages. */
  private viewPoint(): PagePoint | undefined {
    const { ctx, container } = this;
    const y = container.getBoundingClientRect().top + container.clientHeight * VIEW_LINE;
    for (let index = 0; index < ctx.pdfDocument.numPages; index++) {
      const page = ctx.pdfViewer.getPageView(index) as SyncPageView | undefined;
      const rect = page?.div.getBoundingClientRect();
      if (!page?.viewport || !rect || y < rect.top || y > rect.bottom) { continue; }
      return derivePagePoint(index + 1, page.viewport, rect.width / 4, y - rect.top - page.div.clientTop);
    }
    return undefined;
  }

  /** Where the text selected in the pages starts, when that is in view: its height in the scrolled pages and its page point. */
  private selectionStart(): { y: number; point: PagePoint | undefined } | undefined {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) { return undefined; }
    const range = selection.getRangeAt(0);
    const node = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    const page = node?.closest<HTMLElement>(".page");
    const pageNumber = Number(page?.dataset["pageNumber"]);
    if (!page || !pageNumber || !this.container.contains(page)) { return undefined; }
    const start = range.getClientRects()[0] ?? range.getBoundingClientRect();
    const box = this.container.getBoundingClientRect();
    const middle = start.top + start.height / 2;
    // A selection scrolled out of view is not what the reader is looking at.
    if (middle < box.top || middle > box.bottom) { return undefined; }
    return { y: this.container.scrollTop + middle - box.top, point: deriveSelectionStartPoint(this.ctx.pdfViewer, { pageNumber, page, start }) };
  }

  /**
   * Opens the source behind the text selected in the pages, else behind the view: exactly through the host's SyncTeX data,
   * else the line the map places at that height.
   */
  private syncToSource(): void {
    this.readAnchors();
    const selected = this.selectionStart();
    const point = this.linked ? (selected ? selected.point : this.viewPoint()) : undefined;
    if (point) { this.post({ command: "showSource", point }); return; }
    if (!this.map) { return; }
    const { container } = this;
    const y = selected?.y ?? container.scrollTop + container.clientHeight * VIEW_LINE;
    const found = findDocumentMapLine(this.map.segments, Math.round(invertDocumentMap(this.anchors, y, this.map.body, container.scrollHeight)));
    if (found) { this.post({ command: "openSourceLine", file: found.file, line: found.line }); }
  }
}
