// The Tools column of a notes file (plan note-tools D4 to D6): a card beside the items with a resizer, its head and one scrolling body of three
// sections, Sessions (with each runnable language's variables), Problems (only while there is one) and Outline. It keeps its open state and width in
// the first editor's view state, and asks the sessions again when a run of the note ended or a session restarted.
import type { CellLanguage, VariablesResult } from "../../compute/index.js";
import { headButton, renderElement } from "../../../ui/dom/index.js";
import type { NoteBarEditor, NoteBarRuns, NoteBarTools } from "../noteBar.js";
import { CELL_END_EVENT } from "../cellRunStatus.js";
import { outlineSection, problemsSection } from "./sections.js";
import { sessionsSection } from "./sessions.js";

const DEFAULT_TOOLS_WIDTH = 300;
const MIN_TOOLS_WIDTH = 220;
const MIN_NOTE_WIDTH = 320;

export interface NoteToolsOptions {
  editors(): readonly NoteBarEditor[];
  runs: NoteBarRuns;
  flush(): Promise<void> | void;
  restart(language: string): Promise<void>;
  canRun(): boolean;
  /** The host's variables listing; without it the sessions show no Ready / Not started and no variables. */
  variables?(language: CellLanguage): Promise<VariablesResult>;
  /** Called when the column opens or closes from inside (its close button), so the bar's Tools toggle follows. */
  onToggle?(open: boolean): void;
}

export interface NoteTools {
  readonly el: HTMLElement;
  isOpen(): boolean;
  toggle(): void;
  open(): void;
  /** Opens the column and scrolls its Outline section into view. */
  openOutline(): void;
  /** Re-reads the editors (after they were mounted again) and the sections. */
  refresh(): void;
  destroy(): void;
}

/** A dragged width: at least 220 px, and the note keeps 320 px of a container whose width is known. */
export function clampToolsWidth(width: number, containerWidth: number): number {
  const max = containerWidth > 0 ? containerWidth - MIN_NOTE_WIDTH : Number.POSITIVE_INFINITY;
  return Math.round(Math.min(Math.max(width, MIN_TOOLS_WIDTH), max));
}

