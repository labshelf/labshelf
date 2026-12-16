// Declares optional host actions available to the library UI.
import type { AddableSourceKind } from "./protocol/index.js";
import type { SourceKind } from "../sources/index.js";

export interface LibraryUiCapabilities {
  /** Knows which PDFs lack a text layer, runs OCR (`paper.makeSearchable`) and reports its `jobs`. */
  textLayer?: boolean;
  /** Finds papers with similar content (`paper.similar`). */
  similar?: boolean;
  /** Shows the paper's folder in the system file manager (`paper.reveal`). */
  reveal?: boolean;
  /** Opens the PDF in the system's default app (`paper.openExternal`). */
  openExternal?: boolean;
  /** Looks the paper's metadata up online (`paper.fetchMetadata`). */
  fetchMetadata?: boolean;
  /** Searches the web for a missing PDF (`paper.findPdf`). */
  findPdf?: boolean;
  /** Attaches a PDF file the user picks (`paper.attachPdf`). */
  attachPdf?: boolean;
  /**
   * Adds a paper from one of the browser's open tabs (the header's Add button, `paper.add`). Only `false` hides the button: the website
   * without the browser extension, which also declares `findPdf` and `askAuthor` false, so every extension-only action is hidden there.
   */
  addFromTabs?: boolean;
  /** Drafts an email asking the authors for a copy of a paper without a PDF (`paper.askAuthor`). */
  askAuthor?: boolean;
  /** The kinds the host adds through a form (`source.add`); the Add menu offers these and says where the others are added. */
  addSources?: readonly AddableSourceKind[];
  /** The kinds the host opens itself (`source.open`). */
  openSources?: readonly SourceKind[];
  /** Reaches repos and the files of datasets: Check for updates, Add new version and Verify. */
  checkSources?: boolean;
  spaces?: boolean;
  /** Makes a notebook project from a paper's notes (`paper.notebookFromNotes`). */
  notebookFromNotes?: boolean;
  /** Edits the paper's bibliographic fields and cite key in the Details tab (`paper.setFields`). */
  editFields?: boolean;
  /** Imports a paper from an identifier the user types (the Add menu's Import by Identifier…, `paper.importIdentifier`). */
  importIdentifier?: boolean;
  /**
   * Subscribes to changes of the values above (the website's capabilities read as getters and change when the extension's bridge
   * answers); the library UI repaints what they show on each call. Absent where they never change. @returns unsubscribe
   */
  onChange?(listener: () => void): () => void;
}

export interface LibraryUiLabels {
  /** Tooltip of the header's Add button. */
  addTooltip: string;
  /** The Add menu's entry for `paper.add`; "Add from Open Tab…" when absent. */
  addPaper?: string;
  /** The line under "No sources here yet" that says how papers get in. */
  emptyHint: string;
  /** The menu label of the reveal capability, in the words the host's users know (such as "Reveal in Explorer"). */
  revealPaper?: string;
}
