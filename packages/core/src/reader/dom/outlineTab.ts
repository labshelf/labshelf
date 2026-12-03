// Renders the navigation popover's Outline view: the PDF's outline, or one read from its text, as a collapsible tree.
import { deriveActiveOutlineRow, deriveOutlineRows, deriveVisibleRows, type OutlineRow } from "../index.js";
import type { OutlineSourceEntry } from "../textOutline.js";
import { renderIcon } from "../../ui/index.js";
import { renderElement } from "../../ui/dom/index.js";
import { loadReaderOutline, resolveOutlinePages, type LoadedOutline } from "./outlineLoader.js";
import { DOCUMENT_REPLACED } from "./pdfLoader.js";
import type { ReaderContext } from "./readerSession.js";
import type { SidebarPanel } from "./sidebar.js";
import { PageTextCache } from "./textLayer.js";

/**
 * Renders the Outline view: the PDF's table of contents as a collapsible tree whose active entry follows the current page. A PDF
 * without one gets an outline read from its text (outlineLoader.ts), only when the view is first shown.
 */

export class OutlineTab implements SidebarPanel {
  readonly el = renderElement("div", { class: "rd-panel rd-outline", role: "tabpanel" });
  private readonly list = renderElement("div", { class: "rd-outline-list", role: "tree" });
  private rows: OutlineRow[] = [];
  private rowPages: Array<number | null> = [];
  private readonly collapsed = new Set<number>();
  private loaded = false;
  private visible = false;
  private scanning = false;
  private origin: LoadedOutline["origin"] = null;
  private source: OutlineSourceEntry[] | null = null;
  private pageText: PageTextCache;
  // Only the latest load applies its result; a new source or document starts another.
  private loadId = 0;

  /** `onPick` runs after an entry is followed. */
  constructor(private readonly ctx: ReaderContext, private readonly onPick: () => void = () => {}) {
    this.el.append(this.list);
    this.pageText = new PageTextCache(ctx);
    ctx.eventBus.on("pagechanging", () => { if (this.visible) { this.highlightActive(); } });
    ctx.eventBus.on(DOCUMENT_REPLACED, () => this.forget());
  }

  /**
   * Loads the outline on first show and re-highlights the active entry on later shows.
   */
  onShow(): void {
    this.visible = true;
    if (!this.loaded) { void this.load(); } else { this.highlightActive(); }
  }

  onHide(): void { this.visible = false; }

  /** Re-derives a text outline with the new titles; an outline the PDF carries stays. */
  setSource(entries: readonly OutlineSourceEntry[]): void {
    this.source = entries.length > 0 ? [...entries] : null;
    if (this.loaded && this.origin !== "pdf") { void this.load(); }
  }

  private forget(): void {
    this.loaded = false;
    this.loadId++;
    this.scanning = false;
    this.origin = null;
    this.pageText = new PageTextCache(this.ctx);
    this.rows = [];
    this.rowPages = [];
    this.collapsed.clear();
    if (this.visible) { void this.load(); } else { this.list.replaceChildren(); }
  }

  private async load(): Promise<void> {
    this.loaded = true;
    const id = ++this.loadId;
    const doc = this.ctx.pdfDocument;
    this.scanning = this.rows.length === 0;
    if (this.scanning) { this.render(); }
    const outline = await loadReaderOutline(this.ctx, this.pageText, this.source);
    // A reload or a newer source during the read loads the outline itself.
    if (!outline || id !== this.loadId || doc !== this.ctx.pdfDocument) { return; }
    this.scanning = false;
    this.origin = outline.origin;
    this.rows = deriveOutlineRows(outline.nodes);
    this.collapsed.clear();
    // Deep outlines open collapsed past the second level so the structure is scannable.
    for (const row of this.rows) {
      if (row.hasChildren && row.depth >= 1 && this.rows.length > 40) { this.collapsed.add(row.id); }
    }
    this.rowPages = this.rows.map(() => null);
    this.render();
    void this.resolvePages();
  }

  /** Destinations resolve to page numbers lazily; active-entry tracking sharpens as they arrive. */
  private async resolvePages(): Promise<void> {
    const doc = this.ctx.pdfDocument;
    const pages = await resolveOutlinePages(doc, this.rows, () => doc === this.ctx.pdfDocument);
    if (doc !== this.ctx.pdfDocument) { return; }
    this.rowPages = pages;
    this.render();
  }

  private render(): void {
    if (this.rows.length === 0) {
      this.list.replaceChildren(renderElement("div", { class: "rd-empty" }, this.scanning ? "Looking for sections…" : "This PDF has no outline."));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const row of deriveVisibleRows(this.rows, this.collapsed)) {
      const isCollapsed = this.collapsed.has(row.id);
      const twisty = renderElement("span", {
        class: `rd-twisty${row.hasChildren ? "" : " rd-twisty-leaf"}`,
        html: row.hasChildren ? renderIcon(isCollapsed ? "chevron-right" : "chevron-down") : "",
      });
      if (row.hasChildren) {
        twisty.addEventListener("click", (e) => {
          e.stopPropagation();
          if (isCollapsed) { this.collapsed.delete(row.id); } else { this.collapsed.add(row.id); }
          this.render();
        });
      }
      const page = this.rowPages[row.id];
      const item = renderElement(
        "div",
        {
          class: `rd-outline-item${row.bold ? " rd-outline-bold" : ""}`,
          role: "treeitem",
          tabindex: 0,
          "data-row": row.id,
          style: `padding-left:${8 + row.depth * 14}px`,
          title: row.title,
          ...(row.hasChildren ? { "aria-expanded": isCollapsed ? "false" : "true" } : {}),
        },
        twisty,
        renderElement("span", { class: "rd-outline-title" }, row.title),
        page ? renderElement("span", { class: "rd-outline-page" }, String(page)) : null,
      );
      const go = (): void => this.activate(row);
      item.addEventListener("click", go);
      item.addEventListener("keydown", (e) => { if (e.key === "Enter") { go(); } });
      frag.append(item);
    }
    this.list.replaceChildren(frag);
    this.highlightActive();
  }

  private activate(row: OutlineRow): void {
    if (row.dest) {
      // Goes through the link service so the jump is recorded in the back/forward history.
      void this.ctx.linkService.goToDestination(row.dest as Parameters<ReaderContext["linkService"]["goToDestination"]>[0]);
    } else if (row.url) {
      this.ctx.host.post({ command: "openExternalLink", url: row.url });
    }
    this.onPick();
  }

  private highlightActive(): void {
    let active = deriveActiveOutlineRow(this.rowPages, this.ctx.pdfViewer.currentPageNumber);
    // Under a collapsed parent the nearest visible ancestor stands in for the active entry.
    while (active >= 0 && !this.list.querySelector(`[data-row="${active}"]`)) {
      active = this.rows[active]?.parentId ?? -1;
    }
    for (const el of this.list.querySelectorAll<HTMLElement>(".rd-outline-item")) {
      el.classList.toggle("rd-active", Number(el.dataset["row"]) === active);
    }
    this.list.querySelector<HTMLElement>(".rd-active")?.scrollIntoView({ block: "nearest" });
  }
}
