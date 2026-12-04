// The body of a paper's consult window: its pages read-only, with its highlights and note pins and the browser's own text selection, zoomed by the
// bar's + and - buttons, Ctrl/Cmd with the wheel or +/-, or a pinch. When the surface writes (ConsultActions), a selection, a highlight or a note pin opens a
// bubble to cite it, and the bar cites the paper or the page in view.
import type { PdfDeckSource } from "../../../decks/dom/pdfDeck.js";
import { base64ToBytes } from "../../../encoding/base64.js";
import { formatError } from "../../../errors/index.js";
import type { Annotation } from "../../../model/index.js";
import { parseItemFile, type ItemFile } from "../../../qmd/item/index.js";
import { renderIcon } from "../../../ui/icons/index.js";
import { renderElement, renderTextButton } from "../../../ui/dom/index.js";
import type { PillButton } from "../../../ui/dom/widgets/pillBar.js";
import { findScopeNote, type CitationScope } from "../../citations/citationScopes.js";
import { deriveNotePage } from "../../citations/citeTargets.js";
import { deriveNotePins, MAX_PAPER_ZOOM, MIN_PAPER_ZOOM, mountPaperPages, type PaperSelection } from "../../dom/sourceEditor/paperPages.js";
import { createActionBubble, isQuotable, renderActionBar, type ActionBubble, type ConsultActions } from "./consultActions.js";
import { askConsult, type ConsultClient } from "./consultClient.js";

export interface PaperView { ready: Promise<void>; destroy(): void }

export interface PaperViewOptions {
  client: ConsultClient;
  paperId: string;
  pdfSource(bytes: ArrayBuffer): PdfDeckSource | Promise<PdfDeckSource>;
  /** The surface's actions, read when used; undefined (or absent) leaves the window read-only with Copy. */
  actions?(): ConsultActions | undefined;
  /** Where the bar goes, such as the window's head; above the pages in `body` when absent. */
  toolbar?: HTMLElement;
  onError?(error: unknown): void;
}

const ZOOM_STEP = 1.25;

/** What the controls drive: the mounted pages. */
interface PagesControl { readonly zoom: number; setZoom(zoom: number): void; goToPage(page: number): void }

/** The head's page controls: zoom out, the page in view of the total (type a page and Enter to go there), zoom in; inert until the pages are mounted. */
class PageControls {
  readonly element: HTMLElement;
  private readonly out = iconButton("Zoom out", "remove");
  private readonly in = iconButton("Zoom in", "add");
  private readonly page = renderElement("input", { type: "text", inputmode: "numeric", class: "ls-consult-page-input", "aria-label": "Page", title: "Go to page" });
  private readonly total = renderElement("span", { class: "ls-consult-page-total" });
  private pages: PagesControl | undefined;
  private count = 0;
  private current = 0;

  constructor() {
    const where = renderElement("label", { class: "ls-consult-page" }, this.page, this.total);
    this.element = renderElement("div", { class: "ls-consult-zoom", role: "group", "aria-label": "Zoom and page" }, this.out, where, this.in);
    this.out.addEventListener("click", () => this.step(1 / ZOOM_STEP));
    this.in.addEventListener("click", () => this.step(ZOOM_STEP));
    this.page.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); this.go(); this.page.select(); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); this.showPage(); this.page.blur(); }
    });
    this.page.addEventListener("focus", () => this.page.select());
    this.page.addEventListener("blur", () => this.showPage());
    this.showPage();
  }

  attach(pages: PagesControl): void { this.pages = pages; this.showZoom(pages.zoom); }

  /** The page count once the PDF is open. */
  setCount(count: number): void { this.count = count; this.showPage(); }

  /** The page in view; the field keeps what is being typed in it. */
  setPage(page: number): void {
    this.current = page;
    if (document.activeElement !== this.page) this.showPage();
  }

  showZoom(zoom: number): void {
    this.out.disabled = zoom <= MIN_PAPER_ZOOM;
    this.in.disabled = zoom >= MAX_PAPER_ZOOM;
  }

  /** Ctrl/Cmd with + or =, - and 0, as browsers zoom; true when the key was one. */
  onKey(event: KeyboardEvent): boolean {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return false;
    if (event.key === "+" || event.key === "=") this.step(ZOOM_STEP);
    else if (event.key === "-") this.step(1 / ZOOM_STEP);
    else if (event.key === "0") this.pages?.setZoom(1);
    else return false;
    return true;
  }

  private showPage(): void {
    this.page.value = this.current > 0 ? String(this.current) : "";
    this.page.style.width = `${Math.max(1, String(this.count || this.current).length) + 1}ch`;
    this.total.textContent = this.count > 0 ? `/ ${this.count}` : "";
  }

  private go(): void {
    const wanted = Number.parseInt(this.page.value, 10);
    if (!this.pages || this.count === 0 || !Number.isFinite(wanted)) { this.showPage(); return; }
    const page = Math.min(this.count, Math.max(1, wanted));
    this.current = page;
    this.showPage();
    this.pages.goToPage(page);
  }

  private step(factor: number): void { if (this.pages) this.pages.setZoom(this.pages.zoom * factor); }
}

