/** Exports the library surface the rest of the extension uses: the list panel, sidebar and folder helpers. */
export { ListWebviewPanel } from './listPanel.js';
export type { ListPanelDeps } from './listPanel.js';
export { openSourceItem } from './sources.js';
export type { SourceOpeners, SourceReadFailure, SourceText, SourcesPort } from './sources.js';
export { createNoteSource } from './noteSource.js';
export { createCiteKeyRenameIo } from './citeKeyRenameIo.js';
export { NoteLinkIndexer } from './noteIndex.js';
export { createLibraryPaths } from './paths.js';
export type { LibraryPaths, LibraryNode } from './paths.js';
export type { SidebarSpacesDep } from './handlers.js';
export { createCitationMapPorts } from './citationMap.js';
export { LibrarySidebarView } from './sidebarView.js';
export type { SidebarProjectTreesDep, SidebarProjectsDep } from './sidebarView.js';
export { checkFolderNameInput } from './organizer.js';
export { PROJECT_COMMANDS, isManuscriptCommand, isSidebarProjectCommand } from './projectCommands.js';
