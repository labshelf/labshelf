// The parts the Format tab's sections share: the section frame and a button press that never takes the caret from the note.
import { renderElement } from "../../../ui/dom/index.js";

/** A section of the Format tab: its title, `aside` at the title's end (a count, a button), then its content. */
export function formatSection(title: string, aside: readonly HTMLElement[], ...children: HTMLElement[]): HTMLElement {
  return renderElement("section", { class: "qmd-format-section", "aria-label": title },
    renderElement("div", { class: "qmd-format-head" }, renderElement("h3", { class: "qmd-format-title" }, title), ...aside), ...children);
}

/** A press on `button` keeps the focus where it is, so the note's caret stays put. */
export function keepFocus<T extends HTMLElement>(button: T): T {
  button.addEventListener("mousedown", (event) => event.preventDefault());
  return button;
}

/** The undo shortcut as this platform writes it. */
export function undoKey(): string {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘Z" : "Ctrl+Z";
}
