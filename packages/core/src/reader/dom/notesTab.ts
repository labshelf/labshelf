// Lists compact PDF note previews and opens one full editor at a time, preserving edits through navigation.
import type { Annotation } from "../../model/index.js";
import { createDebouncer, type Debouncer } from "../../async/index.js";
import type { CellRunInfo, CellRunState } from "../../qmd/compute/index.js";
import { compareNotesByPlace, listBodiesBefore, ReaderCellRuns } from "./cellRuns.js";
import { barToolsOf, mountNoteBar, mountNoteTools, mountQmdEditor, QMD_VOCABULARY, type NoteTools, type QmdEditorHandle } from "../../qmd/dom/index.js";
import { type QmdViewStatePort } from "../../qmd/index.js";
import { parseAnchor, sameItemBody } from "../../qmd/item/index.js";
import { renderIcon } from "../../ui/index.js";
import { attachHoverCard, renderElement } from "../../ui/dom/index.js";
import type { ReaderNote } from "../protocol/index.js";
import { renderConfirmDelete, renderReaderIconButton } from "./elements.js";
import { NoteQuote } from "./noteQuote.js";
import type { HostBridge, ReaderContext } from "./readerSession.js";
import type { SidebarPanel } from "./sidebar.js";
import { readerNoteEditorFiles } from "./notesTabFiles.js";

const SAVE_DELAY_MS = 400;
const ITEM = QMD_VOCABULARY.item;
const ITEMS = `${ITEM}s`;
type Filter = "all" | "page" | "highlights" | "boxes" | "unanchored";
type PlacementKind = "highlight" | "point" | "box" | "none";
interface Placement { page: number | null; kind: PlacementKind; label: string; annotation?: Annotation | undefined; quote?: string | undefined }
interface ActiveNote { id: string; editor: QmdEditorHandle; bar: ReturnType<typeof mountNoteBar>; tools?: NoteTools; root: HTMLElement; latest: string; lastSent: string; save: Debouncer<[]> }
const FILTERS: ReadonlyArray<[string, string]> = [["all", "All"], ["page", "This page"], ["highlights", "Highlights"], ["boxes", "Text boxes"], ["unanchored", "Unanchored"]];
/**
 * How a notes list other than a paper's groups, filters and places its notes, as the source editor's notes of a whole project grouped by file.
 * Without one the tab groups by page and its filters are the reader's.
 */
export interface NotesLayout {
  filters: ReadonlyArray<[string, string]>;
  /** Whether `note` shows under filter value `filter`. */
  matches(filter: string, note: ReaderNote): boolean;
  /** The list order; groups are drawn where the group label changes along it. */
  order(a: ReaderNote, b: ReaderNote): number;
  /** The group header of a note; `current` marks the group of the file in view. */
  group(note: ReaderNote): { label: string; current: boolean };
  /** The open note's place button: its label and what pressing it does; without `open` the button is disabled. */
  source(note: ReaderNote): { label: string; title: string; open?: () => void };
  /** The hint under "No notes yet". */
  emptyHint: string;
}

const KIND_ICON: Partial<Record<PlacementKind, [string, string]>> = { point: ["pin", "Page note"], box: ["text-box", "Text box"] };

