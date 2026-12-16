// Holds what the browser keeps about papers and projects: the cached paper records, the collection tree, the library's
// id, the paper sidecars and the writing projects, each read through IndexedDB or the library file system.
import {
  PAPERS_DIR, checkRelativePath, createLibraryLayout, createPaperFiles, deriveFoldersFromFilePaths, derivePdfDirs,
  findLibraryProjectFolder, isCaseOnlyRename, joinWith, listProjects, movePaperNotesToPaperFolders, posixPathOps, scanLibrary as scanPapers,
  type FolderTreeNode, type ILogger, type LibraryFileSystem, type LocalStat, type PaperNotesPort, type PaperRecord, type ProjectEntry, type EditorPrefsPort, type ReaderThemesPort, type SidecarPort,
} from "@labshelf/core";
import { createBrowserLogger } from "../platform/logging";
import { openDb } from "./idb";
import { createLibraryFileSystem, readLibraryLocation, type LibraryLocation } from "./libraryFileSystem";
import { readPickedDirId } from "./pickedDir";

// Caches PaperRecord objects persistently, derived from the metadata.yaml files, so reads never re-parse YAML.

/** Upserts a PaperRecord into the metadata cache. */
export async function writeCachedPaperRecord(record: PaperRecord, folderPath: string): Promise<void> {
  const db = await openDb();
  await db.put("metadata", { paperId: record.id, record, folderPath });
}

/** Removes a PaperRecord from the cache by its id. */
export async function removeCachedPaperRecord(paperId: string): Promise<void> {
  const db = await openDb();
  await db.delete("metadata", paperId);
}

/** Returns one cached PaperRecord by id, or undefined when the library does not hold it. */
export async function readCachedPaperRecord(paperId: string): Promise<PaperRecord | undefined> {
  const db = await openDb();
  const row = await db.get("metadata", paperId);
  if (!row?.outdated) { return row?.record; }
  await rebuildOutdatedRecords();
  return (await db.get("metadata", paperId))?.record;
}

/** Returns all cached PaperRecords, unordered. */
export async function listCachedPaperRecords(): Promise<PaperRecord[]> {
  const db = await openDb();
  let rows = await db.getAll("metadata");
  if (rows.some((row) => row.outdated)) {
    await rebuildOutdatedRecords();
    rows = await db.getAll("metadata");
  }
  return rows.map((r) => r.record);
}

let rebuilding: Promise<void> | undefined;

/**
 * Reads the records again from the library files, once for all that ask. When the library cannot be reached the records of the
 * previous version stay, so the library is not shown empty; the next full refresh, or the next start, replaces them.
 */
function rebuildOutdatedRecords(): Promise<void> {
  const logger = createBrowserLogger();
  rebuilding ??= refreshPaperRecords(createLibraryFileSystem(), logger)
    .catch((error: unknown) => { void logger.error(REBUILD_MODULE, error, { action: "rebuild the records of an earlier version" }); });
  return rebuilding;
}

/** Replaces the whole cache with these records in one transaction, so a reader never sees it half-filled. */
async function setCachedPaperRecords(records: readonly PaperRecord[]): Promise<void> {
  const db = await openDb();
  const tx = db.transaction("metadata", "readwrite");
  await tx.store.clear();
  for (const record of records) await tx.store.put({ paperId: record.id, record, folderPath: record.path });
  await tx.done;
}

// Rebuilds the cached paper records from the library files, after the files changed outside the browser.

const REBUILD_MODULE = "browser.storage.rebuild";

/** The paper index a computer uploads to its Mirror (core remoteLibrary/mirrorSelection.ts). */
const MIRROR_PAPERS_INDEX = "index/papers.json";

/** The records of `index/papers.json`; a paper whose record lacks an id or a path is left out. Throws when the index is unreadable. */
export async function readMirrorPaperIndex(fs: Pick<LibraryFileSystem, "readText">): Promise<PaperRecord[]> {
  const index: unknown = JSON.parse(await fs.readText(MIRROR_PAPERS_INDEX));
  const papers = typeof index === "object" && index !== null ? (index as { papers?: unknown }).papers : undefined;
  if (!Array.isArray(papers)) throw new Error(`${MIRROR_PAPERS_INDEX} lists no papers`);
  return papers.flatMap((paper: unknown) => {
    const record = typeof paper === "object" && paper !== null ? (paper as { record?: unknown }).record : undefined;
    if (typeof record !== "object" || record === null) return [];
    const { id, path } = record as { id?: unknown; path?: unknown };
    return typeof id === "string" && typeof path === "string" ? [record as PaperRecord] : [];
  });
}

