/** What a host gives the source viewer's controller: the pinned files of one item, its notes, and the actions outside the page. */
import type { ItemFile } from "../../qmd/item/index.js";
import type { NewPaperNote, PaperNotesStore } from "../../qmd/paperNotes.js";
import type { ViewerFailure, ViewerFile, ViewerFileContent, ViewerSource } from "./protocol.js";

export type ViewerListing = { status: "ready"; files: ViewerFile[]; /** More files exist than are listed. */ truncated: boolean } | ({ status: "failed" } & ViewerFailure);

/** One item, read only. The paths a method gets are relative and stay inside the item. */
export interface ViewerItemPort {
  source: ViewerSource;
  /** The files of the pinned version; a repo that is not on this computer is fetched first. */
  listFiles(signal: AbortSignal): Promise<ViewerListing>;
  readFile(path: string, signal: AbortSignal): Promise<ViewerFileContent>;
  /** Content hash by path, the same hash for every item; a file that cannot be read is left out. */
  hashFiles(paths: readonly string[], signal: AbortSignal): Promise<ReadonlyMap<string, string>>;
  /** The item's notes.qmd; an empty file when it has none. */
  readNotes(): Promise<ItemFile>;
}

/** Writes to the item's notes.qmd, each a change of one item on the text stored at that moment. */
export interface ViewerNoteWrites {
  add(note: NewPaperNote): Promise<unknown>;
  /** Rejects, writing nothing, when the stored body is no longer `expected`. */
  edit(noteId: string, body: string, expected: string): Promise<void>;
  remove(noteId: string, expected: string): Promise<void>;
}

export interface ViewerHostPort extends ViewerItemPort {
  notes: ViewerNoteWrites;
  /** Written on a new note; absent where the host does not name its user. */
  author?: string;
  /** Another item of `source.otherVersions`; undefined when the library no longer has it. */
  otherVersion(id: string): Promise<ViewerItemPort | undefined>;
  checkForUpdate(): Promise<{ status: "checked"; commit: string; tag?: string; changed: boolean } | ({ status: "failed" } & ViewerFailure)>;
  /** Gets the pinned files again after a failure. @returns why it could not */
  fetchSnapshot(signal: AbortSignal): Promise<ViewerFailure | undefined>;
  copyText(text: string): Promise<void>;
  openLink(url: string): Promise<void>;
  openVersion(id: string): Promise<void>;
  /** Tells the user and the log about a failure that no request of the page is waiting for. */
  report(action: string, error: unknown): void;
}

/** The item's notes through the library's notes store, which queues every change of one file. */
export function createViewerNoteWrites(store: Pick<PaperNotesStore, "addItem" | "editItem" | "removeItem">, itemId: string): ViewerNoteWrites {
  return {
    add: (note) => store.addItem(itemId, note),
    edit: (noteId, body, expected) => store.editItem(itemId, noteId, body, expected),
    remove: (noteId, expected) => store.removeItem(itemId, noteId, expected),
  };
}
