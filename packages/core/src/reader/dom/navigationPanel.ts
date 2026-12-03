// Builds the reader's navigation popover, opened from the toolbar: the PDF's outline and its page thumbnails, each a view the
// popover switches between. Picking an entry or a page jumps there and closes the popover.
import type { RenderTask } from "pdfjs-dist";
import type { OutlineSourceEntry } from "../textOutline.js";
import { OutlineTab } from "./outlineTab.js";
import { DOCUMENT_REPLACED } from "./pdfLoader.js";
import type { ReaderContext } from "./readerSession.js";
import type { SidebarPanel } from "./sidebar.js";
import { closePopover, TabList, updatePopoverOpen } from "./elements.js";
import { renderElement } from "../../ui/dom/index.js";
import type { ThemeController } from "./theme.js";

/** The popover's two views: the outline tree and the page thumbnails. */
export type NavigationView = "outline" | "pages";

const VIEW_LABELS: Record<NavigationView, string> = { outline: "Outline", pages: "Pages" };

/**
 * Renders the navigation popover. It keeps its views between openings, so the outline is read once and thumbnails already drawn stay
 * until the thumbnails' own teardown; the view last shown opens next time.
 */
export class NavigationPanel {
  readonly el = renderElement("div", { class: "rd-nav" });
  private readonly views: Record<NavigationView, SidebarPanel>;
  private readonly outline: OutlineTab;
  private view: NavigationView = "outline";
  private open = false;

  constructor(ctx: ReaderContext, theme: ThemeController, goToPage: (page: number) => void) {
    const picked = (): void => this.close();
    this.outline = new OutlineTab(ctx, picked);
    this.views = {
      outline: this.outline,
      pages: new ThumbnailsTab(ctx, theme, (page) => { goToPage(page); picked(); }),
    };
    const tabs = new TabList<NavigationView>(
      (Object.keys(VIEW_LABELS) as NavigationView[]).map((id) => ({ id, label: VIEW_LABELS[id] })),
      { label: "Navigate", selected: this.view, onSelect: (id) => this.show(id) },
    );
    const body = renderElement("div", { class: "rd-nav-body" });
    for (const id of Object.keys(this.views) as NavigationView[]) {
      this.views[id].el.hidden = id !== this.view;
      body.append(this.views[id].el);
    }
    this.el.append(tabs.el, body);
  }

  get isOpen(): boolean { return this.open; }
  get shown(): NavigationView { return this.view; }

  /** Opens the popover under `anchor`, or closes it when it is open. */
  toggle(anchor: HTMLElement): void {
    if (this.open) { this.close(); return; }
    this.open = true;
    // The button sits at the toolbar's left, so the popover opens rightwards over the paper rather than over the sidebar.
    updatePopoverOpen(anchor, this.el, "below", {
      align: "start",
      onClose: () => { this.open = false; this.views[this.view].onHide(); },
    });
    this.views[this.view].onShow();
  }

  close(): void { if (this.open) { closePopover(); } }

  /**
   * Supplies section titles from outside the PDF (its LaTeX source), used when the PDF has no outline of its own: each is
   * placed on the page that prints its heading. Callable at any time; a real PDF outline is never replaced.
   */
  setOutlineSource(entries: readonly OutlineSourceEntry[]): void { this.outline.setSource(entries); }

  private show(view: NavigationView): void {
    if (view === this.view) { return; }
    if (this.open) { this.views[this.view].onHide(); }
    this.views[this.view].el.hidden = true;
    this.view = view;
    this.views[view].el.hidden = false;
    if (this.open) { this.views[view].onShow(); }
  }
}

/**
 * Renders the Pages view lazily: placeholders for every page, canvases only for the ones on screen.
 * PLATFORM: pdf.js' own thumbnail viewer is not exported from pdf_viewer.mjs.
 */

const THUMB_CSS_WIDTH = 132;
const MAX_CONCURRENT = 2;
// retainContextWhenHidden keeps this webview alive; release canvases once the view has been out of sight for a while.
const TEARDOWN_AFTER_HIDDEN_MS = 60_000;

interface Thumb {
  pageNumber: number;
  el: HTMLElement;
  frame: HTMLElement;
  state: "idle" | "queued" | "rendering" | "done";
  task: RenderTask | null;
}

