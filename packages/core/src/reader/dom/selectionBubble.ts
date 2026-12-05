/**
 * Shows a floating bubble over a text selection: five highlight colours, "add to note" when the host keeps notes, one
 * quote button that opens the cite popup (or, without one, copies with citation), "add to glossary" outside a build preview and, in a build preview whose shown PDF has
 * source links, "view in source" (the inverse of the editor's View in PDF) and "comment". A right click in the pages opens the app's menu instead of the
 * system's: the same actions with Copy and a Highlight submenu on a selection, Add note here elsewhere on a page. A click or right click
 * on a highlight opens the highlight's own menu (highlightMenuEntries), the one its row in the Highlights tab opens too.
 */
import { ANNOTATION_COLORS, type Annotation, type AnnotationColor, type AnnotationPosition } from "../../model/index.js";
import type { HostBridge, ReaderContext } from "./readerSession.js";
import { closePopover, deriveClampedNumber, openMenuPopover } from "./elements.js";
import { deriveSelectionStartPoint } from "./navigation.js";
import { deriveBoxInPage, derivePageFrame, type PageFrame } from "./pageHighlights.js";
import { renderIcon, type IconName } from "../../ui/index.js";
import { QMD_VOCABULARY } from "../../qmd/dom/index.js";
import { editMenuEntries, findElement, renderElement, renderPillBar, runClipboardCommand, showMenu, type MenuEntry, type MenuTreeEntry, type PillButton } from "../../ui/dom/index.js";
import { isReaderKeyEvent } from "./scope.js";
import { normalizePdfText } from "../../text/index.js";
import type { GlossaryStore } from "./glossaryStore.js";
import { deriveGlossaryDraft } from "./glossaryTab.js";

const HIDE_GRACE_MS = 150;
/** How far, in px, the pointer may move between press and release for the release to count as a click on a highlight. */
const CLICK_SLOP_PX = 4;
/** The gap, in px, between the selected lines and the bubble. */
const BUBBLE_GAP_PX = 8;

/** One item of the quote menu. */
export interface QuoteMenuChoice { label: string; icon: IconName; run(): void }

/** What a quote menu cites: the page and passage, both absent for the whole paper. */
export interface QuoteMenuCitation { page?: number | undefined; quote?: string | undefined }

let quoteMenuExtras: ((citation: QuoteMenuCitation) => QuoteMenuChoice[]) | undefined;

/** Adds choices after Cite in a project… in every quote menu of this page (Cite in an open manuscript window); undefined removes them. */
export function setQuoteMenuExtras(extras: ((citation: QuoteMenuCitation) => QuoteMenuChoice[]) | undefined): void {
  quoteMenuExtras = extras;
}

/**
 * Opens the small menu a quote (Cite…) button shows: copy the citation, or cite in a project, then the page's extra choices for `citation`.
 * Reuses the reader's anchored popover, so Escape or a click outside closes it and the first item takes focus; clicking the same button again closes it.
 */
export function openQuoteMenu(anchor: HTMLElement, copy: QuoteMenuChoice, cite: () => void, placement: "below" | "above", citation: QuoteMenuCitation = {}): void {
  const menu = renderElement("div", { class: "rd-menu", role: "menu", "aria-label": "Cite" });
  for (const choice of [copy, { label: "Cite in a project…", icon: "book-plus" as const, run: cite }, ...(quoteMenuExtras?.(citation) ?? [])]) {
    const item = renderElement("button", { class: "rd-menu-item", type: "button", role: "menuitem" },
      renderElement("span", { class: "rd-menu-icon", html: renderIcon(choice.icon), "aria-hidden": "true" }),
      renderElement("span", { class: "rd-menu-label" }, choice.label));
    item.addEventListener("click", () => { closePopover(); choice.run(); });
    menu.append(item);
  }
  openMenuPopover(anchor, menu, placement);
}

/**
 * The rows of a highlight's menu: its colour (the current one checked), copy and cite its text, delete it.
 * @param openCite cites in a project; absent in a build preview and for a paper without a cite key
 */