/** The column's resizer: dragging it sets the width (the column is on the right, so leftwards widens it); a double-click goes back to the default. */
function attachResizer(el: HTMLElement, container: HTMLElement, setWidth: (width: number, done: boolean) => void): HTMLElement {
  const resizer = renderElement("div", { class: "qmd-note-tools-resizer", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize tools" });
  resizer.addEventListener("pointerdown", (down) => {
    down.preventDefault();
    if ("pointerId" in down) resizer.setPointerCapture?.(down.pointerId);
    const right = el.getBoundingClientRect().right;
    const widthAt = (event: MouseEvent): number => clampToolsWidth(right - event.clientX, container.clientWidth);
    const move = (event: MouseEvent): void => setWidth(widthAt(event), false);
    const up = (event: MouseEvent): void => {
      resizer.removeEventListener("pointermove", move);
      resizer.removeEventListener("pointerup", up);
      container.classList.remove("is-resizing-tools");
      setWidth(widthAt(event), true);
    };
    container.classList.add("is-resizing-tools");
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up);
  });
  resizer.addEventListener("dblclick", () => setWidth(0, true));
  return resizer;
}

/** The bar's Tools toggle over the column `tools()` returns once mounted: the menu's Outline opens the column on its Outline section, checked while it is open. */
export function barToolsOf(tools: () => NoteTools | undefined): NoteBarTools {
  return {
    isOpen: () => tools()?.isOpen() ?? false,
    toggle: () => tools()?.toggle(),
    openOutline: () => tools()?.openOutline(),
    outlineShown: () => tools()?.isOpen() ?? false,
  };
}

/** Calls `onEnd` when a run of the note ends: a run of several cells when the runs stop running, a single cell's on its end event, which does not
 * bubble, so it is caught in the capture phase on `container` (a cell end within a run of several is left to the runs). @returns what stops it. */
function watchRunEnds(container: HTMLElement, runs: NoteBarRuns, onEnd: () => void): () => void {
  let wasRunning = runs.running;
  const stopRuns = runs.onChange(() => {
    const ended = wasRunning && !runs.running;
    wasRunning = runs.running;
    if (ended) onEnd();
  });
  const onCellEnd = (): void => { if (!runs.running) onEnd(); };
  container.addEventListener(CELL_END_EVENT, onCellEnd, true);
  return () => { stopRuns(); container.removeEventListener(CELL_END_EVENT, onCellEnd, true); };
}

/** The mounted sections of an open column. */
interface Body { refresh(): void; sessionsChanged(): void; outline: HTMLElement; destroy(): void }

/** Mounts the three sections into `panel`; the sessions probe at once. `collapsed` is the column's set of sessions whose variables are hidden. */
function mountBody(panel: HTMLElement, ctx: NoteToolsOptions, collapsed: Set<string>): Body {
  const sessions = sessionsSection(ctx, collapsed);
  const problems = problemsSection(ctx.editors);
  const outline = outlineSection(ctx.editors);
  panel.append(sessions.el, outline.el);
  const refresh = (): void => { sessions.render(); problems.render(outline.el); };
  refresh();
  sessions.probe();
  return {
    refresh: () => { refresh(); outline.refresh(); },
    sessionsChanged: sessions.probe,
    outline: outline.el,
    destroy: () => { sessions.stop(); outline.destroy(); panel.replaceChildren(); },
  };
}

/** The column over `options`; its sections are mounted only while it is open, so a closed column never reads or lists anything. */
class NoteToolsColumn implements NoteTools {
  readonly el = renderElement("aside", { class: "qmd-note-tools-column", "aria-label": "Note tools" });
  private readonly panel = renderElement("div", { class: "qmd-note-tools-panel" });
  private readonly resizer: HTMLElement;
  private readonly stops: (() => void)[] = [];
  /** The sessions whose variables were folded away, kept while the column lives. */
  private readonly collapsed = new Set<string>();
  private readonly ctx: NoteToolsOptions;
  private open_ = false;
  private width = 0;
  private body: Body | null = null;
  private first: NoteBarEditor["handle"] | undefined;
  private unsubscribe: (() => void)[] = [];

  constructor(container: HTMLElement, private readonly options: NoteToolsOptions) {
    // A restart from a session row asks the sessions again once it is done.
    this.ctx = { ...options, restart: async (language) => { await options.restart(language); this.body?.sessionsChanged(); } };
    this.resizer = attachResizer(this.el, container, (next, done) => {
      this.width = next === DEFAULT_TOOLS_WIDTH ? 0 : next;
      this.layout();
      if (done) this.save();
    });
    // The head is the LaTeX editor's Notes panel head: the editor's ground, the title and a close button at the end.
    const close = headButton("ls-icon-btn qmd-note-tools-close", "Close tools", "x", () => { this.open_ = false; this.save(); this.show(); options.onToggle?.(false); });
    close.addEventListener("mousedown", (event) => event.preventDefault());
    const head = renderElement("div", { class: "qmd-note-tools-head" }, renderElement("span", { class: "qmd-note-tools-title" }, "Tools"), close);
    this.el.append(head, this.panel);
    container.append(this.resizer, this.el);
    this.stops.push(watchRunEnds(container, options.runs, () => this.body?.sessionsChanged()));
    this.load();
    this.show();
  }

  isOpen(): boolean { return this.open_; }
  toggle(): void { this.open_ = !this.open_; this.save(); this.show(); }
  open(): void {
    if (this.open_) return;
    this.open_ = true;
    this.save();
    this.show();
  }
  openOutline(): void {
    this.open();
    const outline = this.body?.outline;
    if (outline) this.panel.scrollTop += outline.getBoundingClientRect().top - this.panel.getBoundingClientRect().top;
  }
  refresh(): void {
    const before = this.first;
    this.load();
    if (this.first !== before) this.show();
    else { this.subscribe(); this.body?.refresh(); }
  }
  destroy(): void {
    for (const stop of [...this.stops, ...this.unsubscribe]) stop();
    this.body?.destroy();
    this.resizer.remove();
    this.el.remove();
  }

  private save(): void {
    this.options.editors()[0]?.handle.setToolsState({ tools: this.open_, toolsWidth: this.width });
  }
  private layout(): void {
    this.el.style.width = `${this.width || DEFAULT_TOOLS_WIDTH}px`;
  }
  /** Follows the editors' changes and the runs while open. */
  private subscribe(): void {
    for (const stop of this.unsubscribe) stop();
    const refresh = (): void => this.body?.refresh();
    this.unsubscribe = this.open_ ? [this.options.runs.onChange(refresh), ...this.options.editors().map(({ handle }) => handle.onToolsChange(refresh))] : [];
  }
  private show(): void {
    this.el.hidden = !this.open_;
    this.resizer.hidden = !this.open_;
    this.layout();
    this.body?.destroy();
    this.body = this.open_ ? mountBody(this.panel, this.ctx, this.collapsed) : null;
    this.subscribe();
  }
  /** Reads the first editor's saved state when the first editor is a new one. */
  private load(): void {
    const handle = this.options.editors()[0]?.handle;
    if (!handle || handle === this.first) return;
    this.first = handle;
    const saved = handle.toolsState();
    this.open_ = saved.tools;
    this.width = saved.toolsWidth;
  }
}

/** Appends the resizer and the Tools column to `container` (the row beside the note's items), open as the first editor saved it. */
export function mountNoteTools(container: HTMLElement, options: NoteToolsOptions): NoteTools {
  return new NoteToolsColumn(container, options);
}
