// Shows code cells like figures: a new cell's code with a quiet Run line under it, and a written cell folded behind its outputs (or its summary line, without
// outputs) until Show code unfolds it. With the Advanced switch on (plan advanced-notes D4) every cell shows its code.
import type { Node as ProseNode } from "prosemirror-model";
import type { Decoration, EditorView, NodeView, NodeViewConstructor } from "prosemirror-view";
import { renderElement } from "../../ui/dom/index.js";
import { completionStatus } from "@codemirror/autocomplete";
import type { EditorView as CodeEditorView, KeyBinding } from "@codemirror/view";
import { cellRunCode, type CellLanguage, type CellResult, type CellRunInfo } from "../compute/index.js";
import { paramValues, type CellParamValue } from "../item/index.js";
import type { CellParamValues } from "./cellParamStrip.js";
import { createCellParams, type CellParams } from "./codeCellParams.js";
import { createCodeCellEditor, setCodeCellEditable, setCodeCellLanguage, syncCodeCellEditor } from "./codeCellEditor.js";
import { exitNode, fenceCellLanguage, isNoteCell, registerCellControls, registerNodeEditor, setViewNodeAttribute, type CellControls, type EditSide } from "./inlineViews.js";
import { CELL_RAN_EVENT } from "./cellRunStatus.js";
import { cellLanguageName, cellSummary, type CellSummary } from "./cellSummary.js";
import { advancedOf, collapsedSummary, setFold } from "./foldPlugin.js";
import { createCellRuns, type CellRuns } from "./notebookCells.js";
import { cellHasOutput, cellOutputNodes, createSummaryLine, noteCode, positionLabel, removeCellAt, renderCellLine, renderCellMenuButton } from "./cellLine.js";
import { moveCell } from "./cellMenu.js";
import { jumpProblemWithin } from "./problemNav.js";
import type { NoteActions } from "./noteBar.js";
import type { CellRunEnd } from "../noteRuns.js";
import { formatRunTime, noteCellRun, readCellLabel } from "./outputView.js";
import { loadCorePlotly, type PlotlyLoader } from "./plotView.js";
import { attachLatexTablePreview, type LatexTablePreview } from "./latexTablePreview.js";

const isHistoryKey = (event: KeyboardEvent): boolean => (event.metaKey || event.ctrlKey) && !event.altKey && /^[zy]$/i.test(event.key);

/** The editor shows `code` without the final newline that ends its last line. */
const editorText = (code: string): string => (code.endsWith("\n") ? code.slice(0, -1) : code);

/**
 * Runs a cell: its label, its code, its language and its param values. A preview passes `preview`, which the host calls exactly
 * once: with the result when its cellPreview arrives, or with undefined when the request ends without one; a normal run passes none.
 * Returning false (and only false) says the host refused a normal run, one being in flight.
 */
export type RunCell = (label: string, code: string, language: CellLanguage, params?: Record<string, CellParamValue>, preview?: (result: CellResult | undefined) => void) => unknown;
/** Restarts the session of one language. */
export type RestartCell = (language: CellLanguage) => void;

/**
 * Shows a code cell like a figure. A cell without a result shows its code in a CodeMirror editor with one quiet line
 * under it (the language picker, Run and Restart), which also drags the cell. A cell with a result keeps its code out of the note: its
 * outputs carry the line, and Show code unfolds the code in place above them.
 * Edits become transactions on the cell's `code`; arrow keys past the first or last line, and Escape, hand the caret
 * back to the note, and undo and redo go through the note's history.
 */
class CodeCellView implements NodeView {
  readonly dom: HTMLElement;
  private readonly pre: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly actions: HTMLElement;
  private readonly controls: CellControls;
  private actionsKey: string | null = null;
  private readonly editor: CodeEditorView;
  private readonly listeners = new Set<() => void>();
  private readonly classObserver: MutationObserver;
  /** The one line a collapsed cell shows in place of its code and outputs (D8); a click or Enter expands the cell. */
  private readonly summaryLine: { watch(collapsed: CellSummary | null): void; destroy(): void };
  private hasOutput = false;
  private open = false;
  /** The Advanced switch, from the decorations: on, the code always shows. */
  private advanced = false;
  /** The collapse summary (D8) when the cell is collapsed. */
  private collapsed: CellSummary | null = null;
  private running = false;
  private readonly cellParams: CellParams;
  private readonly runs: CellRuns;
  /** How long the last run in this view took, shown after Run; never stored, so a reopened note shows none. */
  private runTime = "";
  /** A raw LaTeX table shows rendered until its source is opened. */
  private readonly latexTable: LatexTablePreview;
  /** The host's runner, sent the code with the cell's `#|` option lines after it (cellRunCode). */
  private readonly onRunCell: RunCell | undefined;

