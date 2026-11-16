// The editor handle's tool members (plan note-tools D7): the caret's block with its run and problem, the note's problems, the Insert panel's items and
// the caret block's actions, and a coalesced change signal, so a sidebar reads the editor without reaching into its node views.
import type { Node as ProseNode } from "prosemirror-model";
import { NodeSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { MenuEntry } from "../../ui/dom/widgets/index.js";
import type { IconName } from "../../ui/icons/index.js";
import { figureKindLabel, readFigureBlock } from "../chart/index.js";
import { toCellLanguage, type CellRunInfo, type CellRunState } from "../compute/index.js";
import type { CellRunEnd } from "../noteRuns.js";
import { cellMenuEntries } from "./cellMenu.js";
import { positionLabel } from "./cellLine.js";
import { CELL_END_EVENT, CELL_RAN_EVENT } from "./cellRunStatus.js";
import { currentBlockPos, nestedFocusOf, watchCurrentBlock } from "./currentBlock.js";
import { setToolsStateOf, toolsStateOf } from "./foldPlugin.js";
import type { NoteToolsState } from "../noteViewState.js";
import { fenceCellLanguage } from "./inlineViews.js";
import { noteLanguageAt } from "./insertGap.js";
import type { NoteActions } from "./noteBar.js";
import { scanDoc } from "./notebookCells.js";
import { readCellLabel } from "./outputView.js";
import { OUTLINE_CHANGE_EVENT } from "./noteOutline.js";
import { outputProblem, type OutputProblem } from "./problemNav.js";
import { cellGroup } from "./qmdBlocks.js";
import { insertPanel } from "./qmdControls.js";
import { shortcutLabel } from "./qmdCommands.js";

export type BlockKind = "cell" | "heading" | "paragraph" | "list" | "equation" | "figure" | "table" | "drawing" | "output" | "other";

type LastRun = { state: CellRunState; durationMs?: number; at: number };

/** The caret's top-level block: `lastRun` is the latest run end seen for a cell since the editor mounted, `problem` that of its output (a cell's first problem output). */
export interface BlockInfo { pos: number; kind: BlockKind; label: string; language?: string; lastRun?: LastRun; problem?: OutputProblem }

/** A top-level output with a problem, labelled with its cell's label. */
export interface ProblemEntry { pos: number; label: string; problem: OutputProblem }

/** An Insert panel item bound to the editor's view at its caret, with the title of the panel section it sits in. */
export interface InsertItem { label: string; icon?: IconName; hint?: string; disabled?: boolean; group: string; run(): void }

export interface EditorTools {
  /** The caret's block (null in Source mode, in an empty note or once destroyed). */
  currentBlock(): BlockInfo | null;
  /** Calls `listener` at most once per animation frame after the caret's block, the document, a cell's run or an output's problem class changes; @returns what unsubscribes. */
  onToolsChange(listener: () => void): () => void;
  /** The problem outputs in document order; [] in Source mode. */
  problems(): ProblemEntry[];
  /** The Insert panel's items at the caret; [] when read-only, text-only, in Source mode or destroyed. */
  insertItems(): InsertItem[];
  /** A cell's Run then its cell menu, a heading's Run section when the note runs, else []. */
  blockActions(): MenuEntry[];
  /** The item's Tools column (open, tab, width), saved through `viewState` like the folds (plan note-tools D5). */
  toolsState(): NoteToolsState;
  setToolsState(state: NoteToolsState): void;
}

/** What the tool members read of the editor's session. */
export interface ToolsSession { readonly view: EditorView; readonly mode: "visual" | "source"; readonly readOnly: boolean; readonly destroyed: boolean; readonly options: { readonly noteActions?: NoteActions | undefined; readonly blocks?: "all" | "text" | undefined } }

const LABEL_CHARS = 40;
const RUN_STATE: Readonly<Record<CellRunEnd, CellRunState>> = { ok: "done", error: "error", cancelled: "cancelled", missing: "missing" };

/** A cell's label, else its `cell-<n>` address. */
function cellLabelAt(view: EditorView, node: ProseNode, pos: number): string {
  return readCellLabel(node.attrs.options as string) || positionLabel(view, pos);
}

/** The label of the cell that owns the output at `pos`, else the output's own cell attribute, else 'Output'. */
function ownerLabel(view: EditorView, pos: number): string {
  const { doc } = view.state;
  const from = cellGroup(doc, pos).from;
  const owner = doc.nodeAt(from);
  if (owner?.type.name === "code_cell") return cellLabelAt(view, owner, from);
  return (doc.nodeAt(pos)?.attrs.cell as string | undefined) || "Output";
}

/** The first problem among the outputs that follow the cell at `pos`. */
function cellProblem(view: EditorView, node: ProseNode, pos: number): OutputProblem | null {
  const { doc } = view.state;
  const { to } = cellGroup(doc, pos);
  for (let at = pos + node.nodeSize; at < to; at += doc.nodeAt(at)!.nodeSize) {
    const problem = outputProblem(view, at);
    if (problem) return problem;
  }
  return null;
}

const cut = (text: string): string => text.trim().slice(0, LABEL_CHARS);

/** The kind and label of a block other than a cell. */
function describe(view: EditorView, node: ProseNode, pos: number): { kind: BlockKind; label: string } {
  switch (node.type.name) {
    case "heading": return { kind: "heading", label: node.textContent };
    case "bullet_list": case "ordered_list": return { kind: "list", label: cut(node.textContent) };
    case "math_display": return { kind: "equation", label: (node.attrs.label as string | null) || "Equation" };
    case "table": return { kind: "table", label: cut(node.textContent) };
    case "output": return { kind: "output", label: ownerLabel(view, pos) };
    case "figure": {
      const model = readFigureBlock((node.attrs.raw as string).replace(/^﻿/, ""))?.model;
      return { kind: model?.kind === "drawing" ? "drawing" : "figure", label: model ? model.title ?? figureKindLabel(model.kind) : "Figure" };
    }
    case "paragraph": {
      const image = node.childCount === 1 && node.firstChild!.type.name === "image" ? node.firstChild! : null;
      return image ? { kind: "figure", label: (image.attrs.alt as string) || "Image" } : { kind: "paragraph", label: cut(node.textContent) };
    }
    default: return { kind: "other", label: cut(node.textContent) };
  }
}

const isVisual = (session: ToolsSession): boolean => !session.destroyed && session.mode === "visual";

/** Calls the listeners once in the next animation frame (a timer where there is none, as in jsdom), however often it is asked before then. */
function coalesced(listeners: Set<() => void>): () => void {
  let pending = false;
  const fire = (): void => { pending = false; for (const listener of [...listeners]) listener(); };
  return () => {
    if (pending || listeners.size === 0) return;
    pending = true;
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(fire);
    else setTimeout(fire, 16);
  };
}

/** The last run of each cell label since mount, kept from the run events that reach `view`. */
function trackRuns(view: EditorView, changed: () => void): Map<string, LastRun> {
  const runs = new Map<string, LastRun>();
  const durations = new Map<string, number>();
  /** The label of the cell whose DOM holds the event's target. */
  const cellOfEvent = (event: Event): string | null => {
    let found: string | null = null;
    view.state.doc.forEach((node, pos) => {
      if (found === null && node.type.name === "code_cell" && event.target instanceof Node && view.nodeDOM(pos)?.contains(event.target)) found = cellLabelAt(view, node, pos);
    });
    return found;
  };
  // The run events do not bubble, so the editor listens in the capture phase.
  view.dom.addEventListener(CELL_RAN_EVENT, (event) => {
    const cell = cellOfEvent(event);
    if (cell !== null) durations.set(cell, (event as CustomEvent<CellRunInfo>).detail.durationMs);
  }, true);
  view.dom.addEventListener(CELL_END_EVENT, (event) => {
    const cell = cellOfEvent(event);
    if (cell === null) return;
    const durationMs = durations.get(cell);
    durations.delete(cell);
    runs.set(cell, { state: RUN_STATE[(event as CustomEvent<CellRunEnd>).detail], ...(durationMs === undefined ? {} : { durationMs }), at: Date.now() });
    changed();
  }, true);
  return runs;
}

function currentBlockOf(session: ToolsSession, runs: ReadonlyMap<string, LastRun>): BlockInfo | null {
  const { view } = session;
  if (!isVisual(session)) return null;
  const pos = currentBlockPos(view.state);
  const node = pos === null ? null : view.state.doc.nodeAt(pos);
  if (pos === null || !node) return null;
  if (node.type.name !== "code_cell") {
    const problem = node.type.name === "output" ? outputProblem(view, pos) : null;
    return { pos, ...describe(view, node, pos), ...(problem ? { problem } : {}) };
  }
  const label = cellLabelAt(view, node, pos);
  const lang = node.attrs.lang as string | null;
  const language = fenceCellLanguage(lang) ?? lang;
  const lastRun = runs.get(label);
  const problem = cellProblem(view, node, pos);
  return { pos, kind: "cell", label, ...(language ? { language } : {}), ...(lastRun ? { lastRun } : {}), ...(problem ? { problem } : {}) };
}

/** The tool members of the handle of `session`'s editor mounted in `root`; `fromPaper` adds From paper… to the insert items. */
export function toolMembers(session: ToolsSession, root: HTMLElement, fromPaper?: () => void): EditorTools {
  const { view } = session;
  const listeners = new Set<() => void>();
  const changed = coalesced(listeners);
  const runs = trackRuns(view, changed);
  watchCurrentBlock(view, changed);
  root.addEventListener(OUTLINE_CHANGE_EVENT, changed);
  const currentBlock = (): BlockInfo | null => currentBlockOf(session, runs);

  return {
    currentBlock,
    onToolsChange(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    problems() {
      if (!isVisual(session)) return [];
      const found: ProblemEntry[] = [];
      view.state.doc.forEach((_node, pos) => {
        const problem = outputProblem(view, pos);
        if (problem) found.push({ pos, label: ownerLabel(view, pos), problem });
      });
      return found;
    },
    insertItems: () => insertItemsOf(session, fromPaper),
    blockActions: () => blockActionsOf(session, currentBlock()),
    toolsState: () => toolsStateOf(view),
    setToolsState(state) { if (!session.destroyed) setToolsStateOf(view, state); },
  };
}

function insertItemsOf(session: ToolsSession, fromPaper?: () => void): InsertItem[] {
  if (!isVisual(session) || session.readOnly || session.options.blocks === "text") return [];
  const { view } = session;
  const language = toCellLanguage(noteLanguageAt(view.state.doc, view.state.selection.from)) ?? "python";
  const panel = insertPanel(view, { language, ...(fromPaper ? { fromPaper } : {}) });
  return panel.sections.flatMap((section) => section.items.map((item): InsertItem => ({
    label: item.label,
    ...(item.icon ? { icon: item.icon } : {}),
    ...(item.hint ? { hint: item.hint } : {}),
    ...(item.disabled ? { disabled: true } : {}),
    group: section.title,
    run() {
      if (!isVisual(session)) return;
      // With the caret in a cell's code the note's own selection is stale: the cell's last block (the cell or its last output) is selected so the block goes after it.
      const nested = nestedFocusOf(view.state);
      if (nested !== null && view.state.doc.nodeAt(nested)) {
        const { doc } = view.state;
        let last = nested;
        for (let at = nested, end = cellGroup(doc, nested).to; at < end; at += doc.nodeAt(at)!.nodeSize) last = at;
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(doc, last)));
      }
      view.focus();
      item.run();
    },
  })));
}