export class NotesTab implements SidebarPanel {
  readonly el = renderElement("div", { class: "rd-panel rd-notes", role: "tabpanel" });
  onReveal: (() => void) | null = null;
  /**
   * Called with the open note's bar when a note opens and with null when the list comes back. The bar is meant to stand in for the
   * host's own header while a note is open: the host hides its header and may move its trailing buttons to the bar's end slot.
   */
  onEditingChange: ((bar: { el: HTMLElement; end: HTMLElement } | null) => void) | null = null;
  /** Whether the note fills its host (the reader's paper hidden, the source editor's Notes panel filled): only then are its Tools offered. */
  private filled = false;
  private readonly count = renderElement("span", { class: "rd-notes-count" }, "0");
  private readonly select = renderElement("select", { class: "rd-notes-filter", "aria-label": "Show" });
  private readonly search = renderElement("input", { class: "rd-notes-search", type: "search", placeholder: `Search ${ITEMS}`, "aria-label": `Filter ${ITEMS}` });
  private readonly add = renderReaderIconButton(renderIcon("plus"), `New ${ITEM}`, "rd-btn-sm rd-notes-add");
  private readonly filters = renderElement("div", { class: "rd-notes-filters" },
    renderElement("label", { class: "rd-notes-search-field" }, renderElement("span", { class: "rd-notes-field-icon", html: renderIcon("search"), "aria-hidden": "true" }), this.search),
    renderElement("label", { class: "rd-notes-filter-field" }, this.select, renderElement("span", { class: "rd-notes-field-icon", html: renderIcon("chevron-down"), "aria-hidden": "true" })),
    this.count, this.add);
  /** In the reader's sidebar New note sits in the header; a host that mounts the tab alone keeps it at the end of the filter row. */
  readonly actions: readonly HTMLElement[] = [this.add];
  private readonly list = renderElement("div", { class: "rd-notes-list", "aria-label": "Notes" });
  private readonly pane = renderElement("div", { class: "rd-notes-editor-pane is-tools-off", hidden: true });
  private readonly status = renderElement("span", { class: "rd-note-save-status", role: "status", "aria-live": "polite" });
  private readonly source = renderElement("button", { class: "rd-note-source", type: "button" });
  private readonly quote = new NoteQuote();
  private readonly drafts = new Map<string, string>();
  private notes: readonly ReaderNote[] = [];
  private hasPaperObjects = false;
  private annotations = new Map<string, Annotation>();
  private active: ActiveNote | null = null;
  private listScroll = 0;
  /** Ids known when New note was pressed; the unanchored note that arrives outside them is opened. */
  private pendingNew: Set<string> | null = null;
  /** Runs this surface's note cells; readerUi routes the host's cellPreview to it. */
  readonly runs: ReaderCellRuns;

  constructor(private readonly host: HostBridge, private readonly goToPage: (page: number) => void, private readonly currentPage: () => number, eventBus: Pick<ReaderContext["eventBus"], "on"> | undefined, private readonly viewState?: QmdViewStatePort, private readonly paperId = "", private readonly layout?: NotesLayout) {
    this.runs = new ReaderCellRuns(host);
    for (const [value, label] of layout?.filters ?? FILTERS) { this.select.append(renderElement("option", { value }, label)); }
    this.el.append(this.filters, this.list, this.pane);
    attachHoverCard(this.add, () => ({ label: `New ${ITEM}` }));
    this.add.addEventListener("click", () => this.createUnanchored());
    this.select.addEventListener("change", () => this.renderList());
    this.search.addEventListener("input", () => this.renderList());
    this.list.addEventListener("scroll", () => { if (!this.list.hidden) { this.listScroll = this.list.scrollTop; } }, { passive: true });
    eventBus?.on("pagechanging", () => { if (this.select.value === "page") { this.renderList(); } });
    this.source.addEventListener("click", () => {
      const note = this.layout && this.notes.find((item) => item.id === this.active?.id);
      if (note) { this.layout?.source(note).open?.(); } else if (Number(this.source.dataset["page"])) { this.goToPage(Number(this.source.dataset["page"])); }
    });
    this.renderList();
  }

  onShow(): void { this.renderList(); }

  /** Offers the open note's Tools only while the note fills its host; the column keeps its open state while it is hidden. */
  setFilled(filled: boolean): void {
    if (filled === this.filled) { return; }
    this.filled = filled;
    this.pane.classList.toggle("is-tools-off", !filled);
    this.active?.bar.refresh();
  }
  onHide(): void { this.flush(); }

  setAnnotations(annotations: readonly Annotation[]): void {
    this.annotations = new Map(annotations.map((item) => [item.id, item]));
    this.renderList();
    this.renderContext();
  }

  show(notes: readonly ReaderNote[]): void {
    this.active?.editor.flush();
    this.notes = notes;
    for (const [id, body] of this.drafts) {
      const note = notes.find((item) => item.id === id);
      if (!note || sameItemBody(note.body, body)) { this.drafts.delete(id); }
    }
    const active = this.active;
    const stored = notes.find((item) => item.id === active?.id);
    if (active && !stored) { this.closeEditor(false); }
    if (active && stored) {
      if (!this.drafts.has(active.id) && !sameItemBody(active.latest, stored.body)) {
        active.latest = stored.body;
        active.lastSent = stored.body;
        active.editor.setBody(stored.body);
      }
      this.status.textContent = this.drafts.has(active.id) ? "Saving…" : "Saved";
    }
    this.renderList();
    this.renderContext();
    const known = this.pendingNew;
    const added = known && notes.find((item) => item.anchor === "" && !known.has(item.id));
    if (added) { this.pendingNew = null; this.reveal(added.id); }
  }