  constructor(private node: ProseNode, private readonly view: EditorView, private readonly getPos: () => number | undefined,
    decorations: readonly Decoration[], runCell?: RunCell, private readonly onRestartCell?: RestartCell, private readonly loadPlotly: PlotlyLoader = loadCorePlotly,
    private readonly noteActions?: NoteActions) {
    this.onRunCell = runCell && ((label, code, language, params, preview) => runCell(label, cellRunCode(code, this.node.attrs.options as string, language), language, params, preview));
    // The line is the cell's handle: dragging it moves the cell with its outputs (blockDragPlugin).
    this.actions = renderElement("div", { class: "qmd-cell-actions", contenteditable: "false", draggable: "true" });
    this.editor = createCodeCellEditor({
      text: editorText(node.attrs.code as string),
      language: this.language(),
      editable: view.editable,
      keys: this.keys(),
      onChange: (text) => this.commit(text),
      noteCode: () => noteCode(this.view),
    });
    this.pre = renderElement("div", { class: "qmd-cell-code" }, this.editor.dom);
    this.panel = renderElement("div", { class: "qmd-cell-panel" }, this.pre, this.actions);
    this.cellParams = this.makeCellParams();
    this.dom = renderElement("div", { class: "qmd-cell" }, this.panel, this.cellParams.strip.el, this.cellParams.previewOutput);
    this.latexTable = attachLatexTablePreview({
      dom: this.dom, before: this.panel, sourceDom: this.editor.dom, view,
      lang: () => this.node.attrs.lang as string | null, code: () => this.node.attrs.code as string, edit: () => this.focusCode("start"), setCode: (code) => setViewNodeAttribute(this.view, this.getPos, "code", code),
    });
    this.runs = createCellRuns(this.dom, () => this.view.dom, () => this.renderActions());
    this.summaryLine = createSummaryLine({ dom: this.dom, view, node: () => this.node, pos: () => this.getPos(), expand: () => this.expand(), cancel: () => this.runs.cancel(), folded: () => this.panel.hidden === true });
    registerNodeEditor(this.dom, (side) => this.focusCode(side));
    this.controls = this.makeControls();
    registerCellControls(this.dom, this.controls, view, getPos());
    this.classObserver = this.observeRunning();
    this.dom.addEventListener(CELL_RAN_EVENT, (event) => this.ran((event as CustomEvent<CellRunInfo>).detail));
    this.render();
    this.readDecorations(decorations);
    // A cell with a result starts folded, so the note reads as text with its results in it.
    this.syncOutputs();
    this.showPanel();
  }

  /** What the cell's outputs, menus and the note's runs drive: its language, runs, queue, the code fold and its state. */
  private makeControls(): CellControls {
    return {
        language: () => cellLanguageName(this.node.attrs.lang as string | null),
        cellLanguage: () => this.language(),
        setLanguage: (language) => this.setLanguage(language),
        canRun: () => this.canRun(),
        run: () => void this.run(),
        runToEnd: () => this.run(),
        cancel: () => this.runs.cancel(),
        setQueue: (state) => this.runs.setQueue(state),
        canRestart: () => this.onRestartCell !== undefined && this.language() !== undefined,
        restart: () => this.restart(),
        hasResult: () => this.hasOutput,
        folded: () => this.panel.hidden === true,
        isOpen: () => this.open,
        setOpen: (open) => (open ? this.openCode() : this.closeCode()),
        isRunning: () => this.running,
        previewResult: () => this.cellParams.previewResult() ?? undefined,
        subscribe: (listener) => { this.listeners.add(listener); return () => this.listeners.delete(listener); },
        refresh: (now) => { if (now) this.syncOutputs(true); else queueMicrotask(() => this.syncOutputs()); },
    };
  }