function iconButton(label: string, icon: "add" | "remove"): HTMLButtonElement {
  return renderElement("button", { type: "button", class: "ls-floating-window-btn", title: label, "aria-label": label, html: renderIcon(icon) });
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function readPaper(client: ConsultClient, paperId: string): Promise<{ bytes: ArrayBuffer; annotations: Annotation[]; notes: ItemFile | undefined }> {
  const [pdf, marks] = await Promise.all([
    askConsult(client, { kind: "paperPdf", paperId }),
    askConsult(client, { kind: "paperMarks", paperId }),
  ]);
  if (pdf.kind !== "pdf") { throw new Error("the host sent no PDF"); }
  if (marks.kind !== "marks") { throw new Error("the host sent no marks"); }
  return { bytes: toArrayBuffer(base64ToBytes(pdf.base64)), annotations: marks.annotations, notes: marks.notesText === null ? undefined : parseItemFile(marks.notesText) };
}

/** Where a bubble goes: over the browser's selection when there is one, else at the last press in the window. */
function bubbleAnchor(lastPress: { x: number; y: number }): { left: number; top: number; bottom: number } {
  const selection = globalThis.getSelection?.();
  const rect = selection && selection.rangeCount > 0 && !selection.isCollapsed ? selection.getRangeAt(0).getBoundingClientRect() : undefined;
  if (rect && (rect.width > 0 || rect.height > 0)) return { left: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom };
  return { left: lastPress.x, top: lastPress.y, bottom: lastPress.y };
}

/** What the window cites from: the paper's highlights and notes as read on open, and the page in view. */
interface Shown { annotations: Annotation[]; notes: ItemFile | undefined; pageInView: number | undefined }

class PaperActions {
  private readonly bubble: ActionBubble = createActionBubble("Cite from this paper");
  private readonly bar = renderActionBar();
  private readonly citePaper = renderTextButton("Cite paper", "ls-btn");
  private readonly citePage = renderTextButton("Cite page", "ls-btn");
  private lastPress = { x: 0, y: 0 };
  private readonly onPress = (event: PointerEvent): void => { this.lastPress = { x: event.clientX, y: event.clientY }; };

  constructor(private readonly body: HTMLElement, private readonly options: PaperViewOptions, private readonly shown: Shown) {
    this.citePaper.addEventListener("click", () => this.cite({ kind: "paper" }, false));
    this.citePage.addEventListener("click", () => { if (shown.pageInView !== undefined) this.cite({ kind: "page", page: shown.pageInView }, false); });
    this.bar.append(this.citePaper, this.citePage);
    body.addEventListener("pointerdown", this.onPress, true);
    body.addEventListener("scroll", () => this.bubble.hide(), true);
    this.sync();
  }

  get element(): HTMLElement { return this.bar; }

  /** Shows the bar only while the surface can cite, and names the page in view on Cite page's hover. */
  sync(): void {
    const actions = this.options.actions?.();
    this.bar.hidden = actions === undefined;
    const page = this.shown.pageInView;
    // The head's page field shows the number, so the button stays short and names it on hover.
    this.citePage.title = page === undefined ? "Cite page" : `Cite page ${page}`;
    this.citePage.disabled = page === undefined;
  }

  onSelection(selection: PaperSelection): void {
    const scope = (selection.highlightId === undefined ? undefined : this.highlightScope(selection.highlightId)) ?? { kind: "passage", page: selection.page, text: selection.text } satisfies CitationScope;
    this.offer(scope, selection.text);
  }

  onHighlight(id: string): void {
    const scope = this.highlightScope(id);
    if (scope) this.offer(scope, this.shown.annotations.find((annotation) => annotation.id === id)?.content);
  }

  onNote(id: string): void {
    const note = findScopeNote(this.shown.notes, id);
    if (!note) return;
    const page = deriveNotePage(note, this.shown.annotations);
    this.offer(page === undefined ? { kind: "note", noteId: id } : { kind: "note", noteId: id, page }, undefined);
  }

  destroy(): void {
    this.bubble.destroy();
    this.body.removeEventListener("pointerdown", this.onPress, true);
  }

  private highlightScope(id: string): CitationScope | undefined {
    const highlight = this.shown.annotations.find((annotation) => annotation.id === id);
    return highlight && { kind: "highlight", annotationId: id, page: highlight.pageNumber };
  }

  /** Opens the bubble for `scope`: Cite and, for a scope with words, Cite with quote; Copy when there is text to copy. */
  private offer(scope: CitationScope, text: string | undefined): void {
    const actions = this.options.actions?.();
    const buttons: PillButton[] = [];
    if (actions) {
      buttons.push(this.citeButton(actions, scope, false));
      if (isQuotable(scope)) buttons.push(this.citeButton(actions, scope, true));
    }
    if (text) buttons.push({ label: "Copy", icon: "copy", run: () => { void navigator.clipboard.writeText(text).catch((error: unknown) => this.options.onError?.(error)); } });
    if (buttons.length === 0) return;
    this.bubble.show([buttons], bubbleAnchor(this.lastPress));
  }

  /** A cite button whose hover card shows the exact text it writes, read once the bubble opens. */
  private citeButton(actions: ConsultActions, scope: CitationScope, quoted: boolean): PillButton {
    const button: PillButton = { label: quoted ? "Cite with quote" : "Cite", icon: quoted ? "text-box" : "quote", run: () => this.cite(scope, quoted) };
    void actions.citationText(this.options.paperId, scope, quoted).then((text) => { button.shortcut = text; }, () => undefined);
    return button;
  }

  private cite(scope: CitationScope, quoted: boolean): void {
    const actions = this.options.actions?.();
    if (!actions) return;
    void actions.cite(this.options.paperId, scope, quoted).catch((error: unknown) => this.options.onError?.(error));
  }
}

/** Mounts the paper's pages in `body`; a failure shows its sentence in the body instead, and `ready` resolves either way. */
export function mountPaperView(body: HTMLElement, options: PaperViewOptions): PaperView {
  let destroyed = false;
  let pages: { destroy(): void } | undefined;
  let actions: PaperActions | undefined;
  /** The bar when it went into the host's toolbar, which outlives this view. */
  const toolbarBar = (): Element | null | undefined => options.toolbar?.querySelector(":scope > .ls-consult-paper-bar");
  const showError = (error: unknown): void => {
    if (destroyed) return;
    toolbarBar()?.remove();
    pages?.destroy();
    pages = undefined;
    body.replaceChildren(renderElement("p", { class: "ls-consult-error", role: "alert", text: `Could not open the paper: ${formatError(error)}` }));
  };
  const zoom = new PageControls();
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      // The first Escape clears a selection in the pages; it is marked handled, so the window closes only on the next one.
      const selection = globalThis.getSelection?.();
      if (selection && !selection.isCollapsed && selection.anchorNode && body.contains(selection.anchorNode)) {
        selection.removeAllRanges();
        event.preventDefault();
      }
      return;
    }
    if (zoom.onKey(event)) { event.preventDefault(); event.stopPropagation(); }
  };
  // A click in the pages focuses the body, so the zoom keys reach it.
  if (!body.hasAttribute("tabindex")) body.tabIndex = -1;
  body.addEventListener("keydown", onKey);
  const ready = (async (): Promise<void> => {
    const paper = await readPaper(options.client, options.paperId);
    const source = await options.pdfSource(paper.bytes);
    if (destroyed) return;
    const shown: Shown = { annotations: paper.annotations, notes: paper.notes, pageInView: undefined };
    const paperActions = new PaperActions(body, options, shown);
    actions = paperActions;
    const bar = renderElement("div", { class: "ls-consult-paper-bar" }, paperActions.element, zoom.element);
    if (options.toolbar) options.toolbar.append(bar);
    else body.append(bar);
    const view = mountPaperPages(body, {
      source, annotations: paper.annotations, notes: deriveNotePins(paper.notes, paper.annotations),
      onSelection: (selection) => paperActions.onSelection(selection),
      onHighlightClick: (id) => paperActions.onHighlight(id),
      onNoteClick: (id) => paperActions.onNote(id),
      onPageInView: (page) => { shown.pageInView = page; paperActions.sync(); zoom.setPage(page); },
      onZoom: (level) => zoom.showZoom(level),
    });
    pages = view;
    zoom.attach(view);
    zoom.setCount(await view.ready);
  })().catch(showError);
  return {
    ready,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      body.removeEventListener("keydown", onKey);
      toolbarBar()?.remove();
      actions?.destroy();
      pages?.destroy();
      pages = undefined;
    },
  };
}
