// The source editor's Notes panel: every note of the project in the reader's notes list, grouped by the file it belongs to, the file in view first.
// CONTRACT: documents/contracts/qmd-items.md#source-notes
import type { ILogger } from "../../../ports/index.js";
import { formatError } from "../../../errors/index.js";
import { parseItemFile } from "../../../qmd/item/index.js";
import { isNotedSource, sourceNotePath, sourceOfNotePath, unsupportedNoteFileReply } from "../../../qmd/index.js";
import { unsupportedPaperObjectsReply } from "../../../paperObjects/protocol.js";
import { readerNotes } from "../../../reader/noteMessages.js";
import { HostBridge, type ReaderTransport } from "../../../reader/dom/readerSession.js";
import { NotesTab, type NotesLayout } from "../../../reader/dom/notesTab.js";
import type { ReaderNote, WebviewToHost } from "../../../reader/protocol/index.js";
import { renderIcon } from "../../../ui/index.js";
import { renderElement } from "../../../ui/dom/index.js";

const MODULE = "sourceNotes";

/** One `.qmd` note file of the project, its path relative to the project folder. */
export interface SourceNoteFile { path: string; text: string }

/** The project's note files, read and edited by item; paths are relative to the project folder. */
export interface SourceNotesPort {
  /** Every note file of the project (`notes/**.qmd`) with its text. */
  list(): Promise<SourceNoteFile[]>;
  /** Appends an item, creating the file when it does not exist; @returns the item id. */
  addItem(path: string, body: string): Promise<string>;
  editItem(path: string, id: string, body: string): Promise<void>;
  removeItem(path: string, id: string): Promise<void>;
  /** Opens a project file in its editor tab; without it a note's place button opens nothing. */
  openFile?(path: string): void;
}

export interface SourceNotesPanel {
  readonly el: HTMLElement;
  isOpen(): boolean;
  /** Opens the panel when closed, closes it when open. */
  toggle(): void;
  /** Reads the note files again, as after a note file changed on disk. */
  reload(): Promise<void>;
  dispose(): void;
}

export interface SourceNotesOptions {
  /** The source in view, relative to the project folder. */
  path: string;
  port: SourceNotesPort;
  logger: ILogger;
  /** The element the panel opens below, such as the editor's toolbar; without it the panel starts at the container's top. */
  below?(): HTMLElement | null | undefined;
  /** Called when the panel opens or closes, so the host's toolbar button follows. */
  onToggle?(open: boolean): void;
}

interface Listed { notes: ReaderNote[]; fileOf: Map<string, string> }

/** @returns the items of every file as notes, and the file of each id. */
function listNotes(files: readonly SourceNoteFile[]): Listed {
  const notes: ReaderNote[] = [];
  const fileOf = new Map<string, string>();
  for (const file of files) {
    for (const note of readerNotes(parseItemFile(file.text))) {
      fileOf.set(note.id, file.path);
      notes.push(note);
    }
  }
  return { notes, fileOf };
}

/** The file a note's group is named after: its source, or the note file itself for a note of its own. */
const groupFile = (notePath: string): string => sourceOfNotePath(notePath) ?? notePath;

/** Groups by file: the file in view first, then the other sources and notes by path; inside a group by creation. */
function fileLayout(path: string, fileOf: () => ReadonlyMap<string, string>, open: SourceNotesPort["openFile"]): NotesLayout {
  const fileOfNote = (note: ReaderNote): string => groupFile(fileOf().get(note.id) ?? "");
  const rank = (file: string): number => (file === path ? 0 : isNotedSource(file) ? 1 : 2);
  return {
    filters: [["all", "All files"], ["file", "This file"]],
    matches: (filter, note) => filter !== "file" || fileOfNote(note) === path,
    order: (a, b) => {
      const fa = fileOfNote(a);
      const fb = fileOfNote(b);
      return rank(fa) - rank(fb) || fa.localeCompare(fb) || a.created.localeCompare(b.created) || a.id.localeCompare(b.id);
    },
    group: (note) => { const file = fileOfNote(note); return { label: file, current: file === path }; },
    source: (note) => {
      const file = fileOfNote(note);
      if (file === path || !open) return { label: file, title: file === path ? "A note on this file" : file };
      return { label: file, title: `Open ${file}`, open: () => open(file) };
    },
    emptyHint: "Press + to write a note on this file. Every note of the project shows here, grouped by its file.",
  };
}