  /** A run of this cell ended with a result: its time goes on the cell line and its warnings reach the outputs, in this view only. */
  private ran(info: CellRunInfo): void {
    noteCellRun(this.dom, info);
    this.runTime = formatRunTime(info.durationMs);
    this.renderActions();
    this.notify();
  }

  /** The run status marks the cell `is-running`; outputs show it in their line. */
  private observeRunning(): MutationObserver {
    const observer = new MutationObserver(() => {
      const running = this.dom.classList.contains("is-running");
      if (running === this.running) return;
      this.running = running;
      this.cellParams.runChanged(running);
      this.renderActions();
      this.notify();
    });
    observer.observe(this.dom, { attributes: true, attributeFilter: ["class"] });
    return observer;
  }

  private makeCellParams(): CellParams {
    return createCellParams({
      view: this.view,
      getPos: this.getPos,
      runPreview: this.onRunCell,
      node: () => this.node,
      language: () => this.language(),
      label: () => this.label(),
      canRun: () => this.canRun(),
      run: (values) => this.run(values),
      changed: () => this.notify(),
      loadPlotly: this.loadPlotly,
    });
  }

  /** Reads the collapse summary (D8) and the Advanced switch from the decorations; turning Advanced off folds every cell again, but the one being edited. */
  private readDecorations(decorations: readonly Decoration[]): void {
    this.collapsed = collapsedSummary(decorations);
    const advanced = advancedOf(decorations);
    if (advanced !== this.advanced) { this.advanced = advanced; this.open = this.editor.hasFocus; }
  }

  /** Expands the collapsed cell (view state only), else opens the code its summary line stands for. */
  private expand(): void {
    if (this.collapsed) setFold(this.view, { cell: [this.label(), false] });
    else this.openCode();
  }

  private label(): string {
    return readCellLabel(this.node.attrs.options as string) || positionLabel(this.view, this.getPos());
  }

  private notify(): void {
    this.cellParams.renderPreview(this.hasOutput);
    for (const listener of this.listeners) listener();
  }

  /** Folds the cell while it has a result; a result arriving while its code has the caret leaves the code unfolded. */
  /** `drawing`: called while the editor draws its first document, before it has a doc view (`isDestroyed`). */
  private syncOutputs(drawing = false): void {
    if (!drawing && this.view.isDestroyed) return;
    // A raw block of another format never has a result, even when a stray output block follows it.
    const hasOutput = isNoteCell(this.node) && cellHasOutput(this.view, this.node, this.getPos());
    if (hasOutput === this.hasOutput) {
      // An empty output block arriving or changing leaves hasOutput false but changes what the summary says.
      if (!hasOutput && this.panel.hidden) this.showPanel();
      return;
    }
    const focused = this.editor.hasFocus;
    this.hasOutput = hasOutput;
    this.open = hasOutput && focused;
    this.showPanel();
    this.notify();
  }

  /**
   * Shows the code with Advanced on, while it is open, and in an empty cell (a new cell stays open as it gets its first line); else a cell with a result
   * folds behind its outputs and one without behind its summary line. An unfolded cell with a result leaves its line to the outputs.
   */
  private showPanel(): void {
    if (!this.hasOutput && (this.node.attrs.code as string).trim() === "") this.open = true;
    const shown = !this.panel.hidden;
    this.panel.hidden = !this.advanced && !this.open;
    // The code editor measured nothing while hidden.
    if (!shown && !this.panel.hidden) this.editor.requestMeasure();
    this.dom.classList.toggle("qmd-cell-folded", this.panel.hidden);
    this.dom.classList.toggle("qmd-cell-has-output", this.hasOutput);
    // An empty output block still says the cell ran, and when.
    const summary = this.panel.hidden && !this.hasOutput ? cellSummary(this.node, cellOutputNodes(this.view, this.node, this.getPos()), new Date()) : null;
    this.summaryLine.watch(this.collapsed ?? summary);
  }

  /** Unfolds the code of a cell with a result in place, above its outputs, and puts the caret in it. */
  private openCode(): void {
    const wasOpen = this.open;
    this.open = true;
    this.showPanel();
    this.editor.requestMeasure();
    if (this.view.editable) {
      this.editor.focus();
      if (!wasOpen) this.editor.dispatch({ selection: { anchor: 0 } });
    }
    this.notify();
  }

