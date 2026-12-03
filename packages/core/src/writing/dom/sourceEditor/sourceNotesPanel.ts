// The source editor's Notes panel: every note of the project in the reader's notes list, grouped by the file it belongs to, the file in view first.
// The notes are the open comment threads of comments.qmd (each under its commented file) and the items of the notes/ files.
// CONTRACT: documents/contracts/qmd-items.md#source-notes
import type { ILogger } from "../../../ports/index.js";
import { COMMENTS_PATH } from "../../../collab/commentsFile.js";
import { parseItemFile, type ItemFile } from "../../../qmd/item/index.js";
import { isNotedSource, sourceNotePath, sourceOfNotePath, unsupportedNoteFileReply } from "../../../qmd/index.js";
import { unsupportedPaperObjectsReply } from "../../../paperObjects/protocol.js";
import { readerNotes } from "../../../reader/noteMessages.js";
import { HostBridge, type ReaderTransport } from "../../../reader/dom/readerSession.js";
import { NotesTab, type NotesLayout } from "../../../reader/dom/notesTab.js";
import type { ReaderNote, WebviewToHost } from "../../../reader/protocol/index.js";
import { renderIcon } from "../../../ui/index.js";
import { renderElement } from "../../../ui/dom/index.js";

const MODULE = "sourceNotes";
const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 220;
/** The code keeps at least this many px beside the panel while it is dragged. */
const MIN_CODE_WIDTH = 160;
/** The px between the panel's card and the editor's when the page sets no --ls-card-margin, the gap between the code and the PDF. */
const DEFAULT_CARD_GAP = 6;

/** One `.qmd` file of the project, its path relative to the project folder. */
export interface SourceNoteFile { path: string; text: string }

/** The project's note files and its comments.qmd, read and edited by item; paths are relative to the project folder. */
export interface SourceNotesPort {
  /** Every note file of the project (`notes/**.qmd`) and `.labshelf/comments.qmd` when it exists, with their text. */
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
  /** The panel and its resize handle, the children it adds to the container, for a host that rebuilds the container's children. */
  readonly parts: readonly HTMLElement[];
  isOpen(): boolean;
  /** Opens the panel when closed, closes it when open. */
  toggle(): void;
  /** Reads the files again, as after a note or comment changed elsewhere. */
  reload(): Promise<void>;
  dispose(): void;
}

export interface SourceNotesOptions {
  /** The source in view, relative to the project folder. */
  path: string;
  port: SourceNotesPort;
  logger: ILogger;
  /** Called when the panel opens or closes, so the host's toolbar button follows. */
  onToggle?(open: boolean): void;
}

/** Each note with the file it is stored in, the file it is shown under, and for a comment thread the ids of its replies. */
interface Listed { notes: ReaderNote[]; storedIn: Map<string, string>; shownUnder: Map<string, string>; replies: Map<string, string[]> }

const attrOf = (attrs: ReadonlyArray<readonly [string, string]>, key: string): string | undefined => attrs.find(([name]) => name === key)?.[1];

/** The open threads of comments.qmd: their first items, each shown under its commented file, with the ids of their replies. */
function addComments(listed: Listed, file: ItemFile): void {
  const roots = new Map<string, string>();
  for (const segment of file.segments) {
    if (segment.kind !== "item" || attrOf(segment.attrs, "suggestion") !== undefined) continue;
    const thread = attrOf(segment.attrs, "thread");
    if (thread !== undefined) { listed.replies.set(thread, [...(listed.replies.get(thread) ?? []), segment.id]); continue; }
    const commented = attrOf(segment.attrs, "file");
    if (commented && attrOf(segment.attrs, "resolved") !== "true") roots.set(segment.id, commented);
  }
  for (const note of readerNotes(file)) {
    const commented = roots.get(note.id);
    if (commented === undefined) continue;
    listed.notes.push(note);
    listed.storedIn.set(note.id, COMMENTS_PATH);
    listed.shownUnder.set(note.id, commented);
  }
}