/**
 * Fails without touching the cache when the scan fails, so a broken link never empties the library. A Mirror that copies a computer's
 * library (`cloudPrimary` false) holds no metadata.yaml rows, so its records come from the paper index the computer uploads; a Mirror
 * without that index lists no papers.
 */
export async function refreshPaperRecords(fs: Pick<LibraryFileSystem, "listDir" | "stat" | "readText"> & { cloudPrimary?: boolean }, logger: ILogger): Promise<void> {
  if (fs.cloudPrimary === false) {
    const records = (await fs.stat(MIRROR_PAPERS_INDEX)) ? await readMirrorPaperIndex(fs) : [];
    await setCachedPaperRecords(records);
    void logger.log("INFO", REBUILD_MODULE, "Paper records read from the Mirror's paper index", { papers: records.length });
    return;
  }
  const scan = await scanPapers(fs, posixPathOps, PAPERS_DIR, logger);
  await setCachedPaperRecords(scan.papers.map((entry) => entry.record));
  void logger.log("INFO", REBUILD_MODULE, "Paper records rebuilt from the library files", { papers: scan.papers.length });
}

/**
 * Runs the one-time move of paper notes from .research into the paper folders for the cached papers, and gives each a
 * notes.qmd if it has none; the library page calls it once on open.
 */
export async function movePaperNotes(fs: LibraryFileSystem, logger: ILogger): Promise<void> {
  await movePaperNotesToPaperFolders(fs, "", joinWith("/"), await listCachedPaperRecords(), { logger });
}

/*
 * Derives the collection tree and the PDF-presence set from a walk of the active library source, with core.
 * No separate store is maintained: the tree changes only after a folder mutation.
 */

/**
 * @returns every file path below `dir`, plus `<folder>/` for each empty folder.
 * An empty folder on disk has no file to derive it from, so the trailing slash still makes it an ancestor in core's
 * derivation; a browser-storage folder is never empty, since its `.keep` is a file.
 */
async function pathsUnder(dir: string): Promise<string[]> {
  const fs = createLibraryFileSystem();
  const names = await fs.listDir(dir);
  if (names.length === 0) return [`${dir}/`];
  const nested = await Promise.all(names.map(async (name) => {
    const path = `${dir}/${name}`;
    const found = await fs.stat(path);
    if (found?.isDirectory) return pathsUnder(path);
    return found?.isFile ? [path] : [];
  }));
  return nested.flat();
}

async function libraryPaths(rootPath: string): Promise<string[]> {
  return (await createLibraryFileSystem().stat(rootPath))?.isDirectory ? pathsUnder(rootPath) : [];
}

/** Builds the collection tree under `rootPath` from one walk. */
export async function buildFolderTree(rootPath: string = PAPERS_DIR): Promise<FolderTreeNode[]> {
  return deriveFoldersFromFilePaths(await libraryPaths(rootPath), rootPath);
}

/** One walk feeding both the collection tree and the PDF-presence set, for the library page's load and refresh. */
export async function scanLibrary(rootPath: string = PAPERS_DIR): Promise<{ tree: FolderTreeNode[]; pdfDirs: Set<string> }> {
  const paths = await libraryPaths(rootPath);
  return { tree: deriveFoldersFromFilePaths(paths, rootPath), pdfDirs: derivePdfDirs(paths) };
}

/** The folders holding a paper.pdf, for the background's library.lookup / draftView (which do not need the tree). */
export async function listPdfDirs(rootPath: string = PAPERS_DIR): Promise<Set<string>> {
  return derivePdfDirs(await libraryPaths(rootPath));
}

// Names the library a source serves with a stable id, so per-library data such as share keys stays apart.

// The trial store (and no location yet, whose calls reach the empty trial store) is one library.
const TRIAL_LIBRARY_ID = "trial";

/** `pickedId` is the id stored with the picked folder; only a picked source reads it. */
export async function deriveLibraryId(source: LibraryLocation, pickedId: string | undefined): Promise<string> {
  if (source.kind !== "folder") return TRIAL_LIBRARY_ID;
  if (source.via === "helper") return `helper:${source.folderId}`;
  if (pickedId === undefined) throw new Error(`The picked folder ${source.name} has no stored library id`);
  return pickedId;
}

export async function readCurrentLibraryId(): Promise<string> {
  const source = await readLibraryLocation();
  return deriveLibraryId(source, source.kind === "folder" && source.via === "picked" ? await readPickedDirId() : undefined);
}

