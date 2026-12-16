// Declares the capabilities and labels the VS Code webviews give the shared library UI.
import { ADDABLE_SOURCE_KINDS, type LibraryUiCapabilities, type LibraryUiLabels } from "@labshelf/core";

// The host marks the page when it has Git and the disk; the web build of the extension has neither.
const hasSources = document.getElementById("root")?.dataset["librarySources"] === "true";

export const libraryUiCapabilities: LibraryUiCapabilities = {
  textLayer: true, similar: true, reveal: true, openExternal: true,
  fetchMetadata: true, spaces: true, editFields: true, notebookFromNotes: true,
  ...(hasSources ? { addSources: ADDABLE_SOURCE_KINDS, openSources: ["repo", "dataset", "web", "transcript", "talk"], checkSources: true } : { openSources: ["talk"] }),
};

export const libraryUiLabels: LibraryUiLabels = {
  addTooltip: "Add a source here",
  addPaper: "Paper from PDF or Folder…",
  emptyHint: "Or drag PDFs onto a folder in the LabShelf sidebar.",
  revealPaper: "Reveal in Explorer",
};