function listNotes(files: readonly SourceNoteFile[]): Listed {
  const listed: Listed = { notes: [], storedIn: new Map(), shownUnder: new Map(), replies: new Map() };
  for (const file of files) {
    const parsed = parseItemFile(file.text);
    if (file.path === COMMENTS_PATH) { addComments(listed, parsed); continue; }
    // A source's note file is shown under its source, a note of its own under its own path.
    const under = sourceOfNotePath(file.path) ?? file.path;
    for (const note of readerNotes(parsed)) {
      listed.notes.push(note);
      listed.storedIn.set(note.id, file.path);
      listed.shownUnder.set(note.id, under);
    }
  }
  return listed;
}

/** Groups by file: the file in view first, then the other sources and notes by path; inside a group by creation. */
function fileLayout(path: string, listed: () => Listed, open: SourceNotesPort["openFile"]): NotesLayout {
  const fileOf = (note: ReaderNote): string => listed().shownUnder.get(note.id) ?? "";
  const rank = (file: string): number => (file === path ? 0 : isNotedSource(file) ? 1 : 2);
  return {
    filters: [["all", "All files"], ["file", "This file"]],
    matches: (filter, note) => filter !== "file" || fileOf(note) === path,
    order: (a, b) => {
      const fa = fileOf(a);
      const fb = fileOf(b);
      return rank(fa) - rank(fb) || fa.localeCompare(fb) || a.created.localeCompare(b.created) || a.id.localeCompare(b.id);
    },
    group: (note) => { const file = fileOf(note); return { label: file, current: file === path }; },
    source: (note) => {
      const file = fileOf(note);
      if (file === path || !open) return { label: file, title: file === path ? "A note on this file" : file };
      return { label: file, title: `Open ${file}`, open: () => open(file) };
    },
    emptyHint: "Comments on this project's files and notes written with + show here, grouped by file.",
  };
}

/**
 * The note writes of the reader's notes list, answered here instead of by a reader host: + adds to this source's note file, an edit
 * goes to the file the note is stored in, and deleting a comment removes its replies too. Note files and From paper… are not available, and no cell runs.
 */
function createLocalTransport(options: SourceNotesOptions, listed: () => Listed, reload: () => Promise<void>): ReaderTransport {
  let sink: (msg: unknown) => void = () => undefined;
  const write = (command: string, run: () => Promise<unknown>): void => {
    void run().then(reload).catch((error: unknown) => {
      void options.logger.error(MODULE, error, { command, path: options.path });
      void reload();
    });
  };
  const remove = async (file: string, id: string): Promise<void> => {
    for (const reply of listed().replies.get(id) ?? []) await options.port.removeItem(file, reply);
    await options.port.removeItem(file, id);
  };
  const storedIn = (id: string): string | undefined => listed().storedIn.get(id);
  return {
    listen: (next) => { sink = next; },
    post: (msg: WebviewToHost) => {
      switch (msg.command) {
        case "addNote": write(msg.command, () => options.port.addItem(sourceNotePath(options.path), msg.body)); return;
        case "editNote": { const file = storedIn(msg.id); if (file) write(msg.command, () => options.port.editItem(file, msg.id, msg.body)); return; }
        case "removeNote": { const file = storedIn(msg.id); if (file) write(msg.command, () => remove(file, msg.id)); return; }
        case "noteFile": sink(unsupportedNoteFileReply(msg.request)); return;
        case "paperObjects": sink(unsupportedPaperObjectsReply(msg.request)); return;
        default: return;
      }
    },
  };
}

