// The Tools column of a notes file (plan note-tools D4 to D6): a card beside the items with a resizer and the tabs Run, Outline, Insert, Cell and
// Variables (Variables only when the host lists variables). It acts on the editor that last held the focus, else the first, keeps its open state, tab
// and width in the first editor's view state, and tells the shown tab when a run of the note ended or a session restarted.
import type { CellLanguage, VariablesResult } from "../../compute/index.js";
import { NOTE_TOOLS_TABS, type NoteToolsTab } from "../../noteViewState.js";
import { headButton, renderElement } from "../../../ui/dom/index.js";
import { mountPageTabs } from "../../../ui/dom/widgets/index.js";
import type { NoteBarEditor, NoteBarRuns, NoteBarTools } from "../noteBar.js";
import { holdsFocus } from "../problemNav.js";
import { CELL_END_EVENT } from "../cellRunStatus.js";
import { mountCellTab, mountInsertTab, mountOutlineTab } from "./editorTabs.js";
import { mountRunTab } from "./runTab.js";
import { mountVariablesTab } from "./variablesTab.js";

const DEFAULT_TOOLS_WIDTH = 300;
const MIN_TOOLS_WIDTH = 220;
const MIN_NOTE_WIDTH = 320;
const TAB_LABELS: Readonly<Record<NoteToolsTab, string>> = { run: "Run", outline: "Outline", insert: "Insert", cell: "Cell", variables: "Variables" };

export interface NoteToolsOptions {
  editors(): readonly NoteBarEditor[];
  runs: NoteBarRuns;
  flush(): Promise<void> | void;
  restart(language: string): Promise<void>;
  canRun(): boolean;
  /** The host's variables listing; without it the column has no Variables tab. */
  variables?(language: CellLanguage): Promise<VariablesResult>;
  /** Called when the column opens or closes from inside (its close button), so the bar's Tools toggle follows. */
  onToggle?(open: boolean): void;
}

/** What a tab reads: the note's editors, the active one, the runs and the host's run ports. */
export interface ToolsContext extends NoteToolsOptions { active(): NoteBarEditor | undefined }

/** A mounted tab: refresh() re-reads the editors, sessionsChanged() follows a run of the note that ended or a restart, destroy() empties the panel. */
export interface ToolsTabView { refresh(): void; sessionsChanged?(): void; destroy(): void }

export interface NoteTools {
  readonly el: HTMLElement;
  isOpen(): boolean;
  toggle(): void;
  /** Opens the column, on `tab` when given. */
  open(tab?: NoteToolsTab): void;
  readonly tab: NoteToolsTab;
  /** Re-reads the editors (after they were mounted again) and the shown tab. */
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

/** The bar's Tools toggle over the column `tools()` returns once mounted: the menu's Outline opens its Outline tab, checked while that tab shows. */
export function barToolsOf(tools: () => NoteTools | undefined): NoteBarTools {
  return {
    isOpen: () => tools()?.isOpen() ?? false,
    toggle: () => tools()?.toggle(),
    openOutline: () => tools()?.open("outline"),
    outlineShown: () => tools()?.isOpen() === true && tools()?.tab === "outline",
  };
}

let columns = 0;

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

/** The column over `options`; the shown tab's view is the only one mounted, so a hidden tab never reads or lists anything. */
class NoteToolsColumn implements NoteTools {
  readonly el = renderElement("aside", { class: "qmd-note-tools-column", "aria-label": "Note tools" });
  private readonly panel = renderElement("div", { class: "qmd-note-tools-panel", id: `qmd-note-tools-${++columns}` });
  private readonly tabs: NoteToolsTab[];
  private readonly mounts: Record<NoteToolsTab, (target: HTMLElement) => ToolsTabView>;
  private readonly pageTabs: ReturnType<typeof mountPageTabs>;
  private readonly resizer: HTMLElement;
  private readonly stops: (() => void)[] = [];
  private open_ = false;
  private tab_: NoteToolsTab = "run";
  private width = 0;
  private activeId: string | undefined;
  private view: ToolsTabView | null = null;
  private first: NoteBarEditor["handle"] | undefined;
  private unsubscribe: (() => void)[] = [];

