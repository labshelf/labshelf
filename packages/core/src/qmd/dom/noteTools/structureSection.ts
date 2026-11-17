// The Format tab's Structure: the note's headings as a tree to shape it by. A click goes to the section; dragging a row (or Alt+↑↓) moves the whole
// section; Alt+←→ or the row's arrows promote or demote it with every heading inside; a double-click (or F2) renames the heading in place.
import { renderElement } from "../../../ui/dom/index.js";
import { renderIcon, type IconName } from "../../../ui/icons/index.js";
import type { NoteBarEditor } from "../noteBar.js";
import type { SectionEntry } from "../noteStructure.js";
import { formatSection, keepFocus } from "./formatParts.js";

export interface StructureView { readonly el: HTMLElement; render(): void }

const DRAG_TYPE = "application/x-labshelf-section";

function actionButton(icon: IconName, label: string, enabled: boolean, onClick: () => void): HTMLButtonElement {
  const button = keepFocus(renderElement("button", { class: "qmd-structure-action", type: "button", title: label, "aria-label": label, html: renderIcon(icon) }));
  button.disabled = !enabled;
  button.tabIndex = -1;
  button.addEventListener("click", (event) => { event.stopPropagation(); onClick(); });
  return button;
}

/** The Structure section over `editors`. */
export function structureSection(editors: () => readonly NoteBarEditor[]): StructureView {
  const tree = renderElement("div", { class: "qmd-structure", role: "tree", "aria-label": "Structure" });
  const el = formatSection("Structure", [renderElement("span", { class: "qmd-format-hint" }, "Drag to reorder")], tree);
  let shown = "";
  /** The row to focus after a change re-renders the tree: its item and heading text. */
  let refocus: { itemId: string; text: string } | null = null;
  let dragging: { itemId: string; pos: number } | null = null;

  function rename(title: HTMLElement, editor: NoteBarEditor, entry: SectionEntry): void {
    const input = renderElement("input", { class: "qmd-structure-input", type: "text", value: entry.text, "aria-label": "Heading" });
    let finished = false;
    const finish = (commit: boolean): void => {
      if (finished) return;
      finished = true;
      refocus = { itemId: editor.itemId, text: commit ? input.value.trim() : entry.text };
      if (commit && input.value.trim() !== entry.text) editor.handle.renameHeading(entry.pos, input.value);
      shown = "";
      render();
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); finish(true); }
      if (event.key === "Escape") { event.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", () => finish(true));
    title.replaceWith(input);
    input.focus();
    input.select();
  }

  function row(editor: NoteBarEditor, entry: SectionEntry, depth: number): HTMLElement {
    const act = (change: () => boolean): void => { refocus = { itemId: editor.itemId, text: entry.text }; change(); };
    const title = renderElement("button", { class: "qmd-structure-title", type: "button", title: "Go to this section · double-click to rename" },
      entry.text || renderElement("em", {}, "Untitled"));
    title.addEventListener("click", () => { editor.handle.reveal(entry.pos); editor.handle.focus(); });
    title.addEventListener("dblclick", (event) => { event.preventDefault(); rename(title, editor, entry); });
    title.addEventListener("keydown", (event) => {
      if (event.key === "F2") { event.preventDefault(); rename(title, editor, entry); return; }
      if (!event.altKey) return;
      const moves: Record<string, () => boolean> = {
        ArrowUp: () => editor.handle.moveSection(entry.pos, -1), ArrowDown: () => editor.handle.moveSection(entry.pos, 1),
        ArrowLeft: () => editor.handle.shiftSection(entry.pos, -1), ArrowRight: () => editor.handle.shiftSection(entry.pos, 1),
      };
      const move = moves[event.key];
      if (move) { event.preventDefault(); act(move); }
    });
    const actions = renderElement("span", { class: "qmd-structure-actions" },
      actionButton("chevron-left", "Promote (Alt+←)", entry.canPromote, () => act(() => editor.handle.shiftSection(entry.pos, -1))),
      actionButton("chevron-right", "Demote (Alt+→)", entry.canDemote, () => act(() => editor.handle.shiftSection(entry.pos, 1))),
      actionButton("chevron-up", "Move up (Alt+↑)", entry.canUp, () => act(() => editor.handle.moveSection(entry.pos, -1))),
      actionButton("chevron-down", "Move down (Alt+↓)", entry.canDown, () => act(() => editor.handle.moveSection(entry.pos, 1))));
    const el = renderElement("div", { class: "qmd-structure-row", role: "treeitem", "aria-level": String(entry.level), draggable: "true",
      "data-item": editor.itemId, "data-pos": String(entry.pos), "data-level": String(entry.level), style: `--depth: ${depth}` },
    renderElement("span", { class: "qmd-structure-grip", "aria-hidden": "true" }),
    renderElement("span", { class: "qmd-structure-level" }, `H${entry.level}`), title, actions);
    el.addEventListener("dragstart", (event) => {
      dragging = { itemId: editor.itemId, pos: entry.pos };
      event.dataTransfer?.setData(DRAG_TYPE, String(entry.pos));
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
      el.classList.add("is-dragging");
    });
    el.addEventListener("dragend", () => { dragging = null; el.classList.remove("is-dragging"); clearDrop(); });
    dropTarget(el, editor, () => entry.pos);
    return el;
  }

  function clearDrop(): void {
    for (const target of tree.querySelectorAll(".is-drop")) target.classList.remove("is-drop");
  }

  /** Makes `target` take a dragged section of the same item, before the section at `pos()` (or at the end without one). */
  function dropTarget(target: HTMLElement, editor: NoteBarEditor, pos: () => number | null): void {
    const accepts = (): boolean => dragging !== null && dragging.itemId === editor.itemId && dragging.pos !== pos();
    target.addEventListener("dragover", (event) => {
      if (!accepts()) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      clearDrop();
      target.classList.add("is-drop");
    });
    target.addEventListener("dragleave", () => target.classList.remove("is-drop"));
    target.addEventListener("drop", (event) => {
      if (!accepts() || !dragging) return;
      event.preventDefault();
      const from = dragging.pos;
      const to = pos();
      const text = editor.handle.structure().find((entry) => entry.pos === from)?.text ?? "";
      refocus = { itemId: editor.itemId, text };
      clearDrop();
      if (to === null) editor.handle.moveSectionToEnd(from); else editor.handle.moveSectionBefore(from, to);
    });
  }

  function render(): void {
    const items = editors().map((editor) => ({ editor, entries: editor.handle.structure() }));
    const signature = JSON.stringify(items.map(({ editor, entries }) => [editor.itemId, entries]));
    if (signature === shown) { restoreFocus(); return; }
    shown = signature;
    const withHeadings = items.filter(({ entries }) => entries.length > 0);
    if (withHeadings.length === 0) {
      tree.replaceChildren(renderElement("p", { class: "qmd-format-empty" }, "No headings yet. Start a line with # to make one, ## for a subsection."));
      return;
    }
    tree.replaceChildren(...withHeadings.flatMap(({ editor, entries }) => {
      const top = Math.min(...entries.map((entry) => entry.level));
      const end = renderElement("div", { class: "qmd-structure-end", "aria-hidden": "true" });
      dropTarget(end, editor, () => null);
      const label = withHeadings.length > 1 ? [renderElement("div", { class: "qmd-structure-item" }, `Item ${items.findIndex((item) => item.editor === editor) + 1}`)] : [];
      return [...label, ...entries.map((entry) => row(editor, entry, entry.level - top)), end];
    }));
    restoreFocus();
  }

  /** After a move, a promotion or a rename, the row the change was made from takes the focus back. */
  function restoreFocus(): void {
    if (!refocus) return;
    const wanted = refocus;
    const match = [...tree.querySelectorAll<HTMLElement>(".qmd-structure-row")].find((candidate) =>
      candidate.dataset.item === wanted.itemId && candidate.querySelector(".qmd-structure-title")?.textContent === wanted.text);
    if (!match) return;
    refocus = null;
    match.querySelector<HTMLElement>(".qmd-structure-title")?.focus();
    match.classList.add("is-moved");
    setTimeout(() => match.classList.remove("is-moved"), 600);
  }

  return { el, render };
}