  /** Folds the code of a cell with a result again. */
  private closeCode(): void {
    if (!this.open) return;
    this.open = false;
    this.showPanel();
    this.notify();
  }

  /** The cell's language when it is one the editor runs. */
  private language(): CellLanguage | undefined {
    return fenceCellLanguage(this.node.attrs.lang as string | null);
  }

  /** Whether Run, Mod-Enter and Shift-Enter run this cell: the host runs cells and the cell's language is a cell language. */
  private canRun(): boolean {
    return this.onRunCell !== undefined && this.language() !== undefined;
  }

  /** The quiet line under the code: the language picker (or the fence language as text), Run (Stop while running) with the last run's time, Restart and, in an editable note, the ⋯ cell menu; redrawn only when one of them changes. */
  private renderActions(): void {
    const key = `${this.node.attrs.lang as string | null}\u0000${this.view.editable}\u0000${this.runTime}\u0000${this.runs.queue()}\u0000${this.running}`;
    if (key === this.actionsKey) return;
    this.actionsKey = key;
    this.actions.replaceChildren(...renderCellLine({
      controls: this.controls, editable: this.view.editable, canRun: this.canRun(), runTime: this.runTime, queue: this.runs.renderQueue(),
      run: () => void this.run(), menu: () => renderCellMenuButton(this.view, this.getPos, this.noteActions),
    }));
  }

  private render(): void {
    const label = readCellLabel(this.node.attrs.options as string);
    this.renderActions();
    setCodeCellLanguage(this.editor, this.language());
    this.dom.dataset.cellLabel = label;
    this.cellParams.render();
    const code = this.node.attrs.code as string;
    syncCodeCellEditor(this.editor, editorText(code));
  }

  /** Hands the caret back to the note in `dir`. */
  private leave(dir: 1 | -1): boolean {
    return exitNode(this.view, this.getPos, dir);
  }

  /** The keys the cell handles before the code editor: run (staying with Mod-Enter, moving on with Shift-Enter), history, Escape, Backspace in an empty cell, and arrows past the edges. */
  private keys(): KeyBinding[] {
    const idle = (editor: CodeEditorView): boolean => completionStatus(editor.state) !== "active";
    const caret = (editor: CodeEditorView): number | null => (editor.state.selection.main.empty ? editor.state.selection.main.head : null);
    const leave = (dir: 1 | -1, atEdge: (editor: CodeEditorView, head: number) => boolean) => (editor: CodeEditorView): boolean => {
      const head = caret(editor);
      return head !== null && idle(editor) && atEdge(editor, head) && this.leave(dir);
    };
    const run = (): boolean => { if (!this.canRun()) return false; void this.run(); return true; };
    // Run all from inside a cell too: the note's keymap never sees keys the code editor handles.
    const runAll = (): boolean => { if (!this.noteActions?.canRun()) return false; this.noteActions.runScope({ kind: "all" }); return true; };
    // Move the cell and jump to a problem from inside a cell too: the note's keymap never sees keys the code editor handles.
    const move = (dir: -1 | 1) => (): boolean => moveCell(this.view, this.getPos(), dir);
    const jump = (dir: -1 | 1) => (): boolean => {
      if (this.noteActions?.jumpProblem) { this.noteActions.jumpProblem(dir); return true; }
      return jumpProblemWithin(this.view, dir);
    };
    return [
      // Undo and redo go through the note's history, which also holds the code edits.
      { any: (_editor, event) => isHistoryKey(event) && (this.view.someProp("handleKeyDown", (handle) => handle(this.view, event)) ?? false) },
      { key: "Mod-Shift-Enter", run: runAll },
      { key: "Alt-ArrowUp", run: move(-1) },
      { key: "Alt-ArrowDown", run: move(1) },
      { key: "F8", run: jump(1) },
      { key: "Shift-F8", run: jump(-1) },
      { key: "Mod-Enter", run },
      // Shift-Enter runs the cell and carries on writing below its result, so a note reads as text with results in it.
      { key: "Shift-Enter", run: () => { if (this.canRun()) void this.run(); this.closeCode(); return this.leave(1); } },
      { key: "Escape", run: (editor) => idle(editor) && this.leave(1) },
      { key: "Backspace", run: (editor) => editor.state.doc.length === 0 && removeCellAt(this.view, this.getPos(), this.node.nodeSize) },
      { key: "ArrowUp", run: leave(-1, (editor, head) => editor.state.doc.lineAt(head).number === 1) },
      { key: "ArrowLeft", run: leave(-1, (_editor, head) => head === 0) },
      { key: "ArrowDown", run: leave(1, (editor, head) => editor.state.doc.lineAt(head).number === editor.state.doc.lines) },
      { key: "ArrowRight", run: leave(1, (editor, head) => head === editor.state.doc.length) },
    ];
  }

