// One note in the notes pane: its place, who wrote it, its text, and editing or deleting it.
import { mountQmdEditor, type QmdEditorHandle } from "../../qmd/dom/index.js";
import { askDialog, renderElement, renderIcon } from "../../ui/dom/index.js";
import type { ViewerNote } from "../viewer/protocol.js";
import { createNoteEditor, type NoteEditor } from "./noteEditor.js";
import { formatDay, formatLines, formatPlace } from "./viewerText.js";

type Fail = (error: string) => void;

export interface NoteCardHandlers {
  onGo(note: ViewerNote): void;
  onEdit(noteId: string, body: string, done: () => void, fail: Fail): void;
  onDelete(noteId: string, done: () => void, fail: Fail): void;
  /** The edit form closed. */
  onEdited(card: NoteCard): void;
  onDeleted(card: NoteCard): void;
}

/** What a click keeps for itself: controls, links, a note's own editing, and text being selected. */
const KEEPS_CLICK = "button, a, input, textarea, select, [contenteditable=true], .sv-note-editor";

const createIconButton = (label: string, icon: "edit" | "trash"): HTMLButtonElement =>
  renderElement("button", { type: "button", class: "ls-icon-btn", "aria-label": label, title: label, html: renderIcon(icon) });

export class NoteCard {
  readonly el: HTMLElement;
  private readonly body = renderElement("div", { class: "sv-note-body" });
  private readonly error = renderElement("div", { class: "sv-error", role: "alert" });
  private readonly view: QmdEditorHandle;
  private editor: NoteEditor | undefined;

  /** `named` shows the file's path with the lines. */
  constructor(readonly note: ViewerNote, named: boolean, private readonly handlers: NoteCardHandlers) {
    const go = renderElement("button", { type: "button", class: "sv-note-place", title: "Go to the lines", text: named ? formatPlace(note) : formatLines(note.lines) });
    const edit = createIconButton("Edit note", "edit");
    const remove = createIconButton("Delete note", "trash");
    go.addEventListener("click", () => handlers.onGo(note));
    edit.addEventListener("click", () => this.edit());
    remove.addEventListener("click", () => void this.remove());
    const meta = [note.symbol, note.author, note.created ? formatDay(note.created) : undefined].filter(Boolean).join(" · ");
    const warning = `${renderIcon("warning")}<span>The text under this note differs from the one it was written on</span>`;
    this.el = renderElement("article", { class: "sv-note", role: "listitem", tabindex: "-1", "data-note": note.id, "aria-label": `Note on ${formatPlace(note)}` },
      renderElement("div", { class: "sv-note-head" }, go, renderElement("span", { class: "sv-spring" }), edit, remove),
      meta ? renderElement("div", { class: "sv-note-meta", text: meta }) : null,
      note.attached ? null : renderElement("div", { class: "sv-differs", html: warning }),
      this.body, this.error);
    // Not a tab stop: the "Go to the lines" button already is one.
    this.el.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : undefined;
      if (this.editor || !target || target.closest(KEEPS_CLICK) || window.getSelection()?.toString()) return;
      handlers.onGo(note);
    });
    this.view = mountQmdEditor(this.body, { body: note.body, readOnly: true, onChange: () => {} });
  }

  /** A card being edited is kept whatever the list shows, so its draft is never lost. */
  isEditing(): boolean { return this.editor !== undefined; }
  shows(note: ViewerNote): boolean { return JSON.stringify(note) === JSON.stringify(this.note); }

  destroy(): void {
    this.editor?.destroy();
    this.view.destroy();
    this.el.remove();
  }

  private edit(): void {
    if (!this.editor) {
      const close = (): void => this.closeEditor();
      this.editor = createNoteEditor({
        label: "Edit note", body: this.note.body, onCancel: close, onSave: (text, fail) => this.handlers.onEdit(this.note.id, text, close, fail),
      });
      this.body.hidden = true;
      this.body.after(this.editor.el);
    }
    this.editor.focus();
  }

  private closeEditor(): void {
    this.editor?.destroy();
    this.editor?.el.remove();
    this.editor = undefined;
    this.body.hidden = false;
    this.handlers.onEdited(this);
  }

  private async remove(): Promise<void> {
    if (!await askDialog("Delete this note?", `The note on ${formatPlace(this.note)} will be deleted.`, "Delete", true)) return;
    this.handlers.onDelete(this.note.id, () => this.handlers.onDeleted(this), (reason) => { this.error.textContent = `The note was not deleted. ${reason}`; });
  }
}
