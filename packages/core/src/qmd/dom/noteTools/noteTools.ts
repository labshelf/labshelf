// The Tools column of a notes file (plan note-tools D4, D5): a card beside the items with a resizer and a head holding the title, a Format | Console
// switch and a close button. Format (formatTab.ts) tidies and shapes the note: its style, a review with fixes, its structure, boxes to add. Console
// (console.ts) is a workbench over the note's own sessions. The column keeps its open state, width, tab and the note's style in the first editor's
// view state, follows the editor that last held the focus (a new cell or box goes there), and asks the sessions again when a run of the note ended.
import { toCellLanguage, type CellLanguage, type VariablesResult } from "../../compute/index.js";
import { headButton, renderElement } from "../../../ui/dom/index.js";
import type { NoteBarEditor, NoteBarRuns, NoteBarTools } from "../noteBar.js";
import { CELL_END_EVENT } from "../cellRunStatus.js";
import { holdsFocus } from "../problemNav.js";
import { NOTE_STYLES, TOOLS_TABS, type NoteStyle, type ToolsTab } from "../../noteViewState.js";
import { createConsoleMemory, mountConsole, type ConsoleView, type RunCodePort } from "./console.js";
import { createFormatMemory, mountFormatTab } from "./formatTab.js";

const DEFAULT_TOOLS_WIDTH = 360;
const MIN_TOOLS_WIDTH = 220;
const MIN_NOTE_WIDTH = 320;

export interface NoteToolsOptions {
  editors(): readonly NoteBarEditor[];
  runs: NoteBarRuns;
  flush(): Promise<void> | void;
  restart(language: string): Promise<void>;
  canRun(): boolean;
  /** Runs code in the note's session without storing it; without it the console cannot run. */
  runCode?: RunCodePort;
  /** The host's variables listing; without it the console shows no session state and no variables. */
  variables?(language: CellLanguage): Promise<VariablesResult>;
  /** Called when the column opens or closes from inside (its close button), so the bar's Tools toggle follows. */
  onToggle?(open: boolean): void;
}

export interface NoteTools {
  readonly el: HTMLElement;
  isOpen(): boolean;
  toggle(): void;
  open(): void;
  /** Re-reads the editors (after they were mounted again) and the console's languages. */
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
  const resizer = renderElement("div", { class: "qmd-note-tools-resizer", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize console" });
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

/** The bar's Tools toggle over the column `tools()` returns once mounted. */
export function barToolsOf(tools: () => NoteTools | undefined): NoteBarTools {
  return { isOpen: () => tools()?.isOpen() ?? false, toggle: () => tools()?.toggle() };
}

/** The runnable languages (python, r, mathematica) of every editor's cells, in order of first use. */
function noteLanguages(editors: readonly NoteBarEditor[]): CellLanguage[] {
  const found = editors.flatMap(({ itemId, handle }) => handle.notebook(itemId).map((cell) => toCellLanguage(cell.language)));
  return [...new Set(found.filter((language): language is CellLanguage => language !== undefined))];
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

const TAB_LABELS: Readonly<Record<ToolsTab, string>> = { format: "Format", console: "Console" };

/** The head's switch between the tabs: a segmented control, its pressed segment the shown tab. */
function tabSwitch(onPick: (tab: ToolsTab) => void): { el: HTMLElement; select(tab: ToolsTab): void } {
  const buttons = TOOLS_TABS.map((tab) => {
    const button = renderElement("button", { class: "qmd-tools-tab", type: "button", role: "tab", "data-tab": tab }, TAB_LABELS[tab]);
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => onPick(tab));
    return button;
  });
  const el = renderElement("div", { class: "qmd-tools-tabs", role: "tablist", "aria-label": "Tools" }, ...buttons);
  el.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const at = buttons.findIndex((button) => button.getAttribute("aria-selected") === "true");
    const next = TOOLS_TABS[(at + (event.key === "ArrowRight" ? 1 : TOOLS_TABS.length - 1)) % TOOLS_TABS.length]!;
    onPick(next);
    buttons[TOOLS_TABS.indexOf(next)]!.focus();
  });
  return {
    el,
    select(tab) { for (const button of buttons) { const on = button.dataset.tab === tab; button.setAttribute("aria-selected", String(on)); button.tabIndex = on ? 0 : -1; } },
  };
}

/** The shown tab's view. */
type TabView = Pick<ConsoleView, "refresh" | "destroy"> & { sessionsChanged?(): void; focus?(): void };

/**
 * The column over `options`; only the shown tab is mounted, and only while the column is open, so a closed column reads and lists nothing. The
 * console keeps what it holds in `memory`; the note's style is applied to the whole notes file at once, open or not.
 */
class NoteToolsColumn implements NoteTools {
  readonly el = renderElement("aside", { class: "qmd-note-tools-column", "aria-label": "Tools" });
  private readonly panel = renderElement("div", { class: "qmd-note-tools-panel", role: "tabpanel" });
  private readonly resizer: HTMLElement;
  private readonly tabs: ReturnType<typeof tabSwitch>;
  private readonly stops: (() => void)[] = [];
  private readonly memory = createConsoleMemory();
  private readonly formatMemory = createFormatMemory();
  private open_ = false;
  private width = 0;
  private tab: ToolsTab = "format";
  private style: NoteStyle = "clean";
  private body: TabView | null = null;
  /** The item of the editor that last held the focus. */
  private activeId: string | undefined;
  private first: NoteBarEditor["handle"] | undefined;
  private unsubscribe: (() => void)[] = [];

