// The editor handle's tool members (plan note-tools D7): a coalesced change signal, the console column's saved state and adding a code cell at the
// caret, so the column follows and edits the editor without reaching into its node views.
import { Selection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { CELL_END_EVENT } from "./cellRunStatus.js";
import { watchCurrentBlock } from "./currentBlock.js";
import { setToolsStateOf, toolsStateOf } from "./foldPlugin.js";
import type { NoteToolsState } from "../noteViewState.js";
import { OUTLINE_CHANGE_EVENT } from "./noteOutline.js";
import { insertBlocksAfterCaret, markdownBlocks } from "./insertBlock.js";

export interface EditorTools {
  /** Calls `listener` at most once per animation frame after the caret's block, the document, a cell's run end or an output's problem class changes; @returns what unsubscribes. */
  onToolsChange(listener: () => void): () => void;
  /** The item's Tools column (open, width), saved through `viewState` like the folds (plan note-tools D5). */
  toolsState(): NoteToolsState;
  setToolsState(state: NoteToolsState): void;
  /** Adds a `language` code cell holding `code` after the caret's block (in place of an empty paragraph), or with `at` 'end' at the end of the item,
   * and scrolls to it; false in Source mode, read-only, or where it cannot go. */
  insertCell(language: string, code: string, at?: "caret" | "end"): boolean;
}

/** The fenced code cell of `code`, its fence one backtick longer than the longest run of backticks inside, so the code never closes it. */
export function cellMarkdown(language: string, code: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}{${language}}\n${code.replace(/\s+$/, "")}\n${fence}\n`;
}

/** What the tool members read of the editor's session. */
export interface ToolsSession { readonly view: EditorView; readonly mode: "visual" | "source"; readonly destroyed: boolean }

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
    toolsState: () => toolsStateOf(view),
    setToolsState(state) { if (!session.destroyed) setToolsStateOf(view, state); },
    insertCell(language, code, at = "caret") {
      if (!isVisual(session) || !view.editable) return false;
      if (at === "end") view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
      return insertBlocksAfterCaret(markdownBlocks(cellMarkdown(language, code)))(view.state, view.dispatch.bind(view));
    },
  };
}