  /** Adds a note anchored to nothing and opens it once the host has stored it. */
  private createUnanchored(): void {
    this.pendingNew = new Set(this.notes.map((item) => item.id));
    this.host.post({ command: "addNote", anchor: "", body: "" });
  }

  setCanRunCells(canRun: boolean): void {
    if (!this.runs.setCanRun(canRun)) { return; }
    const id = this.active?.id;
    this.closeEditor();
    if (id) { this.reveal(id); }
  }

  /** Whether the host has a paper-object port; an open note is remounted so its editor gains or loses From paper…. */
  setPaperObjects(available: boolean): void {
    if (this.hasPaperObjects === available) { return; }
    this.hasPaperObjects = available;
    const id = this.active?.id;
    if (!id) { return; }
    this.closeEditor();
    this.reveal(id);
  }

  showCellState(requestId: string, state: CellRunState, info?: CellRunInfo): void { this.runs.show(requestId, state, info); }


  /** The bodies (drafts where there are any) of the notes listed before note `id`, in the order the list shows them. */
  private bodiesBefore(id: string): string[] {
    return listBodiesBefore(this.notes, this.drafts, id, this.order());
  }

  /** Opens the selected note; pending edits are sent before another editor is mounted. */
  reveal(id: string, body?: string): void {
    if (this.active?.id === id && body === undefined) { this.onReveal?.(); this.active.editor.focus(); return; }
    if (!this.list.hidden) { this.listScroll = this.list.scrollTop; }
    this.closeEditor();
    const note = this.notes.find((item) => item.id === id);
    if (!note) { return; }
    if (body !== undefined && !sameItemBody(body, note.body)) { this.drafts.set(id, body); }
    const latest = this.drafts.get(id) ?? note.body;
    const root = renderElement("div", { class: "rd-note-editor" });
    const back = renderReaderIconButton(renderIcon("arrow-left"), "All notes", "rd-btn-sm rd-notes-back");
    back.addEventListener("click", () => this.closeEditor());
    this.quote.reset();
    // The nav is the notes file's bar (mountNoteFile) with the back button in front; the note's place leads the content under it.
    const nav = renderElement("div", { class: "rd-notes-editor-nav" });
    const navEnd = renderElement("div", { class: "rd-notes-editor-nav-end" });
    // The note (its bar over its own scroll) and the Tools column beside it (over it in a narrow panel), as a notes file's card and Tools card.
    const scroll = renderElement("div", { class: "rd-notes-editor-scroll" }, renderElement("div", { class: "rd-note-place" }, this.source), this.quote.el, root);
    this.pane.replaceChildren(renderElement("div", { class: "rd-notes-editor-main" }, nav, scroll));
    const save = createDebouncer(() => this.send(active), SAVE_DELAY_MS);
    // The bar is mounted before the editor that takes its actions: it sees no editor until `built` is set, and refresh() then syncs the outline.
    let built: ActiveNote | undefined;
    let tools: NoteTools | undefined;
    const ports = {
      editors: () => (built ? [{ itemId: id, handle: built.editor }] : []),
      flush: () => this.flush(),
      restart: (language: string) => this.runs.restart(id, language),
      canRun: () => this.runs.canRun,
    };
    const bar = mountNoteBar(nav, { ...ports, tools: { ...barToolsOf(() => tools), available: () => this.filled }, compact: true, start: back, end: navEnd });
    const { onRunCell, ...restart } = this.runs.option(id, root, { earlier: () => this.bodiesBefore(id), own: () => active.latest });
    const active: ActiveNote = { id, root, bar, latest, lastSent: latest, save, editor: mountQmdEditor(root, {
      body: latest,
      onChange: (next) => { active.latest = next; this.drafts.set(id, next); this.status.textContent = "Saving…"; save.call(); },
      // The save status sits small under the text, beside the Insert button.
      status: this.status,
      noteActions: bar.actionsFor(id),
      gutter: {},
      ...readerNoteEditorFiles(this.host, { paperId: this.paperId, hasPaperObjects: this.hasPaperObjects }, id, () => this.notes, this.drafts),
      ...(this.viewState ? { viewState: { port: this.viewState, key: `${this.paperId}\n${id}` } } : {}),
      ...restart,
      // A normal run sends the pending draft first, so a run that ends before the save keeps its stored output.
      ...(onRunCell ? { onRunCell: (label, code, language, params, preview) => { if (!preview) { save.flush(); } onRunCell(label, code, language, params, preview); } } : {}),
    }) };
    built = active;
    // The column reads the editor's saved Tools state, so it is mounted once the editor is; the reader's host lists no variables.
    active.tools = tools = mountNoteTools(this.pane, { ...ports, runs: bar.runs, onToggle: () => bar.refresh() });
    bar.refresh();
    this.active = active;
    this.status.textContent = this.drafts.has(id) ? "Saving…" : "Saved";
    this.filters.hidden = this.list.hidden = true;
    this.pane.hidden = false;
    this.el.classList.add("rd-notes-editing");
    this.onEditingChange?.({ el: nav, end: navEnd });
    this.renderContext();
    this.onReveal?.();
    active.editor.focus();
  }

