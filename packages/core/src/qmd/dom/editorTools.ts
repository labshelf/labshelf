// The editor handle's tool members (plan note-tools D7): the note's problems, a coalesced change signal and the Tools column's saved state, so a sidebar
// reads the editor without reaching into its node views.
import type { EditorView } from "prosemirror-view";
import type { Node as ProseNode } from "prosemirror-model";
import { CELL_END_EVENT } from "./cellRunStatus.js";
import { positionLabel } from "./cellLine.js";
import { watchCurrentBlock } from "./currentBlock.js";
import { setToolsStateOf, toolsStateOf } from "./foldPlugin.js";
import type { NoteToolsState } from "../noteViewState.js";
import { readCellLabel } from "./outputView.js";
import { OUTLINE_CHANGE_EVENT } from "./noteOutline.js";
import { outputProblem, type OutputProblem } from "./problemNav.js";
import { cellGroup } from "./qmdBlocks.js";

/** A top-level output with a problem, labelled with its cell's label. */
export interface ProblemEntry { pos: number; label: string; problem: OutputProblem }

export interface EditorTools {
  /** Calls `listener` at most once per animation frame after the caret's block, the document, a cell's run end or an output's problem class changes; @returns what unsubscribes. */
  onToolsChange(listener: () => void): () => void;
  /** The problem outputs in document order; [] in Source mode. */
  problems(): ProblemEntry[];
  /** The item's Tools column (open, width), saved through `viewState` like the folds (plan note-tools D5). */
  toolsState(): NoteToolsState;
  setToolsState(state: NoteToolsState): void;
}

/** What the tool members read of the editor's session. */
export interface ToolsSession { readonly view: EditorView; readonly mode: "visual" | "source"; readonly destroyed: boolean }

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

/** The tool members of the handle of `session`'s editor mounted in `root`. */
export function toolMembers(session: ToolsSession, root: HTMLElement): EditorTools {
  const { view } = session;
  const listeners = new Set<() => void>();
  const changed = coalesced(listeners);
  // A cell's run end does not bubble, so the editor listens in the capture phase.
  view.dom.addEventListener(CELL_END_EVENT, changed, true);
  watchCurrentBlock(view, changed);
  root.addEventListener(OUTLINE_CHANGE_EVENT, changed);

  return {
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
    toolsState: () => toolsStateOf(view),
    setToolsState(state) { if (!session.destroyed) setToolsStateOf(view, state); },
  };
}
