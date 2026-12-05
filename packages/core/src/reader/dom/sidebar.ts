// Builds the reader sidebar and its annotations tab.
import { MAX_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH, type SidebarState, type SidebarTab } from "../index.js";
import { deriveClampedNumber, renderConfirmDelete, renderReaderIconButton } from "./elements.js";
import { renderIcon, type IconName } from "../../ui/index.js";
import { attachHoverCard, findElement, renderElement, showMenu } from "../../ui/dom/index.js";
import type { Annotation } from "../../model/index.js";
import { QMD_VOCABULARY } from "../../qmd/dom/index.js";
import { compareAnnotations } from "../sidecar/index.js";
import type { HostBridge } from "./readerSession.js";
import { highlightMenuEntries, openQuoteMenu } from "./selectionBubble.js";
import { readerRoot } from "./scope.js";

/**
 * Renders the reader's single left sidebar, which holds what the reader wrote about the paper: one header row on the toolbar's surface
 * (the Highlights, Notes and Glossary tabs, the shown tab's own actions, the paper button; the outline and the page thumbnails are in the
 * toolbar's navigation popover, navigationPanel.ts), a drag-resizable width with no
 * fixed maximum, and open/tab/width state reported for persistence. Dragging until the paper is narrower than PAPER_HIDE_AT hides the
 * paper so the sidebar fills the reader; dragging back, a double-click on the resizer or the strip's paper button shows it again.
 */

export interface SidebarPanel {
  readonly el: HTMLElement;
  /** Buttons the sidebar's header shows while this panel is the shown tab; the sidebar moves them there. */
  readonly actions?: readonly HTMLElement[];
  onShow(): void;
  onHide(): void;
  /** Told whether the sidebar fills the reader (the paper hidden): a note's Tools are offered only then. */
  setFilled?(filled: boolean): void;
}

const DEFAULT_WIDTH = 220;
/** Below this width, in px, of the paper left beside the sidebar, the paper is hidden. */
const PAPER_HIDE_AT = 160;
const TAB_META: Record<SidebarTab, { label: string; icon: IconName }> = {
  annotations: { label: "Highlights", icon: "highlighter" },
  notes: { label: `${QMD_VOCABULARY.item.charAt(0).toUpperCase()}${QMD_VOCABULARY.item.slice(1)}s`, icon: "note" },
  glossary: { label: "Glossary", icon: "book" },
};

export class Sidebar {
  private readonly el = findElement("sidebar");
  private readonly resizer = findElement("sidebar-resizer");
  private readonly body: HTMLElement;
  private readonly tabButtons = new Map<SidebarTab, HTMLButtonElement>();
  private readonly actionGroups = new Map<SidebarTab, HTMLElement>();
  private open = false;
  private tab: SidebarTab = "annotations";
  private width = DEFAULT_WIDTH;
  private paperHidden = false;
  private readonly paperButton: HTMLButtonElement;
  private readonly head: HTMLElement;
  /** The open note's bar, standing in for the header while the Notes tab shows a note; null while it shows the list. */
  private noteBar: { el: HTMLElement; end: HTMLElement } | null = null;
  private readonly listeners: Array<(state: SidebarState) => void> = [];

  constructor(private readonly panels: Record<SidebarTab, SidebarPanel>) {
    const tabs = renderElement("div", { class: "rd-sidebar-tabs", role: "tablist", "aria-label": "Sidebar" });
    for (const name of Object.keys(TAB_META) as SidebarTab[]) {
      const meta = TAB_META[name];
      const btn = renderReaderIconButton(renderIcon(meta.icon), meta.label);
      btn.setAttribute("role", "tab");
      attachHoverCard(btn, () => ({ label: meta.label }));
      btn.addEventListener("click", () => this.select(name));
      this.tabButtons.set(name, btn);
      tabs.append(btn);
    }
    const actions = renderElement("div", { class: "rd-sidebar-actions" });
    for (const name of Object.keys(panels) as SidebarTab[]) {
      const group = renderElement("div", { class: "rd-sidebar-action-group" }, ...(panels[name].actions ?? []));
      this.actionGroups.set(name, group);
      actions.append(group);
    }
    this.paperButton = renderReaderIconButton(renderIcon("panel-right"), "Hide paper", "rd-sidebar-paper");
    attachHoverCard(this.paperButton, () => ({ label: this.paperHidden ? "Show paper" : "Hide paper", description: "Double-click the divider" }));
    this.paperButton.addEventListener("click", () => this.setPaperHidden(!this.paperHidden));
    this.head = renderElement("div", { class: "rd-sidebar-head" }, tabs, actions, this.paperButton);
    this.body = renderElement("div", { class: "rd-sidebar-body" });
    for (const name of Object.keys(panels) as SidebarTab[]) {
      panels[name].el.hidden = true;
      this.body.append(panels[name].el);
    }
    this.el.append(this.head, this.body);
    this.initResize();
    this.render();
  }

