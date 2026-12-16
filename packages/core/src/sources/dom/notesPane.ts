// The notes on a source's lines: those of the open file or of every file, each going to its lines, with adding, editing and deleting.
import { renderElement } from "../../ui/dom/index.js";
import type { ViewerNote, ViewerPlace } from "../viewer/protocol.js";
import { NoteCard, type NoteCardHandlers } from "./noteCard.js";
import { createNoteEditor, type NoteEditor } from "./noteEditor.js";
import { createTabStrip } from "./tabStrip.js";
import { formatPlace } from "./viewerText.js";

type Fail = (error: string) => void;
type Scope = "file" | "all";

export interface NotesPaneHandlers extends Pick<NoteCardHandlers, "onGo" | "onEdit" | "onDelete"> {
  onAdd(place: ViewerPlace, body: string, done: () => void, fail: Fail): void;
  /** A form closed; the focus goes back to the lines. */
  onClosed(): void;
}

export interface NotesPane {
  el: HTMLElement;
  setNotes(notes: readonly ViewerNote[]): void;
  setPath(path: string | undefined): void;
  compose(place: ViewerPlace): void;
  /** Shows a note and focuses it. */
  focusNote(noteId: string): void;
  /** Closes every form and card, for another source: a note may not be saved on a source it was not written for. */
  reset(): void;
  destroy(): void;
}

/** Each note mounts an editor view, so a long list is drawn in steps. */
const PAGE = 50;

const inOrder = (a: ViewerNote, b: ViewerNote): number => a.path.localeCompare(b.path, "en", { numeric: true }) || a.lines.start - b.lines.start;

class NotesList implements NotesPane {
  readonly el: HTMLElement;
  private notes: readonly ViewerNote[] = [];
  private path: string | undefined;
  private scope: Scope = "file";
  private limit = PAGE;
  private composer: { editor: NoteEditor; el: HTMLElement } | undefined;
  private readonly cards = new Map<string, NoteCard>();
  private readonly cardHandlers: NoteCardHandlers;
  private readonly tabs = createTabStrip<Scope>("Which notes to show", [{ id: "file", label: "This file" }, { id: "all", label: "All files" }], (next) => this.setScope(next));
  private readonly composerHost = renderElement("div", { class: "sv-composer" });
  private readonly list = renderElement("div", { class: "sv-notes", role: "list", "aria-label": "Notes" });
  private readonly empty = renderElement("p", { class: "ls-empty-hint sv-empty" });
  private readonly more = renderElement("button", { type: "button", class: "ls-btn", text: "Show more notes" });

  constructor(private readonly handlers: NotesPaneHandlers) {
    this.cardHandlers = {
      onGo: handlers.onGo, onEdit: handlers.onEdit, onDelete: handlers.onDelete,
      onEdited: (card) => { this.draw(); this.cards.get(card.note.id)?.el.focus(); },
      onDeleted: (card) => this.onDeleted(card),
    };
    this.more.addEventListener("click", () => { this.limit += PAGE; this.draw(); });
    this.el = renderElement("div", { class: "sv-pane-body" }, this.tabs.el, this.composerHost, this.list, this.empty, this.more);
    this.draw();
  }

  setNotes(notes: readonly ViewerNote[]): void { this.notes = notes; this.draw(); }

  setPath(path: string | undefined): void {
    if (path === this.path) return;
    this.path = path;
    this.limit = PAGE;
    this.draw();
  }

  compose(place: ViewerPlace): void {
    if (this.composer?.editor.isDirty()) { this.composer.editor.warn("Save or cancel this note before starting another."); return; }
    this.closeComposer();
    const finish = (): void => { this.closeComposer(); this.handlers.onClosed(); };
    const editor = createNoteEditor({ label: "New note", body: "", onCancel: finish, onSave: (body, fail) => this.handlers.onAdd(place, body, finish, fail) });
    const el = renderElement("div", { class: "sv-note" }, renderElement("div", { class: "sv-note-head", text: formatPlace(place) }), editor.el);
    this.composer = { editor, el };
    this.composerHost.append(el);
    this.draw();
    editor.focus();
  }

  focusNote(noteId: string): void {
    const note = this.notes.find((other) => other.id === noteId);
    if (!note) return;
    if (this.scope === "file" && note.path !== this.path) { this.tabs.select("all"); this.setScope("all"); }
    this.limit = Math.max(this.limit, this.shown().indexOf(note) + 1);
    this.draw();
    const el = this.cards.get(noteId)?.el;
    el?.scrollIntoView?.({ block: "nearest" });
    el?.focus();
  }

  reset(): void {
    this.notes = [];
    for (const card of [...this.cards.values()]) this.drop(card);
    this.closeComposer();
  }

  destroy(): void {
    this.composer?.editor.destroy();
    for (const card of [...this.cards.values()]) this.drop(card);
  }

  private shown(): ViewerNote[] {
    return (this.scope === "all" ? [...this.notes] : this.notes.filter((note) => note.path === this.path)).sort(inOrder);
  }

  private drop(card: NoteCard): void { card.destroy(); this.cards.delete(card.note.id); }

  /** A card names its file only among every file's notes, so they are drawn again. */
  private setScope(scope: Scope): void {
    this.scope = scope;
    this.limit = PAGE;
    for (const card of [...this.cards.values()]) if (!card.isEditing()) this.drop(card);
    this.draw();
  }

  private draw(): void {
    const all = this.shown();
    const visible = all.slice(0, this.limit);
    const ids = new Set(visible.map((note) => note.id));
    for (const card of [...this.cards.values()]) if (!ids.has(card.note.id) && !card.isEditing()) this.drop(card);
    const elsewhere = [...this.cards.values()].filter((card) => !ids.has(card.note.id)).map((card) => card.el);
    const els = [...elsewhere, ...visible.map((note) => this.cardOf(note).el)];
    // Moving an element takes the focus from it, so the list changes only when its elements do.
    if (els.length !== this.list.children.length || els.some((el, i) => this.list.children[i] !== el)) this.list.replaceChildren(...els);
    this.more.hidden = all.length <= this.limit;
    this.empty.hidden = els.length > 0 || this.composer !== undefined;
    this.empty.textContent = this.describeEmpty();
  }

  private cardOf(note: ViewerNote): NoteCard {
    const known = this.cards.get(note.id);
    if (known && (known.isEditing() || known.shows(note))) return known;
    if (known) this.drop(known);
    const card = new NoteCard(note, this.scope === "all", this.cardHandlers);
    this.cards.set(note.id, card);
    return card;
  }

  private describeEmpty(): string {
    if (this.scope === "all") return "No notes on this source yet. Select lines of a file and choose Add note.";
    return this.path === undefined ? "Open a file to see its notes." : "No notes on this file yet. Select lines and choose Add note.";
  }

  private onDeleted(card: NoteCard): void {
    const next = (card.el.nextElementSibling ?? card.el.previousElementSibling) as HTMLElement | null;
    this.drop(card);
    this.notes = this.notes.filter((note) => note.id !== card.note.id);
    this.draw();
    if (next) next.focus(); else this.handlers.onClosed();
  }

  private closeComposer(): void {
    this.composer?.editor.destroy();
    this.composer?.el.remove();
    this.composer = undefined;
    this.draw();
  }
}

export function createNotesPane(handlers: NotesPaneHandlers): NotesPane {
  return new NotesList(handlers);
}