export function highlightMenuEntries(ann: Annotation, host: Pick<HostBridge, "post">, openCite?: (page: number, quote: string) => void): MenuTreeEntry[] {
  const { id, pageNumber, content: text } = ann;
  const colors = ANNOTATION_COLORS.map((color): MenuEntry => ({
    label: `${color[0]!.toUpperCase()}${color.slice(1)}`, lead: `<span class="rd-menu-swatch rd-color-${color}"></span>`, checked: ann.color === color, radio: true,
    onSelect: () => { if (ann.color !== color) { host.post({ command: "updateAnnotation", id, color }); } },
  }));
  const copy: MenuEntry[] = text.trim() ? [
    { label: "Copy", icon: "copy", onSelect: () => host.post({ command: "copyText", text }) },
    { label: "Copy with citation", icon: "quote", onSelect: () => host.post({ command: "copyWithCitation", text, pageNumber }) },
    ...(openCite ? [{ label: "Cite in a project…", icon: "book-plus" as const, onSelect: () => openCite(pageNumber, text) }] : []),
  ] : [];
  const del: MenuEntry = { label: "Delete highlight", icon: "trash", danger: true, onSelect: () => host.post({ command: "deleteAnnotation", id }) };
  return [...colors, "separator", ...copy, ...(copy.length > 0 ? ["separator" as const] : []), del];
}

interface SelectionBubbleContent {
  text: string;
  pageNumber: number;
  page: HTMLElement;
}

/** Comments on the selection; `start` is its first line on screen and `bounds` its whole extent. */
type CommentOnSelection = (selection: SelectionBubbleContent & { start: DOMRect; bounds: DOMRect }) => void;

export class SelectionBubble {
  private readonly el = findElement("selection-toolbar");
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  onToolChange: ((tool: "highlight" | "underline" | "note" | null) => void) | null = null;
  onColorChange: ((color: AnnotationColor) => void) | null = null;
  onPlaceNote: ((page: number, x: number, y: number) => void) | null = null;
  /** Finds the highlight drawn under a viewport point, for its menu on a click or right click. */
  highlightAt: ((x: number, y: number) => Annotation | null) | null = null;
  /** Where the last left press in the document was, to tell a click from a drag. */
  private pressedAt: { x: number; y: number } | null = null;
  private color: AnnotationColor = "yellow";
  private tool: "highlight" | "underline" | "note" | null = null;
  /** The preview buttons and their separator, shown only while the shown PDF maps to its source. */
  private sourceLinked: HTMLElement[] = [];
  /** Whether the shown PDF maps to its source now, for the right-click menu's View in source and Comment. */
  private linked = false;

  /**
   * `addToNote` runs just before the highlight of "Add to note" is posted; `openCite` is absent in a build preview and for a paper without a cite key;
   * `glossary`, the paper's glossary, adds "Add to glossary" (never in a build preview).
   */
  constructor(
    private readonly ctx: ReaderContext, private readonly commentOn?: CommentOnSelection, private readonly addToNote?: () => void,
    private readonly openCite?: (citation: { page: number; quote: string }) => void, private readonly glossary?: GlossaryStore,
  ) {
    this.renderButtons(openCite);
    this.bindDocumentEvents();
    ctx.container.addEventListener("pointerup", (event) => { setTimeout(() => this.placeNote(event), 0); });
    ctx.container.addEventListener("contextmenu", (event) => this.openContextMenu(event));
    ctx.container.addEventListener("scroll", () => this.hide(), { passive: true });
  }

  private colorButtons(): HTMLElement[] {
    return ANNOTATION_COLORS.map((color) => {
      const btn = renderElement("button", { class: `rd-color-btn rd-color-${color}`, type: "button", title: `Highlight ${color}`, "aria-label": `Highlight ${color}` });
      btn.addEventListener("click", () => { this.setColor(color); this.highlight(color); });
      return btn;
    });
  }

  private citeButton(openCite?: (citation: { page: number; quote: string }) => void): PillButton {
    const mod = this.ctx.boot.isMac ? "Cmd" : "Ctrl";
    return {
      label: openCite ? "Cite…" : `Copy with citation (${mod}+Shift+C)`, icon: "quote",
      run: (button) => {
        if (!openCite) { this.copyWithCitation(); return; }
        // Captured now: the menu takes focus and the selection may be gone when an item is chosen.
        const info = this.currentSelection();
        if (!info) { return; }
        const { pageNumber, text } = info;
        openQuoteMenu(button, {
          label: "Copy with citation", icon: "copy",
          run: () => { this.ctx.host.post({ command: "copyWithCitation", text, pageNumber }); this.hide(); },
        }, () => { openCite({ page: pageNumber, quote: text }); this.hide(); }, "below", { page: pageNumber, quote: text });
      },
    };
  }

