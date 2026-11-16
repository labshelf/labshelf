// The Tools column of a notes file (plan note-tools D4, D5): a card beside the items with a resizer, its head and the note console, a workbench over
// the note's own sessions (console.ts). It keeps its open state and width in the first editor's view state, follows the editor that last held the
// focus (a console entry's Add as cell goes there), and asks the sessions' variables again when a run of the note ended.
import { toCellLanguage, type CellLanguage, type VariablesResult } from "../../compute/index.js";
import { headButton, renderElement } from "../../../ui/dom/index.js";
import type { NoteBarEditor, NoteBarRuns, NoteBarTools } from "../noteBar.js";
import { CELL_END_EVENT } from "../cellRunStatus.js";
import { holdsFocus } from "../problemNav.js";
import { createConsoleMemory, mountConsole, type ConsoleView, type RunCodePort } from "./console.js";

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

/** The column over `options`; the console is mounted only while it is open, so a closed column never lists anything, and what it holds lives in `memory`. */
class NoteToolsColumn implements NoteTools {
  readonly el = renderElement("aside", { class: "qmd-note-tools-column", "aria-label": "Note console" });
  private readonly panel = renderElement("div", { class: "qmd-note-tools-panel" });
  private readonly resizer: HTMLElement;
  private readonly stops: (() => void)[] = [];
  private readonly memory = createConsoleMemory();
  private open_ = false;
  private width = 0;
  private body: ConsoleView | null = null;
  /** The item of the editor that last held the focus. */
  private activeId: string | undefined;
  private first: NoteBarEditor["handle"] | undefined;
  private unsubscribe: (() => void)[] = [];

  constructor(container: HTMLElement, private readonly options: NoteToolsOptions) {
    this.resizer = attachResizer(this.el, container, (next, done) => {
      this.width = next === DEFAULT_TOOLS_WIDTH ? 0 : next;
      this.layout();
      if (done) this.save();
    });
    // The head is the LaTeX editor's Notes panel head: the editor's ground, the title and a close button at the end.
    const close = headButton("ls-icon-btn qmd-note-tools-close", "Close console", "x", () => { this.open_ = false; this.save(); this.show(); options.onToggle?.(false); });
    close.addEventListener("mousedown", (event) => event.preventDefault());
    const head = renderElement("div", { class: "qmd-note-tools-head" }, renderElement("span", { class: "qmd-note-tools-title" }, "Console"), close);
    this.el.append(head, this.panel);
    container.append(this.resizer, this.el);
    const doc = container.ownerDocument;
    const onFocus = (): void => { this.activeId = options.editors().find((editor) => holdsFocus(editor.handle))?.itemId ?? this.activeId; };
    doc.addEventListener("focusin", onFocus);
    this.stops.push(() => doc.removeEventListener("focusin", onFocus), watchRunEnds(container, options.runs, () => this.body?.sessionsChanged()));
    this.load();
    this.show();
  }

  isOpen(): boolean { return this.open_; }
  toggle(): void { this.open_ = !this.open_; this.save(); this.show(); this.body?.focus(); }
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
    this.body = this.open_ ? this.mountConsole() : null;
    this.subscribe();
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
        const editors = options.editors();
        const active = editors.find((editor) => editor.itemId === this.activeId);
        return active ? active.handle.insertCell(language, code) : (editors.at(-1)?.handle.insertCell(language, code, "end") ?? false);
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
  }
}

/** Appends the resizer and the Tools column to `container` (the row beside the note's items), open as the first editor saved it. */
export function mountNoteTools(container: HTMLElement, options: NoteToolsOptions): NoteTools {
  return new NoteToolsColumn(container, options);
}