  /**
   * Registers a callback invoked whenever the open/tab/width state changes.
   */
  onChange(fn: (state: SidebarState) => void): void { this.listeners.push(fn); }
  get state(): SidebarState { return { open: this.open, tab: this.tab, width: this.width, ...(this.paperHidden ? { paperHidden: true } : {}) }; }
  get isOpen(): boolean { return this.open; }

  /**
   * Applies persisted state without echoing it back as a change.
   */
  restore(state: SidebarState): void {
    this.tab = state.tab;
    this.width = deriveClampedNumber(state.width ?? DEFAULT_WIDTH, MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH);
    this.paperHidden = state.paperHidden === true;
    this.setOpen(state.open, false);
  }

  /**
   * Lets an open note's bar stand in for the header while the Notes tab shows it (null gives the header back); the paper button moves
   * to the bar's end so hiding the paper stays one click away.
   */
  lendHeader(bar: { el: HTMLElement; end: HTMLElement } | null): void {
    this.noteBar = bar;
    this.render();
  }

  /**
   * Opens the sidebar if closed, closes it if open.
   */
  toggle(): void { this.setOpen(!this.open, true); }

  /**
   * Switches to the given tab, opening the sidebar first if needed.
   */
  select(tab: SidebarTab): void {
    if (this.open && this.tab === tab) { return; }
    const previous = this.tab;
    this.tab = tab;
    if (this.open && previous !== tab) { this.panels[previous].onHide(); }
    if (!this.open) { this.setOpen(true, true); return; }
    this.render();
    this.panels[tab].onShow();
    this.emit();
  }

  private setOpen(open: boolean, notify: boolean): void {
    const changed = open !== this.open;
    this.open = open;
    this.render();
    if (changed) {
      if (open) { this.panels[this.tab].onShow(); } else { this.panels[this.tab].onHide(); }
    }
    if (notify) { this.emit(); }
  }

  private setPaperHidden(hidden: boolean): void {
    if (hidden === this.paperHidden) { return; }
    this.paperHidden = hidden;
    this.render();
    this.emit();
  }

  private render(): void {
    this.el.hidden = !this.open;
    this.resizer.hidden = !this.open;
    this.el.style.width = `${this.width}px`;
    // A closed sidebar always shows the paper; the hidden state comes back when it reopens.
    readerRoot().classList.toggle("rd-paper-hidden", this.open && this.paperHidden);
    for (const name of Object.keys(this.panels) as SidebarTab[]) { this.panels[name].setFilled?.(this.open && this.paperHidden); }
    this.paperButton.setAttribute("aria-label", this.paperHidden ? "Show paper" : "Hide paper");
    this.paperButton.setAttribute("aria-pressed", this.paperHidden ? "true" : "false");
    for (const [name, btn] of this.tabButtons) {
      btn.setAttribute("aria-selected", name === this.tab ? "true" : "false");
    }
    for (const [name, group] of this.actionGroups) { group.hidden = name !== this.tab; }
    const lent = this.noteBar !== null && this.tab === "notes";
    this.head.hidden = lent;
    if (lent) { this.noteBar?.end.append(this.paperButton); } else if (this.paperButton.parentElement !== this.head) { this.head.append(this.paperButton); }
    for (const name of Object.keys(this.panels) as SidebarTab[]) {
      this.panels[name].el.hidden = name !== this.tab;
    }
  }

  private emit(): void {
    for (const fn of this.listeners) { fn(this.state); }
  }

  private initResize(): void {
    this.resizer.addEventListener("pointerdown", (down) => {
      down.preventDefault();
      this.resizer.setPointerCapture(down.pointerId);
      const startX = down.clientX;
      // From the hidden state the drag starts at the sidebar's full width, so dragging left brings the paper back.
      const startWidth = this.paperHidden ? this.el.getBoundingClientRect().width : this.width;
      const total = this.el.parentElement?.getBoundingClientRect().width ?? Infinity;
      readerRoot().classList.add("rd-resizing");
      const move = (e: PointerEvent): void => {
        const wanted = startWidth + e.clientX - startX;
        const hide = total - wanted < PAPER_HIDE_AT;
        if (!hide) { this.width = deriveClampedNumber(wanted, MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH); }
        if (hide !== this.paperHidden) { this.paperHidden = hide; }
        this.render();
      };
      const up = (): void => {
        this.resizer.removeEventListener("pointermove", move);
        this.resizer.removeEventListener("pointerup", up);
        this.resizer.removeEventListener("pointercancel", up);
        readerRoot().classList.remove("rd-resizing");
        this.emit();
      };
      this.resizer.addEventListener("pointermove", move);
      this.resizer.addEventListener("pointerup", up);
      this.resizer.addEventListener("pointercancel", up);
    });
    this.resizer.addEventListener("dblclick", () => this.setPaperHidden(!this.paperHidden));
  }
}

/**
 * Renders the Highlights tab: the paper's highlights grouped by page, with jump, cite and delete; a row's colour dot (or a right click on the row)
 * opens the highlight's menu, as a click on it in the page does. Its header actions copy or export them as Markdown.
 */