  private order(): (a: ReaderNote, b: ReaderNote) => number {
    const layout = this.layout;
    return layout ? (a, b) => layout.order(a, b) : compareNotesByPlace(this.annotations);
  }

  /** Redraws the list and the open note's place, keeping what is typed; the source editor calls it when the file in view changes. */
  refresh(): void { this.renderList(); this.renderContext(); }

  private flush(): void { this.active?.editor.flush(); this.active?.save.flush(); }

  private closeEditor(save = true): void {
    const id = this.active?.id;
    if (this.active) { this.el.classList.remove("rd-notes-editing"); this.onEditingChange?.(null); }
    if (save) { this.flush(); }
    this.active?.save.cancel();
    this.active?.editor.destroy();
    this.active?.tools?.destroy();
    this.active?.bar.destroy();
    this.active = null;
    this.quote.disconnect();
    this.pane.replaceChildren();
    this.pane.hidden = true;
    this.filters.hidden = this.list.hidden = false;
    this.renderList();
    if (save && id) { this.list.querySelectorAll<HTMLButtonElement>(".rd-note-preview").forEach((button) => { if (button.dataset["noteId"] === id) { button.focus({ preventScroll: true }); } }); }
  }

  private send(active: ActiveNote): void {
    if (sameItemBody(active.latest, active.lastSent)) { return; }
    active.lastSent = active.latest;
    this.host.post({ command: "editNote", id: active.id, body: active.latest });
  }

  private place(note: ReaderNote): Placement {
    const anchor = parseAnchor(note.anchor);
    if (anchor.kind === "highlight") {
      const annotation = this.annotations.get(anchor.annotationId);
      return { page: annotation?.pageNumber ?? null, kind: "highlight", label: annotation ? "Highlight" : "Highlight not found", annotation, quote: annotation?.content };
    }
    if (anchor.kind === "point" || anchor.kind === "box") { return { page: anchor.page, kind: anchor.kind, label: anchor.kind === "point" ? "Page note" : "Text box" }; }
    return { page: null, kind: "none", label: "Unanchored", quote: anchor.kind === "quote" ? anchor.quote : undefined };
  }

  private matches(note: ReaderNote): boolean {
    const placement = this.place(note);
    const query = this.search.value.trim().toLowerCase();
    if (query && !(this.drafts.get(note.id) ?? note.body).toLowerCase().includes(query)) { return false; }
    if (this.layout) { return this.layout.matches(this.select.value, note); }
    switch (this.select.value as Filter) {
      case "page": return placement.page === this.currentPage();
      case "highlights": return placement.kind === "highlight";
      case "boxes": return placement.kind === "box";
      case "unanchored": return placement.page === null;
      default: return true;
    }
  }

