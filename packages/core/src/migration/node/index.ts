/** Exports the Node-only part of migration: the folder source that reads an export or data folder on disk and the reader of a Zotero database. */
export { createFolderSource } from "./folderSource.js";
export { readZoteroDatabase, ZoteroLockedError } from "./zoteroDatabase.js";