class ThumbnailsTab implements SidebarPanel {
  readonly el = renderElement("div", { class: "rd-panel rd-thumbs", role: "tabpanel" });
  private readonly list = renderElement("div", { class: "rd-thumb-list" });
  private readonly thumbs: Thumb[] = [];
  private readonly queue: Thumb[] = [];
  private running = 0;
  private built = false;
  private visible = false;
  private observer: IntersectionObserver | null = null;
  private teardownTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly ctx: ReaderContext,
    private readonly theme: ThemeController,
    private readonly goToPage: (page: number) => void,
  ) {
    this.el.append(this.list);
    ctx.eventBus.on("pagechanging", () => { if (this.visible) { this.markCurrent(true); } });
    theme.onPageColorsChange(() => this.reset());
    ctx.eventBus.on(DOCUMENT_REPLACED, () => this.rebuild());
  }

  /**
   * Builds the thumbnail list on first show; otherwise cancels the pending teardown and asks again which thumbnails are on screen,
   * since the popover took them off the page while it was closed.
   */
  onShow(): void {
    this.visible = true;
    if (this.teardownTimer) { clearTimeout(this.teardownTimer); this.teardownTimer = null; }
    if (!this.built) { void this.build(); return; }
    this.markCurrent(false);
    this.reobserve();
  }

  /**
   * Cancels in-flight renders and schedules canvas teardown after the view has been hidden a while.
   */
  onHide(): void {
    this.visible = false;
    this.cancelAll();
    this.teardownTimer = setTimeout(() => this.reset(), TEARDOWN_AFTER_HIDDEN_MS);
  }

  private async build(): Promise<void> {
    this.built = true;
    const doc = this.ctx.pdfDocument;
    // Page 1's aspect ratio sizes every placeholder; the real ratio is applied when a page renders.
    const first = await doc.getPage(1);
    if (doc !== this.ctx.pdfDocument) { return; }
    const vp = first.getViewport({ scale: 1 });
    const ratio = vp.height / vp.width;
    this.observer = new IntersectionObserver((entries) => this.onIntersect(entries), {
      root: this.el,
      rootMargin: "300px 0px",
    });
    const frag = document.createDocumentFragment();
    for (let n = 1; n <= doc.numPages; n++) {
      const frame = renderElement("div", { class: "rd-thumb-frame", style: `width:${THUMB_CSS_WIDTH}px;height:${Math.round(THUMB_CSS_WIDTH * ratio)}px` });
      const thumb = renderElement("div", { class: "rd-thumb", role: "button", tabindex: 0, "data-page": n, title: `Page ${n}` }, frame, renderElement("span", { class: "rd-thumb-label" }, String(n)));
      thumb.addEventListener("click", () => this.goToPage(n));
      thumb.addEventListener("keydown", (e) => { if (e.key === "Enter") { this.goToPage(n); } });
      this.thumbs.push({ pageNumber: n, el: thumb, frame, state: "idle", task: null });
      this.observer.observe(thumb);
      frag.append(thumb);
    }
    this.list.append(frag);
    this.markCurrent(false);
  }

  private onIntersect(entries: IntersectionObserverEntry[]): void {
    for (const entry of entries) {
      const thumb = this.thumbs[Number((entry.target as HTMLElement).dataset["page"]) - 1];
      if (!thumb) { continue; }
      if (entry.isIntersecting && thumb.state === "idle") {
        thumb.state = "queued";
        this.queue.push(thumb);
      } else if (!entry.isIntersecting && thumb.state === "queued") {
        thumb.state = "idle";
        this.queue.splice(this.queue.indexOf(thumb), 1);
      } else if (!entry.isIntersecting && thumb.state === "rendering") {
        thumb.task?.cancel();
      }
    }
    this.pump();
  }

  private pump(): void {
    while (this.visible && this.running < MAX_CONCURRENT && this.queue.length > 0) {
      const thumb = this.queue.shift()!;
      this.running++;
      void this.renderThumb(thumb).finally(() => { this.running--; this.pump(); });
    }
  }

  private async renderThumb(thumb: Thumb): Promise<void> {
    thumb.state = "rendering";
    try {
      const page = await this.ctx.pdfDocument.getPage(thumb.pageNumber);
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: (THUMB_CSS_WIDTH / base.width) * dpr });
      const canvas = renderElement("canvas", { class: "rd-thumb-canvas" });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      thumb.frame.style.height = `${Math.round(THUMB_CSS_WIDTH * (base.height / base.width))}px`;
      const canvasContext = canvas.getContext("2d", { alpha: false });
      if (!canvasContext) { throw new Error("2d context unavailable"); }
      const pageColors = this.theme.pageColors;
      thumb.task = page.render({
        canvas,
        canvasContext,
        viewport,
        ...(pageColors ? { pageColors } : {}),
      } as Parameters<typeof page.render>[0]);
      await thumb.task.promise;
      thumb.frame.replaceChildren(canvas);
      thumb.state = "done";
    } catch {
      // Cancelled (scrolled away, popover closed, theme changed) or failed: eligible again next time it is on screen.
      thumb.state = "idle";
    } finally {
      thumb.task = null;
    }
  }

  private markCurrent(smooth: boolean): void {
    const current = this.ctx.pdfViewer.currentPageNumber;
    for (const t of this.thumbs) { t.el.classList.toggle("rd-active", t.pageNumber === current); }
    this.thumbs[current - 1]?.el.scrollIntoView({ block: "nearest", behavior: smooth ? "smooth" : "auto" });
  }

  private cancelAll(): void {
    for (const t of this.queue) { t.state = "idle"; }
    this.queue.length = 0;
    for (const t of this.thumbs) { t.task?.cancel(); }
  }

  /** Drops every canvas; they re-render lazily with the current page colours. */
  // The page count and sizes may differ in the new document, so the list starts over.
  private rebuild(): void {
    this.cancelAll();
    this.observer?.disconnect();
    this.observer = null;
    this.thumbs.length = 0;
    this.list.replaceChildren();
    this.built = false;
    if (this.visible) { void this.build(); }
  }

  private reset(): void {
    this.cancelAll();
    for (const t of this.thumbs) {
      if (t.state === "done") { t.frame.replaceChildren(); t.state = "idle"; }
    }
    if (this.visible) { this.reobserve(); }
  }

  /** Re-observing re-fires intersection callbacks for the thumbs currently on screen. */
  private reobserve(): void {
    if (!this.observer) { return; }
    for (const t of this.thumbs) { this.observer.unobserve(t.el); this.observer.observe(t.el); }
  }
}