  private renderList(): void {
    const focused = this.list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset["noteId"] : undefined;
    const visible = this.notes.filter((note) => this.matches(note)).sort(this.order());
    const filtered = visible.length !== this.notes.length;
    this.count.textContent = filtered ? `${visible.length}/${this.notes.length}` : String(this.notes.length);
    this.count.title = filtered ? `${visible.length} of ${this.notes.length} ${ITEMS} shown` : `${this.notes.length} ${this.notes.length === 1 ? ITEM : ITEMS}`;
    const children: HTMLElement[] = [];
    let previous = "";
    for (const note of visible) {
      const placement = this.place(note);
      const { label: group, current } = this.layout?.group(note) ?? { label: placement.page === null ? "Unanchored" : `Page ${placement.page}`, current: false };
      if (group !== previous) { children.push(renderElement("div", { class: `rd-notes-group${current ? " rd-notes-group-current" : ""}` }, group)); previous = group; }
      children.push(this.preview(note, placement));
    }
    if (!children.length) { children.push(this.renderEmpty()); }
    this.list.replaceChildren(...children);
    this.list.scrollTop = this.listScroll;
    if (focused) { this.list.querySelectorAll<HTMLElement>(".rd-note-preview").forEach((button) => { if (button.dataset["noteId"] === focused) { button.focus({ preventScroll: true }); } }); }
  }

  private renderEmpty(): HTMLElement {
    const icon = renderElement("span", { class: "rd-notes-empty-icon", html: renderIcon("note"), "aria-hidden": "true" });
    if (!this.notes.length) {
      return renderElement("div", { class: "rd-empty rd-notes-empty" }, icon, renderElement("strong", {}, "No notes yet"), renderElement("span", {}, this.layout?.emptyHint ?? "Select a passage and add a note, use Add note in the toolbar to pin one to a page, or + for a note on the whole paper."));
    }
    const clear = renderElement("button", { class: "rd-notes-clear", type: "button" }, "Show all notes");
    clear.addEventListener("click", () => { this.search.value = ""; this.select.value = "all"; this.renderList(); this.search.focus(); });
    return renderElement("div", { class: "rd-empty rd-notes-empty" }, icon, renderElement("strong", {}, "No matching notes"), clear);
  }

  private preview(note: ReaderNote, placement: Placement): HTMLElement {
    const { title, body } = derivePreview(this.drafts.get(note.id) ?? note.body);
    const kind = KIND_ICON[placement.kind];
    const accent = placement.annotation ? `rd-color-${placement.annotation.color ?? "note"}` : "";
    const button = renderElement("button", { class: "rd-note-preview", type: "button", "data-note-id": note.id },
      renderElement("span", { class: `rd-note-accent ${accent}`.trim(), "aria-hidden": "true" }),
      renderElement("span", { class: "rd-note-preview-text" },
        placement.quote ? renderElement("span", { class: "rd-note-preview-quote" }, placement.quote) : null,
        renderElement("span", { class: "rd-note-preview-head" },
          renderElement("span", { class: "rd-note-preview-title" }, title || "Empty note"),
          kind ? renderElement("span", { class: "rd-note-preview-kind", role: "img", "aria-label": kind[1], title: kind[1], html: renderIcon(kind[0] as Parameters<typeof renderIcon>[0]) }) : null),
        body ? renderElement("span", { class: "rd-note-preview-body" }, body) : (title ? null : renderElement("span", { class: "rd-note-preview-body" }, "Start writing…"))));
    button.addEventListener("click", () => this.reveal(note.id));
    return renderElement("div", { class: "rd-note-row" }, button, this.renderDelete(note));
  }

  /** A quiet trash icon shown on hover; a note with text asks for a second click before it is deleted. */
  private renderDelete(note: ReaderNote): HTMLElement {
    return renderConfirmDelete({
      label: `Delete ${ITEM}`, confirmLabel: `Click again to delete this ${ITEM}`, extraClass: "rd-note-delete",
      hasText: () => Boolean((this.drafts.get(note.id) ?? note.body).trim()),
      remove: () => { this.drafts.delete(note.id); this.host.post({ command: "removeNote", id: note.id }); },
    });
  }