  /** Puts the caret into the code at its `side`, unfolding a folded cell. */
  private focusCode(side: EditSide): void {
    if (!this.view.editable) return;
    if (this.panel.hidden) this.openCode();
    this.latexTable.showSource();
    this.editor.focus();
    this.editor.dispatch({ selection: { anchor: side === "start" ? 0 : this.editor.state.doc.length }, scrollIntoView: true });
  }

  /** A normal run, with `params` or else the values of the cell's param lines; resolves at its end state ('missing' when it cannot run). */
  private run(params?: CellParamValues): Promise<CellRunEnd> {
    const language = this.language();
    const onRunCell = this.onRunCell;
    if (!onRunCell || !language) return Promise.resolve("missing");
    const values = params ?? paramValues(this.cellParams.declared());
    const code = this.node.attrs.code as string;
    // The cell is marked as the one whose run is pending, so the run status can show it running in place.
    return this.runs.run(() => (Object.keys(values).length > 0 ? onRunCell(this.label(), code, language, values) : onRunCell(this.label(), code, language)));
  }

  private restart(): void {
    const language = this.language();
    if (this.onRestartCell && language) this.onRestartCell(language);
  }

  /** Switches the cell to `language`, dropping the stored fence info so the fence is written for the new language. */
  private setLanguage(language: CellLanguage): void {
    const pos = this.getPos();
    if (pos === undefined || !this.view.editable || this.language() === language) return;
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, lang: language, info: null }));
  }

  /** Writes the edited text back; `code` holds whole lines, so the final newline the editor does not show is restored. */
  private commit(text: string): void {
    const code = text === "" ? "" : `${text}\n`;
    if (code !== this.node.attrs.code) setViewNodeAttribute(this.view, this.getPos, "code", code);
  }

  update(node: ProseNode, decorations: readonly Decoration[]): boolean {
    if (node.type !== this.node.type) return false;
    if (node.attrs.code !== this.node.attrs.code) this.runs.edited();
    this.node = node;
    this.render();
    this.latexTable.sync();
    this.readDecorations(decorations);
    this.syncOutputs();
    this.showPanel();
    setCodeCellEditable(this.editor, this.view.editable);
    return true;
  }

  stopEvent(event: Event): boolean {
    const target = event.target as Node | null;
    if (target === null || this.pre.contains(target) || this.cellParams.strip.el.contains(target)) return target !== null;
    // A drag from the line goes to the editor, which moves the cell with its outputs; a param preview's figure and its
    // buttons take their own pointer, wheel and key events, like a stored output's (outputView.ts).
    return event.type !== "dragstart" && (target as Element).closest?.(".qmd-cell-summary, .qmd-cell-actions, .qmd-output-plot, .qmd-plot-tools, .qmd-output-expand, .qmd-media-controls") != null;
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.classObserver.disconnect();
    this.summaryLine.destroy();
    this.runs.destroy();
    this.cellParams.destroy();
    this.latexTable.destroy();
    this.editor.destroy();
  }
}

/**
 * A node view for `code_cell`; the Run link and Mod-Enter call `onRunCell(label, code, language, params?)` and are absent without it or
 * for a fence language that is not a cell language; Restart <Language> calls `onRestartCell(language)` and shows only with it.
 * `noteActions` drives the cell menu's Run above and Run below and Mod-Shift-Enter (Run all); without it those run entries are disabled.
 */
export function createCodeCellView(onRunCell?: RunCell, onRestartCell?: RestartCell, loadPlotly?: PlotlyLoader, noteActions?: NoteActions): NodeViewConstructor {
  return (node, view, getPos, decorations) => new CodeCellView(node, view, getPos, decorations, onRunCell, onRestartCell, loadPlotly, noteActions);
}