  private renderButtons(openCite?: (citation: { page: number; quote: string }) => void): void {
    const add: PillButton[] = this.addToNote ? [{ label: `Add to ${QMD_VOCABULARY.item}`, icon: "note", run: () => this.highlight(ANNOTATION_COLORS[0]!, true) }] : [];
    // In a preview, View in source and Comment are hidden until the host's roots say the shown PDF maps to its source; their separator hides with them.
    const source: PillButton[] = this.ctx.boot.preview ? [
      { label: "View in source", icon: "code", run: () => this.viewInSource() },
      ...(this.commentOn ? [{ label: "Comment on the source", icon: "message" as const, run: () => this.comment() }] : []),
    ] : [];
    const glossary: PillButton[] = this.glossary && !this.ctx.boot.preview ? [{ label: "Add to glossary", icon: "book", run: () => this.addToGlossary() }] : [];
    renderPillBar([this.colorButtons(), add, [this.citeButton(openCite), ...glossary], source], { label: "Selection", pill: this.el });
    if (source.length > 0) {
      const buttons = [...this.el.querySelectorAll<HTMLElement>(".ls-pill-btn")].slice(-source.length);
      this.sourceLinked = [buttons[0]!.previousElementSibling as HTMLElement, ...buttons];
      this.setSourceLinked(false);
    }
  }