  constructor(container: HTMLElement, private readonly options: NoteToolsOptions) {
    this.tabs = NOTE_TOOLS_TABS.filter((tab) => tab !== "variables" || options.variables !== undefined);
    this.mounts = this.tabMounts();
    this.pageTabs = mountPageTabs(this.panel, {
      label: "Note tools", tabs: this.tabs.map((id) => ({ id, label: TAB_LABELS[id] })), selected: this.tab_,
      onSelect: (id) => { this.tab_ = id as NoteToolsTab; this.save(); this.show(); },
    });
    this.resizer = attachResizer(this.el, container, (next, done) => {
      this.width = next === DEFAULT_TOOLS_WIDTH ? 0 : next;
      this.layout();
      if (done) this.save();
    });
    // The head is the LaTeX editor's Notes panel head: the editor's ground, the title and a close button at the end.
    const close = headButton("ls-icon-btn qmd-note-tools-close", "Close tools", "x", () => { this.open_ = false; this.save(); this.show(); options.onToggle?.(false); });
    close.addEventListener("mousedown", (event) => event.preventDefault());
    const head = renderElement("div", { class: "qmd-note-tools-head" }, renderElement("span", { class: "qmd-note-tools-title" }, "Tools"), close);
    this.el.append(head, this.pageTabs.el, this.panel);
    container.append(this.resizer, this.el);
    const doc = container.ownerDocument;
    const onFocus = (): void => this.focused();
    doc.addEventListener("focusin", onFocus);
    this.stops.push(() => doc.removeEventListener("focusin", onFocus), watchRunEnds(container, options.runs, () => this.view?.sessionsChanged?.()));
    this.load();
    this.show();
  }

  get tab(): NoteToolsTab { return this.tab_; }
  isOpen(): boolean { return this.open_; }
  toggle(): void { this.open_ = !this.open_; this.save(); this.show(); }
  open(next?: NoteToolsTab): void {
    this.open_ = true;
    if (next && this.tabs.includes(next)) this.tab_ = next;
    this.save();
    this.show();
  }
  refresh(): void {
    const before = this.first;
    this.load();
    if (this.first !== before) this.show();
    else { this.subscribe(); this.view?.refresh(); }
  }
  destroy(): void {
    for (const stop of [...this.stops, ...this.unsubscribe]) stop();
    this.view?.destroy();
    this.resizer.remove();
    this.el.remove();
  }

  /** What each tab mounts; the tabs read the active editor, and a restart from a tab tells the shown tab. */
  private tabMounts(): Record<NoteToolsTab, (target: HTMLElement) => ToolsTabView> {
    const { options } = this;
    const ctx: ToolsContext = {
      ...options,
      restart: async (language) => { await options.restart(language); this.view?.sessionsChanged?.(); },
      active: () => options.editors().find((editor) => editor.itemId === this.activeId) ?? options.editors()[0],
    };
    const { variables } = options;
    return {
      run: (target) => mountRunTab(target, ctx), outline: (target) => mountOutlineTab(target, ctx), insert: (target) => mountInsertTab(target, ctx),
      cell: (target) => mountCellTab(target, ctx),
      // Without the host's port the Variables tab is never listed, so it never mounts.
      variables: (target) => (variables ? mountVariablesTab(target, ctx, variables) : mountRunTab(target, ctx)),
    };
  }
  private save(): void {
    this.options.editors()[0]?.handle.setToolsState({ tools: this.open_, toolsTab: this.tab_, toolsWidth: this.width });
  }
  private layout(): void {
    this.el.style.width = `${this.width || DEFAULT_TOOLS_WIDTH}px`;
  }
  /** Follows the editors' changes and the runs while open. */
  private subscribe(): void {
    for (const stop of this.unsubscribe) stop();
    const refresh = (): void => this.view?.refresh();
    this.unsubscribe = this.open_ ? [this.options.runs.onChange(refresh), ...this.options.editors().map(({ handle }) => handle.onToolsChange(refresh))] : [];
  }
  private show(): void {
    this.el.hidden = !this.open_;
    this.resizer.hidden = !this.open_;
    this.layout();
    this.view?.destroy();
    this.view = null;
    if (this.open_) {
      this.pageTabs.select(this.tab_);
      this.view = this.mounts[this.tab_](this.panel);
    }
    this.subscribe();
  }
  /** Reads the first editor's saved state when the first editor is a new one. */
  private load(): void {
    const handle = this.options.editors()[0]?.handle;
    if (!handle || handle === this.first) return;
    this.first = handle;
    const saved = handle.toolsState();
    this.open_ = saved.tools;
    this.tab_ = this.tabs.includes(saved.toolsTab) ? saved.toolsTab : "run";
    this.width = saved.toolsWidth;
  }
  /** Makes the editor that took the focus the active one. */
  private focused(): void {
    const focused = this.options.editors().find((editor) => holdsFocus(editor.handle));
    if (!focused || focused.itemId === this.activeId) return;
    this.activeId = focused.itemId;
    this.view?.refresh();
  }
}

/** Appends the resizer and the Tools column to `container` (the row beside the note's items), open as the first editor saved it. */
export function mountNoteTools(container: HTMLElement, options: NoteToolsOptions): NoteTools {
  return new NoteToolsColumn(container, options);
}