const PREVIEW_CHARS = 140;

export class AnnotationsTab implements SidebarPanel {
  readonly el = renderElement("div", { class: "rd-panel rd-annotations", role: "tabpanel" });
  readonly actions: readonly HTMLElement[];
  private readonly list = renderElement("div", { class: "rd-ann-list" });
  private annotations: Annotation[] = [];

  /** `citeInProject` is absent in a build preview, whose highlights are not of a library paper. */
  constructor(private readonly host: HostBridge, private readonly goToPage: (page: number) => void, private readonly citeInProject?: (page: number, quote: string) => void) {
    const copyBtn = renderReaderIconButton(renderIcon("clipboard"), "Copy highlights as Markdown");
    const fileBtn = renderReaderIconButton(renderIcon("download"), "Export highlights to a Markdown file");
    attachHoverCard(copyBtn, () => ({ label: "Copy as Markdown" }));
    attachHoverCard(fileBtn, () => ({ label: "Export to a Markdown file" }));
    copyBtn.addEventListener("click", () => host.post({ command: "exportAnnotations", target: "clipboard" }));
    fileBtn.addEventListener("click", () => host.post({ command: "exportAnnotations", target: "file" }));
    this.actions = [copyBtn, fileBtn];
    this.el.append(this.list);
    this.render();
  }

  onShow(): void { /* always current */ }
  onHide(): void { /* nothing to release */ }

  /**
   * Replaces the displayed annotations and re-renders the list.
   */
  setAnnotations(annotations: Annotation[]): void {
    this.annotations = annotations;
    this.render();
  }

  private citeButton(page: number, quote: string): HTMLButtonElement {
    const button = renderReaderIconButton(renderIcon("quote"), "Cite…", "rd-btn-sm rd-ann-delete");
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const cite = this.citeInProject;
      if (!cite) { return; }
      openQuoteMenu(button, {
        label: "Copy with citation", icon: "copy",
        run: () => this.host.post({ command: "copyWithCitation", text: quote, pageNumber: page }),
      }, () => cite(page, quote), "below", { page, quote });
    });
    return button;
  }

  private render(): void {
    if (this.annotations.length === 0) {
      // The Notes tab's empty state (its rd-notes-empty styles), with the Highlights tab's icon.
      const icon = renderElement("span", { class: "rd-notes-empty-icon", html: renderIcon(TAB_META.annotations.icon), "aria-hidden": "true" });
      this.list.replaceChildren(renderElement("div", { class: "rd-empty rd-notes-empty" }, icon, renderElement("strong", {}, "No highlights yet"), renderElement("span", {}, "Select a passage in the PDF and pick a color to highlight it. Highlights are listed here by page, ready to copy or export as Markdown.")));
      return;
    }
    const sorted = [...this.annotations].sort(compareAnnotations);
    const frag = document.createDocumentFragment();
    let page = -1;
    for (const ann of sorted) {
      if (ann.pageNumber !== page) {
        page = ann.pageNumber;
        frag.append(renderElement("div", { class: "rd-ann-group" }, `Page ${page}`));
      }
      const content = ann.content ?? "";
      const preview = content.length > PREVIEW_CHARS ? `${content.slice(0, PREVIEW_CHARS)}…` : content;
      // A deleted highlight cannot be got back, so its trash asks for a second click, as a note's does.
      const del = renderConfirmDelete({
        label: "Delete annotation", confirmLabel: "Click again to delete this highlight", extraClass: "rd-ann-delete",
        hasText: () => true, remove: () => this.host.post({ command: "deleteAnnotation", id: ann.id }),
      });
      del.addEventListener("click", (e) => e.stopPropagation());
      const cite = this.citeInProject && ann.type === "highlight" && content.trim() ? this.citeButton(ann.pageNumber, content) : null;
      const menu = (): ReturnType<typeof highlightMenuEntries> => highlightMenuEntries(ann, this.host, this.citeInProject);
      const dot = renderElement("button", { class: `rd-ann-dot rd-color-${ann.color ?? "note"}`, type: "button", "aria-label": "Highlight colour and actions", title: "Colour, copy, cite or delete" });
      dot.addEventListener("click", (e) => { e.stopPropagation(); showMenu(dot, menu()); });
      const item = renderElement(
        "div",
        { class: "rd-ann-item", role: "button", tabindex: 0, title: `Go to page ${ann.pageNumber}` },
        dot,
        renderElement("span", { class: "rd-ann-text" }, preview),
        cite,
        del,
      );
      const jump = (): void => this.goToPage(ann.pageNumber);
      item.addEventListener("click", jump);
      item.addEventListener("contextmenu", (e) => { e.preventDefault(); showMenu({ x: e.clientX, y: e.clientY }, menu()); });
      item.addEventListener("keydown", (e) => { if (e.key === "Enter") { jump(); } });
      frag.append(item);
    }
    this.list.replaceChildren(frag);
  }
}