  private renderContext(): void {
    const note = this.notes.find((item) => item.id === this.active?.id);
    if (!note) { return; }
    if (this.layout) {
      const { label, title, open } = this.layout.source(note);
      this.source.replaceChildren(renderElement("span", { class: "rd-note-source-label" }, label));
      this.source.disabled = open === undefined;
      this.source.title = title;
      // A comment shows the passage it is on, as a highlight's note shows its highlight.
      this.quote.render(this.place(note).quote, undefined);
      return;
    }
    const placement = this.place(note);
    this.source.replaceChildren(renderElement("span", { class: "rd-note-source-label" }, placement.page === null ? placement.label : `Page ${placement.page}`));
    this.source.disabled = placement.page === null;
    this.source.dataset["page"] = String(placement.page ?? "");
    this.source.title = placement.page === null ? placement.label : `Go to page ${placement.page}`;
    this.quote.render(placement.quote, placement.annotation ? placement.annotation.color ?? "note" : undefined);
  }
}

const TEX_SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ",
  pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ",
  Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω", cdot: "·", times: "×", pm: "±", le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠",
  approx: "≈", sim: "~", infty: "∞", sum: "Σ", prod: "Π", int: "∫", partial: "∂", nabla: "∇", to: "→", rightarrow: "→", leftarrow: "←", in: "∈",
  ldots: "…", cdots: "…", quad: " ", qquad: " ", left: "", right: "",
};

/** Reads TeX as plain text for a one-line preview: common commands become symbols and grouping braces are dropped. */
function formatTexPlain(tex: string): string {
  let text = tex.replace(/\\(?:operatorname|mathrm|mathbf|mathit|mathcal|mathbb|text|textbf|textit)\s*\{([^{}]*)\}/g, "$1");
  for (let i = 0; i < 3; i += 1) {
    text = text.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "($1)/($2)").replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, inner: string) => /^\w+$/.test(inner) ? `√${inner}` : `√(${inner})`);
  }
  text = text.replace(/\\([a-zA-Z]+)/g, (_, name: string) => TEX_SYMBOLS[name] ?? name).replace(/\\[,;:! ]/g, " ").replace(/[{}]/g, "");
  return text.replace(/\s+/g, " ").trim();
}

/** Reads inline Markdown as plain text: math loses its delimiters, links keep their text and emphasis marks go. */
function formatInlinePlain(line: string): string {
  return line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\$([^$]+)\$/g, (_, tex: string) => formatTexPlain(tex))
    .replace(/(\*\*|__|\*|`)/g, "")
    .replace(/\s+/g, " ").trim();
}

/** Derives a list preview from a note body: the first readable line is the title, the rest the body. Code and equations count as text. */
function derivePreview(body: string): { title: string; body: string } {
  const lines: string[] = [];
  let first: "text" | "code" | "math" | null = null;
  let fence: string | null = null;
  let math = false;
  let skipDiv = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (skipDiv) { if (/^:::\s*$/.test(line) && fence === null) { skipDiv = false; } else if (/^(`{3,}|~{3,})/.test(line)) { fence = fence ? null : line; } continue; }
    if (fence !== null) {
      if (line.startsWith(fence.slice(0, 3)) && /^(`{3,}|~{3,})\s*$/.test(line)) { fence = null; continue; }
      if (line && !line.startsWith("#|")) { lines.push(line.replace(/\s+/g, " ")); }
      continue;
    }
    if (/^(`{3,}|~{3,})/.test(line)) { fence = line; first ??= "code"; continue; }
    if (/^:::.*labshelf-output/.test(line)) { skipDiv = true; continue; }
    if (/^:::/.test(line)) { continue; }
    if (line.startsWith("$$")) {
      first ??= "math";
      const single = /^\$\$(.+)\$\$$/.exec(line);
      if (single) { lines.push(formatTexPlain(single[1]!)); continue; }
      math = !math;
      const rest = line.replace(/\$\$/g, "").trim();
      if (rest) { lines.push(formatTexPlain(rest)); }
      continue;
    }
    if (math) {
      const end = line.endsWith("$$");
      const tex = formatTexPlain(line.replace(/\$\$$/, ""));
      if (tex) { lines.push(tex); }
      if (end) { math = false; }
      continue;
    }
    const text = formatInlinePlain(line.replace(/^(#{1,6}\s+|>\s*|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/, ""));
    if (text) { first ??= "text"; lines.push(text); }
  }
  const fallback = first === "code" ? "Code note" : first === "math" ? "Equation note" : "";
  return { title: lines[0] ?? fallback, body: lines.slice(1).join(" ") };
}
