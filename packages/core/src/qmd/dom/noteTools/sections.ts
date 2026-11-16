// The Tools column's titled sections and two of them: Problems (the problem outputs of every item editor, each revealing its output, shown only while
// there is one) and Outline (the note outline of every editor). Sessions, the third, is in sessions.ts.
import { renderElement } from "../../../ui/dom/index.js";
import type { NoteBarEditor } from "../noteBar.js";
import { renderBadge, renderNoteOutline } from "../noteOutline.js";

/** A section of the column: its title in bold over its content, with `aside` (a count) at the title's end. */
export function toolsSection(title: string, aside: readonly HTMLElement[], ...children: HTMLElement[]): HTMLElement {
  return renderElement("section", { class: "qmd-note-tools-section", "aria-label": title },
    renderElement("div", { class: "qmd-note-tools-section-head" }, renderElement("h3", { class: "qmd-note-tools-section-title" }, title), ...aside), ...children);
}

/** A muted line of a section: an empty state or a note under a list. */
export const toolsNote = (text: string): HTMLElement => renderElement("p", { class: "qmd-note-tools-empty" }, text);

/**
 * The Problems section of every editor's problem outputs, each a row of its badge and its cell's label that reveals the output on a click. render()
 * rebuilds the rows only when they changed; the section is in the DOM only while there is a problem, placed before `before`.
 */
export function problemsSection(editors: () => readonly NoteBarEditor[]): { el: HTMLElement; render(before: HTMLElement): void } {
  const list = renderElement("div", { class: "qmd-note-tools-list", role: "list", "aria-label": "Problems" });
  const count = renderElement("span", { class: "qmd-note-tools-count" });
  const el = toolsSection("Problems", [count], list);
  let shown = "";
  function render(before: HTMLElement): void {
    const rows = editors().flatMap((editor) => editor.handle.problems().map((entry) => ({ editor, entry })));
    if (rows.length === 0) el.remove();
    else if (el.nextElementSibling !== before) before.before(el);
    const signature = JSON.stringify(rows.map(({ editor, entry }) => [editor.itemId, entry]));
    if (signature === shown) return;
    shown = signature;
    count.textContent = rows.length > 0 ? String(rows.length) : "";
    list.replaceChildren(...rows.map(({ editor, entry }) => {
      const button = renderElement("button", { class: `qmd-note-tools-problem is-${entry.problem}`, type: "button" },
        renderBadge(entry.problem), renderElement("span", { class: "qmd-note-tools-problem-label" }, entry.label));
      button.addEventListener("click", () => editor.handle.reveal(entry.pos));
      return renderElement("div", { role: "listitem" }, button);
    }));
  }
  return { el, render };
}

/** The Outline section: the note outline of every editor; refresh() asks it to re-read them. */
export function outlineSection(editors: () => readonly NoteBarEditor[]): { el: HTMLElement; refresh(): void; destroy(): void } {
  const host = renderElement("div", { class: "qmd-note-tools-outline" });
  const el = toolsSection("Outline", [], host);
  el.classList.add("is-outline");
  const outline = renderNoteOutline(host, editors);
  return { el, refresh: () => outline.refresh(), destroy: () => outline.destroy() };
}