// Reads and writes paper sidecars at the library layout's .research/papers/<paperId>/data.json in either library source.

const layout = createLibraryLayout("", joinWith("/"));

type BytesFileFs = Pick<LibraryFileSystem, "stat" | "readFile" | "writeFile">;
type TextFileFs = Pick<LibraryFileSystem, "stat" | "readText" | "writeText">;

// A text file per paper at the path the layout gives; a missing file, or a paper without a path, reads as null.
function createPaperTextPort(
  io: { readText(path: string): Promise<string | null>; writeText(path: string, text: string): Promise<void> },
  pathOf: (paperId: string) => string | Promise<string | undefined>,
): SidecarPort & PaperNotesPort {
  return {
    async read(paperId) {
      const path = await pathOf(paperId);
      return path === undefined ? null : io.readText(path);
    },
    async write(paperId, text) {
      const path = await pathOf(paperId);
      if (path === undefined) throw new Error(`Paper ${paperId} is not in the library; its file has no folder to go to`);
      await io.writeText(path, text);
    },
  };
}

// A missing file reads as null; each backend words a missing file its own way, so the disk decides whether the read failed or the file is absent.
function tolerantTextIo(fs: TextFileFs): { readText(path: string): Promise<string | null>; writeText(path: string, text: string): Promise<void> } {
  return {
    async readText(path) {
      try {
        return await fs.readText(path);
      } catch (error) {
        if (!(await fs.stat(path))?.isFile) return null;
        throw error;
      }
    },
    writeText: (path, text) => fs.writeText(path, text),
  };
}

/**
 * @returns a SidecarPort reading and writing UTF-8 JSON through the library file system; a missing file reads as null.
 */
export function createSidecarPort(fs: BytesFileFs): SidecarPort {
  return createPaperTextPort({
    async readText(path) { return (await fs.stat(path))?.isFile ? new TextDecoder().decode(await fs.readFile(path)) : null; },
    writeText: (path, text) => fs.writeFile(path, new TextEncoder().encode(text)),
  }, layout.paperDataPath);
}

/**
 * @returns a PaperNotesPort reading and writing UTF-8 text at the notes.qmd in the paper's folder (found through the cached
 * records) through the library file system; a missing file or an unknown paper reads as null.
 */
export function createPaperNotesPort(fs: TextFileFs): PaperNotesPort {
  return createPaperTextPort(tolerantTextIo(fs), async (paperId) => {
    const record = await readCachedPaperRecord(paperId);
    return record && createPaperFiles(record.path, joinWith("/")).notes;
  });
}

/**
 * @returns a port over the library's reader-themes.json through the library file system; a missing file reads as null.
 */
export function createReaderThemesPort(fs: TextFileFs): ReaderThemesPort {
  const port = createPaperTextPort(tolerantTextIo(fs), () => layout.readerThemesPath());
  return { read: () => port.read(""), write: (text) => port.write("", text) };
}

/**
 * @returns a port over the library's editor-prefs.json through the library file system; a missing file reads as null.
 */
export function createEditorPrefsPort(fs: TextFileFs): EditorPrefsPort {
  const port = createPaperTextPort(tolerantTextIo(fs), () => layout.editorPrefsPath());
  return { read: () => port.read(""), write: (text) => port.write("", text) };
}

// Gives the editor and the writing tab the library's writing projects and their files through the library folder file system.

// A staged write renames its temporary file onto the real one, which the bridge's rename refuses while the target exists.
async function moveOrReplace(fileSystem: LibraryFileSystem, source: string, target: string): Promise<void> {
  // TRAP: on a case-insensitive disk the case-only target stats as the source itself; copying onto it would lose the file.
  const existing = isCaseOnlyRename(source, target) ? undefined : await fileSystem.stat(target);
  if (!existing?.isFile) return fileSystem.rename(source, target);
  await fileSystem.writeFile(target, await fileSystem.readFile(source));
  await fileSystem.deleteFile(source);
}

interface FolderEntry {
  name: string;
  kind: "file" | "directory";
}

/** A missing folder has no entries; an entry gone between the listing and its stat is left out. */
async function listFolderEntries(fileSystem: LibraryFileSystem, folder: string): Promise<FolderEntry[]> {
  const names = await fileSystem.listDir(folder);
  const prefix = folder === "" ? "" : `${folder}/`;
  const stats = await Promise.all(names.map((name) => fileSystem.stat(`${prefix}${name}`)));
  return names.flatMap((name, index): FolderEntry[] => {
    const found = stats[index];
    return found === undefined ? [] : [{ name, kind: found.isDirectory ? "directory" : "file" }];
  });
}

