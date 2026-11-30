// The editor handle's tool members (plan note-tools D7): a coalesced change signal, the Tools column's saved state, adding a code cell or a box at
// the caret, and the Format tab's review and structure, so the column follows and edits the editor without reaching into its node views.
import { Selection, type EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { CELL_END_EVENT } from "./cellRunStatus.js";
import { watchCurrentBlock } from "./currentBlock.js";
import { setToolsStateOf, toolsStateOf } from "./foldPlugin.js";
import type { NoteToolsState } from "../noteViewState.js";
import { OUTLINE_CHANGE_EVENT } from "./noteOutline.js";
import { insertBlocksAfterCaret, markdownBlocks } from "./insertBlock.js";
import { boxMarkdown } from "./boxKinds.js";
import { fixDoc, reviewDoc, type FormatIssue } from "./formatReview.js";
import { moveSection, moveSectionBefore, moveSectionToEnd, renameHeading, sectionsOf, shiftSection, type SectionEntry } from "./noteStructure.js";
import { qmdSchema } from "../editor/index.js";

export interface EditorTools {
  /** Calls `listener` at most once per animation frame after the caret's block, the document, a cell's run end or an output's problem class changes; @returns what unsubscribes. */
  onToolsChange(listener: () => void): () => void;
  /** The item's Tools column (open, width), saved through `viewState` like the folds (plan note-tools D5). */
  toolsState(): NoteToolsState;
  setToolsState(state: NoteToolsState): void;
  /** Adds a `language` code cell holding `code` after the caret's block (in place of an empty paragraph), or with `at` 'end' at the end of the item,
   * and scrolls to it; false in Source mode, read-only, or where it cannot go. */
  insertCell(language: string, code: string, at?: "caret" | "end"): boolean;
  /** Puts the top-level blocks the selection spans in a new box of `kind` (BOX_KINDS), or with nothing selected adds an empty one after the caret's
   * block (or with `at` 'end' at the end) and puts the caret in it; false in Source mode, read-only, or where it cannot go. */
  insertBox(kind: string, at?: "caret" | "end"): boolean;
  /** The Format tab's review: what is untidy, each with its fix; [] in Source mode. */
  formatIssues(): FormatIssue[];
  /** Applies the fixes of the issues whose ids are given (every one without); @returns how many. */
  fixIssues(ids?: readonly string[]): number;
  /** The top-level sections (a heading and the blocks under it); [] in Source mode. */
  structure(): SectionEntry[];
  moveSection(pos: number, dir: -1 | 1): boolean;
  moveSectionBefore(pos: number, target: number): boolean;
  moveSectionToEnd(pos: number): boolean;
  shiftSection(pos: number, delta: -1 | 1): boolean;
  renameHeading(pos: number, text: string): void;
}

/** The new box of `kind` holding `blocks`, or one empty paragraph (two empty columns for columns). */
function boxNode(kind: string, blocks: readonly ProseNodeLike[]): ProseNodeLike | null {
  const template = markdownBlocks(boxMarkdown(kind, "x"))[0];
  if (template?.type.name !== "div_block") return null;
  const paragraph = qmdSchema.nodes.paragraph!;
  if (kind === "columns") {
    const [first, second] = [template.child(0), template.child(1)];
    return template.type.create({ ...template.attrs, gap: null }, [
      first.type.create({ ...first.attrs, trailing: "" }, blocks.length > 0 ? blocks : [paragraph.create()]), second.type.create({ ...second.attrs, trailing: "" }, [paragraph.create()]),
    ]);
  }
  const content = blocks.length > 0 ? blocks : [paragraph.create()];
  return template.type.validContent(template.type.create(null, content).content) ? template.type.create({ ...template.attrs, gap: null }, content) : null;
}
type ProseNodeLike = ReturnType<typeof markdownBlocks>[number];

/** The top-level blocks [from, to) the selection of `state` spans, when it selects something. */
function selectedBlocks(state: EditorState): { from: number; to: number; blocks: ProseNodeLike[] } | null {
  const { $from, $to, empty } = state.selection;
  if (empty || $from.depth === 0) return null;
  const from = $from.before(1);
  const to = $to.depth === 0 ? $to.pos : $to.after(1);
  const blocks: ProseNodeLike[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => { if (pos >= from && pos < to) blocks.push(node); return false; });
  // The first block takes the box's place, so it starts the box without a gap of its own.
  return { from, to, blocks: blocks.map((node, index) => (index === 0 ? node.type.create({ ...node.attrs, gap: null }, node.content, node.marks) : node)) };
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
    insertBox(kind, at = "caret") {
      if (!isVisual(session) || !view.editable) return false;
      if (at === "end") view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
      const selected = selectedBlocks(view.state);
      const box = boxNode(kind, selected?.blocks ?? []);
      if (!box) return false;
      if (selected) {
        const tr = view.state.tr.replaceWith(selected.from, selected.to, box);
        view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(selected.from + 1))).scrollIntoView());
        return true;
      }
      if (!insertBlocksAfterCaret([box])(view.state, view.dispatch.bind(view))) return false;
      // The insert leaves the caret just after the new box; it goes into the box's first paragraph instead.
      const start = findBoxBefore(view.state, view.state.selection.from);
      if (start !== null) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(start + 1))).scrollIntoView());
      return true;
    },
    formatIssues: () => (isVisual(session) ? reviewDoc(view) : []),
    fixIssues: (ids) => (isVisual(session) && view.editable ? fixDoc(view, ids) : 0),
    structure: () => (isVisual(session) ? sectionsOf(view.state.doc) : []),
    moveSection: (pos, dir) => isVisual(session) && view.editable && moveSection(view, pos, dir),
    moveSectionBefore: (pos, target) => isVisual(session) && view.editable && moveSectionBefore(view, pos, target),
    moveSectionToEnd: (pos) => isVisual(session) && view.editable && moveSectionToEnd(view, pos),
    shiftSection: (pos, delta) => isVisual(session) && view.editable && shiftSection(view, pos, delta),
    renameHeading(pos, text) { if (isVisual(session) && view.editable) renameHeading(view, pos, text); },
    insertCell(language, code, at = "caret") {
      if (!isVisual(session) || !view.editable) return false;
      if (at === "end") view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
      return insertBlocksAfterCaret(markdownBlocks(cellMarkdown(language, code)))(view.state, view.dispatch.bind(view));
    },
  };
}

/** The position of the last top-level box that ends at or before `pos`, else null. */
function findBoxBefore(state: EditorState, pos: number): number | null {
  let found: number | null = null;
  state.doc.forEach((node, at) => { if (node.type.name === "div_block" && at + node.nodeSize <= pos) found = at; });
  return found;
}