  constructor(private readonly container: HTMLElement, private readonly options: NoteToolsOptions) {
    this.resizer = attachResizer(this.el, container, (next, done) => {
      this.width = next === DEFAULT_TOOLS_WIDTH ? 0 : next;
      this.layout();
      if (done) this.save();
    });
    // The head is the LaTeX editor's Notes panel head: the editor's ground, the title, the tab switch and a close button at the end.
    const close = headButton("ls-icon-btn qmd-note-tools-close", "Close tools", "x", () => { this.open_ = false; this.save(); this.show(); options.onToggle?.(false); });
    close.addEventListener("mousedown", (event) => event.preventDefault());
    this.tabs = tabSwitch((tab) => { if (tab === this.tab) return; this.tab = tab; this.save(); this.show(); });
    const head = renderElement("div", { class: "qmd-note-tools-head" }, renderElement("span", { class: "qmd-note-tools-title" }, "Tools"), this.tabs.el, close);
    this.el.append(head, this.panel);
    container.append(this.resizer, this.el);
    const doc = container.ownerDocument;
    const onFocus = (): void => { this.activeId = options.editors().find((editor) => holdsFocus(editor.handle))?.itemId ?? this.activeId; };
    doc.addEventListener("focusin", onFocus);
    this.stops.push(() => doc.removeEventListener("focusin", onFocus), watchRunEnds(container, options.runs, () => this.body?.sessionsChanged?.()));
    this.load();
    this.show();
  }

  isOpen(): boolean { return this.open_; }
  toggle(): void { this.open_ = !this.open_; this.save(); this.show(); this.body?.focus?.(); }
  open(): void {
    if (this.open_) return;
    this.open_ = true;
    this.save();
    this.show();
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
    this.applyStyle("clean");
    this.resizer.remove();
    this.el.remove();
  }

  private save(): void {
    this.options.editors()[0]?.handle.setToolsState({ tools: this.open_, toolsWidth: this.width, toolsTab: this.tab, noteStyle: this.style });
  }
  private layout(): void {
    this.el.style.width = `${this.width || DEFAULT_TOOLS_WIDTH}px`;
  }
  /** Puts the note's style on the notes file (`.qmd-note-file`), where its look is drawn. */
  private applyStyle(style: NoteStyle): void {
    const root = this.container.closest<HTMLElement>(".qmd-note-file") ?? this.container;
    for (const each of NOTE_STYLES) root.classList.toggle(`is-style-${each}`, each === style && style !== "clean");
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
    this.tabs.select(this.tab);
    this.panel.dataset.tab = this.tab;
    this.body?.destroy();
    this.panel.replaceChildren();
    this.body = this.open_ ? (this.tab === "console" ? this.mountConsole() : this.mountFormat()) : null;
    this.subscribe();
  }
  /** Where a new cell or box goes: after the caret of the editor that last held the focus, else at the end of the last item. */
  private target(): { handle: NoteBarEditor["handle"]; at: "caret" | "end" } | undefined {
    const editors = this.options.editors();
    const active = editors.find((editor) => editor.itemId === this.activeId);
    if (active) return { handle: active.handle, at: "caret" };
    const last = editors.at(-1);
    return last && { handle: last.handle, at: "end" };
  }
  private mountFormat(): TabView {
    return mountFormatTab(this.panel, {
      editors: this.options.editors,
      target: () => this.target(),
      style: () => this.style,
      setStyle: (style) => { this.style = style; this.applyStyle(style); this.save(); },
    }, this.formatMemory);
  }
  /** The console over the note: its languages, runs and variables, and Add as cell into the editor that last held the focus, else the end of the last item. */
  private mountConsole(): ConsoleView {
    const { options } = this;
    return mountConsole(this.panel, {
      languages: () => noteLanguages(options.editors()),
      runningLanguage: () => (options.runs.running ? options.runs.language : null),
      ...(options.runCode ? { runCode: options.runCode } : {}),
      ...(options.variables ? { variables: options.variables } : {}),
      canRun: options.canRun,
      restart: async (language) => { await options.flush(); await options.restart(language); },
      insertCell: (language, code) => {
        const target = this.target();
        return target ? (target.at === "caret" ? target.handle.insertCell(language, code) : target.handle.insertCell(language, code, "end")) : false;
      },
    }, this.memory);
  }
  /** Reads the first editor's saved state when the first editor is a new one. */
  private load(): void {
    const handle = this.options.editors()[0]?.handle;
    if (!handle || handle === this.first) return;
    this.first = handle;
    const saved = handle.toolsState();
    this.open_ = saved.tools;
    this.width = saved.toolsWidth;
    this.tab = saved.toolsTab;
    this.style = saved.noteStyle;
    this.applyStyle(this.style);
  }
}

/** Appends the resizer and the Tools column to `container` (the row beside the note's items), open as the first editor saved it. */
export function mountNoteTools(container: HTMLElement, options: NoteToolsOptions): NoteTools {
  return new NoteToolsColumn(container, options);
}