/** The panel's width: dragged on its right edge, double-click back to the default; the code keeps MIN_CODE_WIDTH beside it. */
function attachResizer(el: HTMLElement, container: HTMLElement, setWidth: (width: number) => void): HTMLElement {
  const resizer = renderElement("div", { class: "ls-source-notes-resizer", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize notes" });
  resizer.addEventListener("pointerdown", (down) => {
    down.preventDefault();
    resizer.setPointerCapture(down.pointerId);
    const left = el.getBoundingClientRect().left;
    const move = (event: PointerEvent): void => { setWidth(Math.min(Math.max(event.clientX - left, MIN_WIDTH), container.clientWidth - MIN_CODE_WIDTH)); };
    const up = (): void => { resizer.removeEventListener("pointermove", move); resizer.removeEventListener("pointerup", up); container.classList.remove("ls-notes-resizing"); };
    container.classList.add("ls-notes-resizing");
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up);
  });
  resizer.addEventListener("dblclick", () => setWidth(DEFAULT_WIDTH));
  return resizer;
}

/**
 * Mounts the Notes panel, closed, as a column at the left of `container`: while open the container's other children (the toolbar and
 * the code) move right by its width, as the reader's sidebar moves the paper. Filled, it covers the container.
 */
export function mountSourceNotesPanel(container: HTMLElement, options: SourceNotesOptions): SourceNotesPanel {
  let listed: Listed = { notes: [], storedIn: new Map(), shownUnder: new Map(), replies: new Map() };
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
  const tab = new NotesTab(host, () => undefined, () => 0, undefined, undefined, "", fileLayout(options.path, () => listed, options.port.openFile));
  const full = renderElement("button", { class: "rd-btn rd-btn-sm", type: "button", title: "Fill the editor", "aria-label": "Fill the editor", "aria-pressed": "false", html: renderIcon("arrow-diagonal") });
  const close = renderElement("button", { class: "rd-btn rd-btn-sm", type: "button", title: "Close notes", "aria-label": "Close notes", html: renderIcon("x") });
  const head = renderElement("div", { class: "ls-source-notes-head" }, renderElement("span", { class: "ls-source-notes-title" }, "Notes"), full, close);
  const el = renderElement("aside", { class: "ls-source-notes", "aria-label": "Notes", hidden: true }, head, tab.el);
  // An open note's bar stands in for the panel's header, and Fill and Close move to its end while it does.
  tab.onEditingChange = (bar) => {
    head.hidden = bar !== null;
    if (bar) { bar.end.append(full, close); } else { head.append(full, close); }
  };
  tab.el.hidden = false;
  if (getComputedStyle(container).position === "static") container.style.position = "relative";
  const basePadding = parseFloat(getComputedStyle(container).paddingLeft) || 0;
  // The gap is one card margin, as the divider between the code and the PDF.
  const gap = parseFloat(getComputedStyle(container).getPropertyValue("--ls-card-margin")) || DEFAULT_CARD_GAP;
  let width = DEFAULT_WIDTH;
  let open = false;
  const layout = (): void => {
    el.style.width = `${width}px`;
    container.style.setProperty("--ls-notes-w", `${width}px`);
    container.style.setProperty("--ls-notes-gap", `${gap}px`);
    if (open) container.style.paddingLeft = `${basePadding + width + gap}px`; else container.style.removeProperty("padding-left");
  };
  // The panel is a card of its own beside the editor's, as the reader's sidebar beside its paper: while it is open the container's
  // own card look (fill, border, radius, shadow) is drawn only to the right of the gap, and the panel takes the same look.
  const takeCardLook = (): void => {
    const style = getComputedStyle(container);
    container.style.setProperty("--ls-notes-card-bg", style.backgroundColor);
    container.style.setProperty("--ls-notes-card-border", `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`);
    container.style.setProperty("--ls-notes-card-radius", style.borderTopLeftRadius);
    container.style.setProperty("--ls-notes-card-shadow", style.boxShadow);
  };
  const resizer = attachResizer(el, container, (next) => { width = next; layout(); });
  resizer.hidden = true;
  container.prepend(el, resizer);
  const setOpen = (next: boolean): void => {
    if (next === open) return;
    if (next) takeCardLook();
    open = next;
    el.hidden = !open;
    resizer.hidden = !open;
    container.classList.toggle("ls-notes-open", open);
    container.classList.toggle("ls-notes-full", open && el.classList.contains("is-full"));
    layout();
    // Opening reads the files again, so notes and comments written elsewhere since show.
    if (open) { tab.onShow(); void reload(); } else { tab.onHide(); }
    options.onToggle?.(open);
  };
  full.addEventListener("click", () => {
    const filled = el.classList.toggle("is-full");
    tab.setFilled(filled);
    container.classList.toggle("ls-notes-full", filled);
    full.setAttribute("aria-pressed", String(filled));
    full.title = filled ? "Show the code beside the notes" : "Fill the editor";
    full.setAttribute("aria-label", full.title);
  });
  close.addEventListener("click", () => setOpen(false));
  return {
    el,
    parts: [el, resizer],
    isOpen: () => open,
    toggle: () => setOpen(!open),
    reload: () => (open ? reload() : Promise.resolve()),
    dispose: () => { disposed = true; tab.onHide(); el.remove(); resizer.remove(); container.style.removeProperty("padding-left"); container.classList.remove("ls-notes-full", "ls-notes-open"); },
  };
}
