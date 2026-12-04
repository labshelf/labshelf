// The insert points of an editable note (plan notebook-flow D13): a '+' at the end of each top-level block (a cell's after its outputs), shown on hover
// between two short lines; also the empty-note placeholder and the editor's other small plugins.
import type { Node as ProseNode } from "prosemirror-model";
import { NodeSelection, Plugin } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { renderElement, showSectionPanel, type MenuAnchor, type MenuOptions } from "../../ui/dom/index.js";
import { renderIcon } from "../../ui/icons/index.js";
import { toCellLanguage } from "../compute/index.js";
import { qmdSchema } from "../editor/index.js";
import { insertPanel } from "./qmdControls.js";

const { code_cell: codeCell, output: outputNode, paragraph } = qmdSchema.nodes;

/** Whether `doc` is an empty note: one empty paragraph (the placeholder's test). */
export function isEmptyNote(doc: ProseNode): boolean {
  const first = doc.firstChild;
  return doc.childCount === 1 && first !== null && first.type === paragraph && first.content.size === 0;
}

/** The language of the nearest code cell before `pos`, else of the nearest one after it, else 'python'. */
export function noteLanguageAt(doc: import("prosemirror-model").Node, pos: number): string {
  let before: string | undefined;
  let after: string | undefined;
  doc.descendants((node, at) => {
    if (node.type !== codeCell) return true;
    const lang = String(node.attrs.lang ?? "");
    if (at < pos) before = lang;
    else after ??= lang;
    return false;
  });
  return before ?? after ?? "python";
}

/** Where an opened Insert panel puts the focus. */
type MenuFocus = NonNullable<MenuOptions["focus"]>;

/** A click by a pointer (detail > 0) focuses the panel, one from the keyboard (Enter or Space on the button, detail 0) its first choice. */
const focusFor = (event: MouseEvent): MenuFocus => (event.detail > 0 ? "panel" : "first");

/** Keeps ProseMirror out of the events of a widget's own buttons. */
const WIDGET = { stopEvent: () => true, ignoreSelection: true } as const;

/**
 * Opens the insert menu (the chosen language's cell, Equation, Drawing, Text, then the other languages) under `anchor` for the gap at `gapPos()`:
 * a choice first selects the block before the gap, so it lands right after that block.
 */
function showGapMenu(view: EditorView, anchor: HTMLElement, gapPos: () => number | undefined, fromPaper: (() => void) | undefined, focus: MenuFocus): void {
  const pos = gapPos();
  if (pos === undefined) return;
  const language = toCellLanguage(noteLanguageAt(view.state.doc, pos)) ?? "python";
  const place = (): void => {
    const gap = gapPos();
    const before = gap === undefined ? null : view.state.doc.resolve(gap).nodeBefore;
    if (gap !== undefined && before) view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, gap - before.nodeSize)));
  };
  showSectionPanel(anchor, insertPanel(view, { language, place, ...(fromPaper ? { fromPaper } : {}) }), { focus });
}

/**
 * Opens the Insert panel at `anchor` (the round '+' or a point), inserting at the caret; `source` adds Edit Markdown source, `fromPaper` From paper….
 * `focus` "panel" (opened by a pointer) leaves every choice unfocused, so a key pressed right after the click inserts nothing.
 */
export function showInsertMenu(view: EditorView, anchor: HTMLElement | MenuAnchor, source?: () => void, fromPaper?: () => void, focus: MenuFocus = "first"): void {
  const language = toCellLanguage(noteLanguageAt(view.state.doc, view.state.selection.from)) ?? "python";
  showSectionPanel(anchor, insertPanel(view, { language, ...(source ? { source } : {}), ...(fromPaper ? { fromPaper } : {}) }), { focus });
}

/** The round '+' under the text of an editor without a line gutter: it opens the Insert panel at the caret. */
export function renderInsertButton(view: EditorView, source?: () => void, fromPaper?: () => void): HTMLButtonElement {
  const button = renderElement("button", { class: "qmd-editor-insert", type: "button", "aria-haspopup": "dialog", "aria-label": "Insert", title: "Insert", html: renderIcon("plus") });
  // Keeps the caret where it was, so the panel inserts there.
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", (event) => showInsertMenu(view, button, source, fromPaper, focusFor(event)));
  return button;
}

/** The gap at `getPos()`: a strip as wide as the text, with the '+' between its two lines; its menu, under the '+', inserts the chosen block there. */
function renderGap(view: EditorView, getPos: () => number | undefined, fromPaper: (() => void) | undefined): HTMLElement {
  const plus = renderElement("span", { class: "qmd-insert-gap-plus", html: renderIcon("plus") });
  const button = renderElement("button", { class: "qmd-insert-gap", type: "button", "aria-haspopup": "menu", "aria-label": "Insert here", title: "Insert here", contenteditable: "false" }, plus);
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", (event) => showGapMenu(view, plus, getPos, fromPaper, focusFor(event)));
  return button;
}

function decorate(doc: ProseNode, fromPaper: ((view: EditorView) => void) | undefined): DecorationSet {
  const widgets: Decoration[] = [];
  const gap = (pos: number): Decoration => Decoration.widget(pos, (view, getPos) => renderGap(view, getPos, fromPaper && (() => fromPaper(view))), { ...WIDGET, side: -1, key: "qmd-insert-gap" });
  doc.forEach((node, offset, index) => {
    // A cell's outputs stay with it: no gap between them.
    if (index > 0 && node.type !== outputNode) widgets.push(gap(offset));
  });
  widgets.push(gap(doc.content.size));
  return DecorationSet.create(doc, widgets);
}

/**
 * Draws the gap '+' after every block (an empty note's included); mount it on editable views only.
 * `fromPaper` adds From paper… to the gap menus, opening the picker for the view.
 */
export function insertGapPlugin(fromPaper?: (view: EditorView) => void): import("prosemirror-state").Plugin {
  return new Plugin<DecorationSet>({
    state: { init: (_config, state) => decorate(state.doc, fromPaper), apply: (tr, set) => (tr.docChanged ? decorate(tr.doc, fromPaper) : set) },
    props: { decorations(state) { return this.getState(state); } },
  });
}

/** Shows the empty-item placeholder through a node decoration with a class; `hint` adds a quieter second line under it. */
export function placeholderPlugin(text: string, hint?: string): Plugin {
  return new Plugin({
    props: {
      decorations(state) {
        const { doc } = state;
        if (!isEmptyNote(doc)) return null;
        return DecorationSet.create(doc, [Decoration.node(0, doc.firstChild!.nodeSize, { class: "qmd-editor-placeholder", "data-placeholder": text, ...(hint ? { "data-placeholder-hint": hint } : {}) })]);
      },
    },
  });
}

/** Opens links through `onOpenLink` instead of navigating the host page. */
export function linkPlugin(onOpenLink: (href: string) => void): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        click(_view, event) {
          const anchor = (event.target as Element | null)?.closest?.("a[href]");
          if (!anchor) return false;
          event.preventDefault();
          onOpenLink(anchor.getAttribute("href") ?? "");
          return true;
        },
      },
    },
  });
}

/** Remote cursors drawn with classes only: the webview CSP forbids inline styles. */
export function collabCursor(user: { name?: string }): HTMLElement {
  return renderElement("span", { class: "qmd-editor-cursor" }, "⁠", renderElement("span", { class: "qmd-editor-cursor-name", text: user.name ?? "" }), "⁠");
}
