// The speaker notes of a talk's selected slide, under the page: a row that folds, and a field written to the source when it is committed
// (it loses the focus, or Mod+Enter).
import { renderElement, renderIcon } from "../../../ui/dom/index.js";

/** What the field shows: the selected slide's note, or why there is none to edit (the preamble, a section divider, no slide). */
type NotesView = { key: string; note: string } | { hint: string };

interface NotesHooks {
  /** Whether the field starts open. */
  open: boolean;
  /** The fold was toggled. */
  onToggle(open: boolean): void;
  /** Writes the selected slide's note ("" removes it); a string says why it was not written. */
  commit(note: string): string | undefined;
}

export interface NotesField {
  element: HTMLElement;
  render(view: NotesView): void;
}

export function createNotesField(hooks: NotesHooks): NotesField {
  const input = renderElement("textarea", { class: "dw-notes-input", "aria-label": "Speaker notes" });
  const state = renderElement("span", { class: "dw-notes-state" });
  const message = renderElement("p", { class: "dw-notes-message", role: "status" });
  const head = renderElement("button", { type: "button", class: "dw-notes-head", html: renderIcon("chevron-down") });
  head.append(renderElement("span", { class: "dw-notes-title", text: "Speaker notes" }), state);
  const element = renderElement("section", { class: "dw-notes" }, head, input, message);
  // The slide and the note the source held at the last render: a commit writes only a text that differs from it.
  let shown: NotesView = { hint: "" };
  let open = hooks.open;

  const fold = (): void => {
    head.setAttribute("aria-expanded", String(open));
    input.hidden = !open;
    message.hidden = !open;
  };
  head.addEventListener("click", () => { open = !open; fold(); hooks.onToggle(open); if (open && !input.disabled) input.focus(); });
  fold();

  const commit = (): void => {
    if (!("key" in shown)) return;
    const note = input.value.trim();
    message.textContent = note === shown.note ? "" : hooks.commit(note) ?? "";
  };
  input.addEventListener("blur", commit);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); commit(); }
  });

  return {
    element,
    render(view) {
      const before = shown;
      shown = view;
      if (!("key" in view)) {
        input.disabled = true;
        input.value = "";
        input.placeholder = view.hint;
        state.textContent = view.hint;
        message.textContent = "";
        return;
      }
      input.disabled = false;
      input.placeholder = "Speaker notes for this slide";
      state.textContent = view.note ? "This slide has notes" : "No notes";
      const sameSlide = "key" in before && before.key === view.key;
      // The same slide with the same note keeps what the field holds: a text being typed, or one the source refused, with its message.
      if (sameSlide && before.note === view.note) return;
      message.textContent = "";
      // A note typed in the code reaches the field unless the field is being typed in.
      if (!sameSlide || document.activeElement !== input) input.value = view.note;
    },
  };
}