function blockActionsOf(session: ToolsSession, block: BlockInfo | null): MenuEntry[] {
  const { view } = session;
  if (!block) return [];
  const { noteActions } = session.options;
  const at = block.pos;
  if (block.kind === "cell") {
    const getPos = (): number | undefined => (view.state.doc.nodeAt(at)?.type.name === "code_cell" ? at : undefined);
    const runButton = (): HTMLButtonElement | null => {
      const dom = view.nodeDOM(at);
      return dom instanceof HTMLElement ? dom.querySelector<HTMLButtonElement>(".qmd-cell-run:not(.qmd-cell-restart)") : null;
    };
    // The cell's own Run button runs it, with its params and the run status, as a click on it would.
    const run: MenuEntry = { label: "Run", hint: shortcutLabel("Mod-Enter"), ...(runButton() ? {} : { disabled: true }), onSelect: () => { if (!session.destroyed) runButton()?.click(); } };
    return [run, ...cellMenuEntries(view, getPos, noteActions)];
  }
  if (block.kind === "heading" && noteActions) {
    const section = scanDoc(view.state.doc).headings.find((heading) => heading.pos === at)?.key;
    if (section === undefined) return [];
    return [{ label: "Run section", ...(noteActions.canRun() ? {} : { disabled: true }), onSelect: () => { if (noteActions.canRun()) noteActions.runScope({ kind: "section", section }); } }];
  }
  return [];
}