  private bindDocumentEvents(): void {
    // Keep the selection alive while the bubble is being clicked.
    this.el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      if (this.hideTimer) { clearTimeout(this.hideTimer); }
    });
    // The quote menu and the right-click menu are outside the bubble; choosing from them is not a new selection.
    const inBubble = (target: EventTarget | null): boolean => this.el.contains(target as Node) || (target instanceof Element && target.closest(".rd-popover, .ls-menu, .ls-scrim") !== null);
    document.addEventListener("mouseup", (e) => {
      // A right click keeps the selection for its menu instead of showing the bubble under it.
      if (e.button !== 0 || inBubble(e.target)) { return; }
      // The selection is final only after the browser has processed the mouseup.
      setTimeout(() => { if (!this.showForSelection()) { this.openHighlightMenu(e); } }, 0);
    });
    document.addEventListener("mousedown", (e) => {
      if (inBubble(e.target)) { return; }
      this.pressedAt = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
      this.hideTimer = setTimeout(() => this.hide(), HIDE_GRACE_MS);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && isReaderKeyEvent(event)) { this.setTool(null); }
    });
  }

  /**
   * The highlight belongs to the page that contains the selected text, which is not necessarily the viewer's "current" page when two pages share the screen.
   * A selection across a page break belongs to the page it starts on (or, starting between pages, the first page it covers); its text is the whole selection.
   * @returns the selected text and the page it belongs to, or null when nothing usable is selected.
   */
  currentSelection(): SelectionBubbleContent | null {
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? "";
    if (!sel || !text || sel.rangeCount === 0) { return null; }
    const range = sel.getRangeAt(0);
    const start = range.startContainer;
    const startEl = start instanceof Element ? start : start.parentElement;
    const pageEl = startEl?.closest<HTMLElement>("#viewer .page") ?? deriveSelectionPages(range)[0]?.page;
    if (!pageEl) { return null; }
    const pageNumber = Number(pageEl.dataset["pageNumber"]) || this.ctx.pdfViewer.currentPageNumber;
    return { text, pageNumber, page: pageEl };
  }

  /**
   * Sends the current selection to the host to be copied with a citation.
   */
  copyWithCitation(): void {
    const info = this.currentSelection();
    if (!info) { return; }
    this.ctx.host.post({ command: "copyWithCitation", text: info.text, pageNumber: info.pageNumber });
    this.hide();
  }

  /** Opens the Glossary tab's add form prefilled from the selection: a short one is the term, defined by its sentence on the page. */
  private addToGlossary(): void {
    const info = this.currentSelection();
    if (!info || !this.glossary) { return; }
    const layer = info.page.querySelector(".textLayer");
    let pageText = "";
    if (layer) {
      const whole = document.createRange();
      whole.selectNodeContents(layer);
      pageText = deriveLayerText(layer, whole);
    }
    this.glossary.requestAdd(deriveGlossaryDraft(info.text, info.pageNumber, pageText));
    this.hide();
  }

  private comment(): void {
    const info = this.currentSelection();
    const range = window.getSelection()?.getRangeAt(0);
    if (!info || !range || !this.commentOn) { return; }
    const bounds = range.getBoundingClientRect();
    this.commentOn({ ...info, start: range.getClientRects()[0] ?? bounds, bounds });
    window.getSelection()?.removeAllRanges();
    this.hide();
  }

  /** Opens the source line behind the start of the selection; a page pdf.js has not laid out yet gives no point, so nothing is sent. */
  private viewInSource(): void {
    const info = this.currentSelection();
    const range = window.getSelection()?.getRangeAt(0);
    if (!info || !range) { return; }
    const point = deriveSelectionStartPoint(this.ctx.pdfViewer, { ...info, start: range.getClientRects()[0] ?? range.getBoundingClientRect() });
    if (!point) { return; }
    this.ctx.host.post({ command: "showSource", point });
    window.getSelection()?.removeAllRanges();
    this.hide();
  }

  /** Shows View in source and Comment only while the shown PDF maps to source positions. */
  setSourceLinked(on: boolean): void {
    this.linked = on;
    for (const el of this.sourceLinked) { el.hidden = !on; }
  }

  /** The app's menu on a right click in the pages: on a selection its copy, cite, mark and source rows, elsewhere on a page Add note here. */
  private openContextMenu(event: MouseEvent): void {
    const info = this.currentSelection();
    const range = info ? window.getSelection()?.getRangeAt(0).cloneRange() : undefined;
    const highlight = info ? null : this.highlightUnder(event);
    const page = info && range ? [] : this.pageEntries(event);
    const entries = info && range ? this.selectionEntries(info, range)
      : highlight ? [...this.highlightEntries(highlight), ...(page.length > 0 ? ["separator" as const, ...page] : [])] : page;
    if (entries.length === 0) { return; }
    event.preventDefault();
    this.hide();
    showMenu({ x: event.clientX, y: event.clientY }, entries);
  }

  /** The rows of a selection; each puts the selection back first, since choosing from the menu may have cleared it. */
  private selectionEntries(info: SelectionBubbleContent, range: Range): MenuTreeEntry[] {
    const { text, pageNumber } = info;
    const restored = (run: () => void) => (): void => {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      run();
    };
    const copy: MenuEntry[] = [
      ...editMenuEntries({ hasSelection: true, copy: restored(() => runClipboardCommand("copy")) }),
      { label: "Copy with citation", icon: "copy", onSelect: () => { this.ctx.host.post({ command: "copyWithCitation", text, pageNumber }); this.hide(); } },
      ...(this.openCite ? [{ label: "Cite in a project…", icon: "book-plus" as const, onSelect: () => { this.openCite!({ page: pageNumber, quote: text }); this.hide(); } }] : []),
    ];
    const colors = ANNOTATION_COLORS.map((color): MenuEntry => ({
      label: `${color[0]!.toUpperCase()}${color.slice(1)}`, lead: `<span class="rd-menu-swatch rd-color-${color}"></span>`,
      onSelect: restored(() => { this.setColor(color); this.highlight(color); }),
    }));
    const mark: MenuTreeEntry[] = [
      { label: "Highlight", lead: `<span class="rd-menu-swatch rd-color-${this.color}"></span>`, submenu: colors },
      { label: "Underline", onSelect: restored(() => this.highlight(this.color, false, true)) },
      ...(this.addToNote ? [{ label: `Add to ${QMD_VOCABULARY.item}`, icon: "note" as const, onSelect: restored(() => this.highlight(ANNOTATION_COLORS[0]!, true)) }] : []),
    ];
    const source: MenuEntry[] = this.ctx.boot.preview && this.linked ? [
      { label: "View in source", icon: "code", onSelect: restored(() => this.viewInSource()) },
      ...(this.commentOn ? [{ label: "Comment on the source", icon: "message" as const, onSelect: restored(() => this.comment()) }] : []),
    ] : [];
    const sections: MenuTreeEntry[][] = [copy, mark, source];
    return sections.filter((section) => section.length > 0).flatMap((section, index) => (index === 0 ? section : ["separator" as const, ...section]));
  }

  /** The highlight under a pointer event on a page, off links, note pins and boxes; null when there is none. */
  private highlightUnder(event: MouseEvent): Annotation | null {
    const target = event.target;
    if (!this.highlightAt || !(target instanceof Element) || !target.closest("#viewer .page")) { return null; }
    if (target.closest(".annotationLayer a, .rd-note-pin, .rd-note-box")) { return null; }
    return this.highlightAt(event.clientX, event.clientY);
  }

  private highlightEntries(ann: Annotation): MenuTreeEntry[] {
    return highlightMenuEntries(ann, this.ctx.host, this.openCite && ((page, quote) => this.openCite!({ page, quote })));
  }

  /** On a click (not a drag) on a highlight, with no tool armed, opens the highlight's menu at the pointer. */
  private openHighlightMenu(event: MouseEvent): void {
    const pressed = this.pressedAt;
    const moved = pressed ? Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) : 0;
    if (this.tool || moved > CLICK_SLOP_PX) { return; }
    const ann = this.highlightUnder(event);
    if (ann) { showMenu({ x: event.clientX, y: event.clientY }, this.highlightEntries(ann)); }
  }

  /** Off a selection: Add note here, on a page the viewer has laid out, when the host keeps notes. */
  private pageEntries(event: MouseEvent): MenuEntry[] {
    const place = this.onPlaceNote;
    const point = place && this.notePoint(event);
    return point ? [{ label: "Add note here", icon: "note", onSelect: () => place(point.page, point.x, point.y) }] : [];
  }

  /** The page under `event` and where on it, as fractions of its size; null off a page or on a page with no size yet. */
  private notePoint(event: MouseEvent): { page: number; x: number; y: number } | null {
    if (!(event.target instanceof Element) || event.target.closest(".rd-note-pin, .rd-note-box")) { return null; }
    const page = event.target.closest<HTMLElement>("#viewer .page");
    const frame = page && derivePageFrame(page);
    if (!page || !frame) { return null; }
    const clamp = (value: number): number => Math.max(0, Math.min(1, value));
    return { page: Number(page.dataset["pageNumber"]), x: clamp((event.clientX - frame.left) / frame.width), y: clamp((event.clientY - frame.top) / frame.height) };
  }

  /**
   * Hides the bubble.
   */
  hide(): void {
    this.el.classList.remove("rd-visible");
  }

  setTool(tool: "highlight" | "underline" | "note" | null): void {
    this.tool = this.tool === tool ? null : tool;
    this.ctx.container.classList.toggle("rd-note-mode", this.tool === "note");
    this.onToolChange?.(this.tool);
    if (this.tool && this.currentSelection()) { this.applyTool(); }
  }

  setColor(color: AnnotationColor): void { this.color = color; this.onColorChange?.(color); }

  private placeNote(event: PointerEvent): void {
    if (this.tool !== "note" || event.button !== 0 || this.currentSelection()) { return; }
    const point = this.notePoint(event);
    if (!point) { return; }
    this.onPlaceNote?.(point.page, point.x, point.y);
    this.setTool(null);
  }

  private applyTool(): void {
    const tool = this.tool;
    if (!tool) { return; }
    this.highlight(this.color, tool === "note", tool === "underline");
  }

  /** Posts one highlight per page the selection covers, each with that page's selected text and the box around its selected lines. */
  private highlight(color: AnnotationColor, asNote = false, underline = false): void {
    const info = this.currentSelection();
    const sel = window.getSelection();
    if (!info || !sel) { return; }
    if (asNote) { this.addToNote?.(); }
    const pieces = deriveSelectionPages(sel.getRangeAt(0));
    // Measured before the selection is cleared; a page without a size yet gives a highlight that is only listed.
    for (const piece of pieces.length > 0 ? pieces : [{ ...info, range: null }]) {
      const frame = derivePageFrame(piece.page);
      const position = frame && piece.range ? deriveRangeBox(piece.range, frame) : null;
      this.ctx.host.post({
        command: "createAnnotation", type: "highlight", pageNumber: piece.pageNumber, content: piece.text, color,
        ...(underline ? { style: "underline" as const } : {}),
        ...(position ? { position: { ...position } } : {}),
      });
    }
    sel.removeAllRanges();
    if (asNote) { this.setTool(null); }
    this.hide();
  }

  /**
   * Shows the bubble below the selected lines, so it never covers the text just read, or above them when there is no room below.
   * @returns whether there was a selection to act on.
   */
  private showForSelection(): boolean {
    const info = this.currentSelection();
    const sel = window.getSelection();
    if (!info || !sel || sel.rangeCount === 0) { this.hide(); return false; }
    if (this.tool) { this.applyTool(); return true; }
    const rect = deriveSelectionBounds(sel.getRangeAt(0));
    this.el.classList.add("rd-visible");
    const own = this.el.getBoundingClientRect();
    const below = rect.bottom + BUBBLE_GAP_PX;
    const top = below + own.height <= window.innerHeight - BUBBLE_GAP_PX ? below : rect.top - own.height - BUBBLE_GAP_PX;
    this.el.style.top = `${deriveClampedNumber(top, BUBBLE_GAP_PX, window.innerHeight - own.height - BUBBLE_GAP_PX)}px`;
    this.el.style.left = `${deriveClampedNumber(rect.left + rect.width / 2 - own.width / 2, BUBBLE_GAP_PX, window.innerWidth - own.width - BUBBLE_GAP_PX)}px`;
    return true;
  }
}

