// The ports of the talk and poster workspace: what a host (the VS Code webview or the browser source tab) gives it, and the state it reports.
import type { DeckKitsPort, DeckOverflowMark } from "../../index.js";
import type { DeckPageMap } from "../../../latex/index.js";
import type { SourceDeckEditing } from "../../../writing/dom/sourceEditor/index.js";
import type { PdfDeckAssets } from "../pdfDeck.js";

/** Visual: structure, stage and properties; Split: the code beside the stage; Code: the editor alone; Grid: every slide of a talk. */
export type DeckWorkspaceMode = "visual" | "split" | "code" | "grid";

/**
 * One problem of a build, where the build located it: `file` is project-relative as a node's `file` is written (absent: the main file),
 * `line` 1-based when the build names one, `message` the build's words and `hint` what usually fixes it, when known.
 */
export interface DeckBuildProblem { file?: string; line?: number; severity: "error" | "warning"; message: string; hint?: string }

/**
 * The last build of the file's root, as the header shows it. `overflow` holds where a LaTeX build found content taller than the page (absent =
 * none); `pageMap` which source unit shipped each page and where each poster block sits, as LabShelf's full LaTeX build writes it (absent =
 * pages are not linked to the source); `problems` the build's errors and warnings (absent = the host does not know them).
 */
export interface DeckBuildState { state: "none" | "building" | "succeeded" | "failed"; errors: number; overflow?: DeckOverflowMark[]; pageMap?: DeckPageMap; problems?: DeckBuildProblem[] }

/** The other files of the project (a talk's included files), by project-relative posix path as `path` is written. */
interface DeckSourceFiles {
  /** The file's text, undefined when it cannot be read. */
  read(path: string): Promise<string | undefined>;
  /** Writes the file's whole text; rejects with a message the workspace shows. */
  write(path: string, text: string): Promise<void>;
  /**
   * Opens the file at a 1-based line in the host's editor, beside the workspace or as a tab of its own: the workspace's tab stays open.
   * Only the Open file action of an included slide's notice calls it. Absent where the host has no way.
   */
  open?(path: string, line: number): void;
  /**
   * Tells the workspace when the cursor moves in another project file the host's editor shows (project-relative path, 1-based line);
   * returns the function that stops. Absent where the host cannot see that cursor.
   */
  onCursor?(listener: (path: string, line: number) => void): () => void;
}

/** Which panels of a talk's Split are open: the speaker notes under the page and the properties beside it. */
export interface DeckWorkspacePanels { notes: boolean; props: boolean }

export interface DeckWorkspacePorts {
  /** The file's project-relative path; its extension gives the format. */
  path: string;
  /** The editor's text and cursor, whole-text edits as one undo step, and range selection. */
  editing: SourceDeckEditing;
  /** The element holding the code editor (its toolbar and text); the workspace moves it into its code pane. */
  editor: HTMLElement;
  /** Tells the workspace when the text or the cursor changes; returns the function that stops. */
  subscribe(listener: { text(): void; cursor(offset: number): void }): () => void;
  /** The built PDF of the file's root: pdf.js assets and the bytes, undefined when it has not been built. */
  pdf: { assets: PdfDeckAssets; read(): Promise<ArrayBuffer | undefined>; createWorker?(workerUrl: string): Worker };
  /**
   * Saves the file and builds its root; `onState` reports each change of the build state, at once with the current one when the host
   * knows it. The first state it reports is the one the host loaded (with the last full build's map), never a placeholder.
   */
  build: { run(): void; onState(listener: (state: DeckBuildState) => void): () => void };
  /** The project's other files; absent, a talk's includes are not followed and the tree is this file's alone. */
  files?: DeckSourceFiles;
  /** Opens the presenter and the audience view on the 1-based PDF `page`: the first page of the selected slide or section divider. */
  present(page: number): void;
  posterPreview(): void;
  exportPdf(): void;
  /** Opens the host's own problems list (the Open in Problems link of the workspace's panel). */
  showProblems(): void;
  /** Picks an image of the project and gives its path relative to the file's folder; absent, figures are written with a placeholder path. */
  pickImage?(): Promise<string | undefined>;
  /**
   * Gives the path, relative to the file's folder, of an image dropped on the workspace: `uris` from a uri list (VS Code's Explorer),
   * `files` the LabShelf project-file payloads as dragged (the host refuses another project's file); undefined refuses the drop (not an
   * image, not one the format takes). VS Code copies an image from outside the project into figures/ beside the file and gives that
   * path. Absent, the workspace takes no file drops.
   */
  dropImage?(drop: { uris: string[]; files: Array<{ projectId: string; path: string }> }): Promise<string | undefined>;
  /**
   * Compiles a build copy of the deck (the source in a candidate style, never the user's file) and gives its PDF, or undefined when it could not.
   * `page` is the 1-based page to show; `key` is stable for the same text and style, so the host may cache by it. Absent, Style previews are swatches.
   */
  stylePreview?(request: { text: string; page: number; key: string }): Promise<ArrayBuffer | undefined>;
  /** The library's deck Kits: list, save and pick a logo. Absent, the Style panel has no Kits section. */
  kits?: DeckKitsPort;
  /** Where a talk's open panels are kept per file, as the mode is; absent, they start closed on every mount. */
  panels?: { read(): Partial<DeckWorkspacePanels> | undefined; write(panels: DeckWorkspacePanels): void };
  /** Where the mode is kept per file. */
  mode: { read(): DeckWorkspaceMode | undefined; write(mode: DeckWorkspaceMode): void };
}

export interface DeckWorkspace {
  mode(): DeckWorkspaceMode;
  setMode(mode: DeckWorkspaceMode): void;
  dispose(): void;
}
