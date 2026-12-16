/** Exports the VS Code PDF reader: its webview panels and its export ports. */
export { PdfReaderPanel, ReaderPanel, createVsCodeExportPorts, type ReaderPanelDeps, type ReaderSource } from "./panel.js";
export { createPaperNoteFiles, createSpaceNoteFiles, createUnavailableNoteFileIo, createVsCodeNoteFileIo } from "./noteFiles.js";
export { buildReaderBoot, readReaderBundleDir, resolvePdfjsUris, type PdfjsLocator } from "./shell.js";
export { createReaderEndpoint, type ReaderEndpoint } from "./endpoint.js";
export { followPaperNotes, getReaderPrefs } from "./followNotes.js";
export { createReaderCite, createReaderCiteIo, type ReaderCite, type ReaderCiteDeps } from "./citeInProject.js";