/** The part of a selection on one page: its text as prose (`normalizePdfText`) and a range from its first to its last selected character of the text layer. */
interface SelectionPage extends SelectionBubbleContent { range: Range }

/**
 * Splits `range` by page, in document order. Each part starts and ends in the page's text-layer text, so measuring it
 * never takes in pdf.js's page-wide layers (canvas wrapper, annotation layer, the text layer's endOfContent) that a
 * selection's own range touches when it crosses a page break or ends past the last line.
 * @returns one part per page with selected text; none when the selection holds no text-layer text.
 */
function deriveSelectionPages(range: Range): SelectionPage[] {
  const parts: SelectionPage[] = [];
  for (const page of document.querySelectorAll<HTMLElement>("#viewer .page")) {
    const textLayer = page.querySelector(".textLayer");
    if (!textLayer || !range.intersectsNode(textLayer)) { continue; }
    const pieces: { node: Text; start: number; end: number }[] = [];
    const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (!range.intersectsNode(node)) { continue; }
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.length;
      if (node.data.slice(start, end).trim()) { pieces.push({ node, start, end }); }
    }
    const first = pieces[0];
    const last = pieces.at(-1);
    if (!first || !last) { continue; }
    const sameAsSelection = range.startContainer === first.node && range.startOffset === first.start && range.endContainer === last.node && range.endOffset === last.end;
    const part = sameAsSelection ? range : document.createRange();
    if (!sameAsSelection) {
      part.setStart(first.node, first.start);
      part.setEnd(last.node, last.end);
    }
    const pageNumber = Number(page.dataset["pageNumber"]);
    const text = normalizePdfText(deriveLayerText(textLayer, part));
    if (pageNumber > 0 && text) { parts.push({ text, pageNumber, page, range: part }); }
  }
  return parts;
}