const PROJECTS_MODULE = "browser.storage.projects";

/** A read of a path with no file (missing, or a folder): an expected answer (the editor probes for settings files), not a failure. */
export class MissingProjectFileError extends Error {
  constructor(readonly projectId: string, readonly path: string) {
    super(`${path} does not exist in project ${projectId}`);
    this.name = "ProjectFileNotFoundError";
  }
}

export interface BrowserProjects {
  listBrowserProjects(): Promise<ProjectEntry[]>;
  readProjectFile(id: string, path: string): Promise<Uint8Array>;
  writeProjectFile(id: string, path: string, bytes: Uint8Array): Promise<void>;
  /** The entries of a folder inside the project, `""` naming the project folder; a missing folder has none. */
  listProjectDirectory(id: string, path: string): Promise<FolderEntry[]>;
  /** Undefined when the path does not exist; `""` names the project folder. */
  statProjectPath(id: string, path: string): Promise<LocalStat | undefined>;
  /** Moves a file or folder inside the project; an existing file at `to` is replaced, written whole before `from` goes. */
  renameProjectPath(id: string, from: string, to: string): Promise<void>;
  /** Deletes a file or a folder with everything in it. */
  deleteProjectPath(id: string, path: string): Promise<void>;
  createProjectDirectory(id: string, path: string): Promise<void>;
}

interface BrowserProjectsDeps {
  /** INVARIANT: the folder through the bridge only; project files never go to browser storage. */
  fileSystem: LibraryFileSystem;
  logger: ILogger;
}

type Action = "read" | "write" | "list" | "stat" | "rename" | "delete" | "mkdir";

export function createBrowserProjects({ fileSystem, logger }: BrowserProjectsDeps): BrowserProjects {
  // The bridge root is the library folder itself, so the library root path is empty.
  const reads = { fs: fileSystem, paths: posixPathOps, logger };
  const onPath = async <T>(id: string, path: string, action: Action, run: (target: string, folder: string) => Promise<T>): Promise<T> => {
    const folderItself = path === "" && (action === "list" || action === "stat");
    if (!folderItself) refuseEscape(path);
    let target: string | undefined;
    try {
      const folder = await findLibraryProjectFolder(reads, "", id);
      if (folder === undefined) throw new Error(`No library project has the id ${JSON.stringify(id)}`);
      target = folderItself ? folder : `${folder}/${path}`;
      return await run(target, folder);
    } catch (error) {
      if (action === "read" && target !== undefined && await noFileAt(target)) throw new MissingProjectFileError(id, path);
      await logger.error(PROJECTS_MODULE, error, { project: id, path, action });
      throw error;
    }
  };
  // The file systems name a missing file differently, so a failed read asks whether a file is there at all (a folder is not one).
  // TRAP: the path comes from a page, so anything that could climb out of the project or name another root is refused.
  const refuseEscape = (path: string): void => {
    const problem = checkRelativePath(path);
    if (problem !== undefined) throw new Error(`Refused project file path ${JSON.stringify(path)}: it ${problem}`);
  };
  /** The port refuses an existing target, so a file is replaced by writing it whole, which the host does atomically. */
  const noFileAt = (target: string): Promise<boolean> => fileSystem.stat(target).then((found) => found === undefined || found.isDirectory, () => false);

  return {
    listBrowserProjects: () => listProjects(reads, "", []),
    readProjectFile: (id, path) => onPath(id, path, "read", (target) => fileSystem.readFile(target)),
    writeProjectFile: (id, path, bytes) => onPath(id, path, "write", (target) => fileSystem.writeFile(target, bytes)),
    listProjectDirectory: (id, path) => onPath(id, path, "list", (target) => listFolderEntries(fileSystem, target)),
    statProjectPath: (id, path) => onPath(id, path, "stat", (target) => fileSystem.stat(target)),
    renameProjectPath: async (id, from, to) => {
      refuseEscape(to);
      return onPath(id, from, "rename", (source, folder) => moveOrReplace(fileSystem, source, `${folder}/${to}`));
    },
    deleteProjectPath: (id, path) => onPath(id, path, "delete", (target) => fileSystem.removeTree(target)),
    createProjectDirectory: (id, path) => onPath(id, path, "mkdir", (target) => fileSystem.mkdir(target)),
  };
}
