// The form a note on lines is written in: the notes' own Markdown editor with Save and Cancel; a failed save keeps what was typed.
import { mountQmdEditor } from "../../qmd/dom/index.js";
import { renderElement } from "../../ui/dom/index.js";

export interface NoteEditorOptions {
  label: string;
  body: string;
  /** Posts the body; `fail` puts the form back with the reason. */
  onSave(body: string, fail: (error: string) => void): void;
  onCancel(): void;
}

export interface NoteEditor { el: HTMLElement; focus(): void; isDirty(): boolean; warn(text: string): void; destroy(): void }

export function createNoteEditor(options: NoteEditorOptions): NoteEditor {
  let draft = options.body;
  let saving = false;
  const host = renderElement("div", { class: "sv-note-input" });
  const error = renderElement("div", { class: "sv-error", role: "alert" });
  const cancel = renderElement("button", { type: "button", class: "ls-btn", text: "Cancel" });
  const save = renderElement("button", { type: "button", class: "ls-btn ls-btn-primary", text: "Save" });
  const el = renderElement("div", { class: "sv-note-editor", role: "group", "aria-label": options.label }, host, error,
    renderElement("div", { class: "sv-note-actions" }, cancel, save));
  const editor = mountQmdEditor(host, { body: options.body, blocks: "text", placeholder: "Write a note…", onChange: (body) => { draft = body; } });
  const read = (): string => { editor.flush(); return draft.trim(); };
  const warn = (text: string): void => { error.textContent = text; editor.focus(); };
  const submit = (): void => {
    if (saving) return;
    const body = read();
    if (!body) { warn("Write something before saving."); return; }
    saving = true;
    save.disabled = true;
    error.textContent = "";
    options.onSave(body, (reason) => { saving = false; save.disabled = false; error.textContent = `The note was not saved. ${reason}`; });
  };
  save.addEventListener("click", submit);
  cancel.addEventListener("click", options.onCancel);
  el.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.stopPropagation(); submit(); }
    // Escape closes only an unchanged form, so a stray key never drops a draft.
    else if (event.key === "Escape" && read() === options.body.trim()) { event.preventDefault(); event.stopPropagation(); options.onCancel(); }
  }, true);
  return { el, focus: () => editor.focus(), isDirty: () => read() !== options.body.trim(), warn, destroy: () => editor.destroy() };
}