/**
 * The text of `range` inside `textLayer`, a line break at each pdf.js line-end `<br>`, which Range.toString() drops; without
 * it a line-end hyphen ("be-" / "tween") cannot be joined and the last word of a line runs into the next line's first.
 */
function deriveLayerText(textLayer: Element, range: Range): string {
  let text = "";
  const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) { continue; }
    if (node instanceof Text) {
      text += node.data.slice(node === range.startContainer ? range.startOffset : 0, node === range.endContainer ? range.endOffset : node.length);
    } else if (node instanceof HTMLBRElement) {
      text += "\n";
    }
  }
  return text;
}

/**
 * The selected lines' extent on screen, measured per page from the text-layer text so pdf.js's page-wide layers, which a
 * selection's own range touches past its last line or across a page break, do not stretch it; the range's own box otherwise.
 */
function deriveSelectionBounds(range: Range): Pick<DOMRect, "left" | "top" | "bottom" | "width"> {
  const rects = deriveSelectionPages(range).flatMap((part) => [...part.range.getClientRects()]).filter((r) => r.width > 0 || r.height > 0);
  if (rects.length === 0) { return range.getBoundingClientRect(); }
  const left = Math.min(...rects.map((r) => r.left));
  const right = Math.max(...rects.map((r) => r.right));
  return { left, width: right - left, top: Math.min(...rects.map((r) => r.top)), bottom: Math.max(...rects.map((r) => r.bottom)) };
}

/** The box, in page space, around the lines of `range` on the page of `frame`; null when none of it is on that page. */
function deriveRangeBox(range: Range, frame: PageFrame): AnnotationPosition | null {
  const rects = [...range.getClientRects()];
  const boxes = (rects.length > 0 ? rects : [range.getBoundingClientRect()])
    .map((rect) => deriveBoxInPage(rect, frame)).filter((box): box is AnnotationPosition => box !== null);
  if (boxes.length === 0) { return null; }
  const x1 = Math.min(...boxes.map((b) => b.x));
  const y1 = Math.min(...boxes.map((b) => b.y));
  const x2 = Math.max(...boxes.map((b) => b.x + b.width));
  const y2 = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}