/**
 * The note writes of the reader's notes list, answered here instead of by a reader host: + adds to this source's note file and
 * edits and deletes go to the file the note is in. Note files and From paper… are not available, and no cell runs.
 */
function createLocalTransport(options: SourceNotesOptions, listed: () => Listed, reload: () => Promise<void>): ReaderTransport {
  let sink: (msg: unknown) => void = () => undefined;
  const write = (command: string, run: () => Promise<unknown>): void => {
    void run().then(reload).catch((error: unknown) => {
      void options.logger.error(MODULE, error, { command, path: options.path });
      void reload();
      void options.logger.log("WARN", MODULE, `The note could not be saved: ${formatError(error)}`);
    });
  };
  const fileOf = (id: string): string | undefined => listed().fileOf.get(id);
  return {
    listen: (next) => { sink = next; },
    post: (msg: WebviewToHost) => {
      switch (msg.command) {
        case "addNote": write(msg.command, () => options.port.addItem(sourceNotePath(options.path), msg.body)); return;
        case "editNote": { const file = fileOf(msg.id); if (file) write(msg.command, () => options.port.editItem(file, msg.id, msg.body)); return; }
        case "removeNote": { const file = fileOf(msg.id); if (file) write(msg.command, () => options.port.removeItem(file, msg.id)); return; }
        case "noteFile": sink(unsupportedNoteFileReply(msg.request)); return;
        case "paperObjects": sink(unsupportedPaperObjectsReply(msg.request)); return;
        default: return;
      }
    },
  };
}

/** Mounts the Notes panel, closed, as the first child of `container`, which it covers from the left when open. */
export function mountSourceNotesPanel(container: HTMLElement, options: SourceNotesOptions): SourceNotesPanel {
  let listed: Listed = { notes: [], fileOf: new Map() };
  let disposed = false;
  const reload = async (): Promise<void> => {
    try {
      const next = listNotes(await options.port.list());
      if (disposed) return;
      listed = next;
      tab.show(listed.notes);
    } catch (error) {
      void options.logger.error(MODULE, error, { action: "list", path: options.path });
    }
  };
  const host = new HostBridge(createLocalTransport(options, () => listed, reload));
  const tab = new NotesTab(host, () => undefined, () => 0, undefined, undefined, "", fileLayout(options.path, () => listed.fileOf, options.port.openFile));
  const full = renderElement("button", { class: "rd-btn rd-btn-sm ls-source-notes-full", type: "button", title: "Fill the editor", "aria-label": "Fill the editor", "aria-pressed": "false", html: renderIcon("arrow-diagonal") });
  const close = renderElement("button", { class: "rd-btn rd-btn-sm", type: "button", title: "Close notes", "aria-label": "Close notes", html: renderIcon("x") });
  const head = renderElement("div", { class: "ls-source-notes-head" }, renderElement("span", { class: "ls-source-notes-title" }, "Notes"), full, close);
  const el = renderElement("aside", { class: "ls-source-notes", "aria-label": "Notes", hidden: true }, head, tab.el);
  tab.el.hidden = false;
  if (getComputedStyle(container).position === "static") container.style.position = "relative";
  container.prepend(el);
  let open = false;
  const setOpen = (next: boolean): void => {
    if (next === open) return;
    open = next;
    const below = options.below?.();
    el.style.top = below ? `${below.offsetTop + below.offsetHeight}px` : "";
    el.hidden = !open;
    // Opening reads the files again, so notes written elsewhere since (another tab, the note's own tab) show.
    if (open) { tab.onShow(); void reload(); } else { tab.onHide(); }
    options.onToggle?.(open);
  };
  full.addEventListener("click", () => {
    const filled = el.classList.toggle("is-full");
    full.setAttribute("aria-pressed", String(filled));
    full.title = filled ? "Show the code beside the notes" : "Fill the editor";
    full.setAttribute("aria-label", full.title);
  });
  close.addEventListener("click", () => setOpen(false));
  return {
    el,
    isOpen: () => open,
    toggle: () => setOpen(!open),
    reload: () => (open ? reload() : Promise.resolve()),
    dispose: () => { disposed = true; tab.onHide(); el.remove(); },
  };
}
