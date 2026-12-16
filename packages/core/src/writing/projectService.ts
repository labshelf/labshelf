/** Implements the project data port with the neutral project functions over an injected library file system, and lists a project folder's entries as Files-tree rows. */
import type { PathOps } from "../path/index.js";
import type { ILogger, LibraryFileSystem } from "../ports/index.js";
import type { PaperRecord } from "../model/index.js";
import type { ProjectTemplate, TemplateFile } from "../templates/index.js";
import type { SidebarTreeNode } from "../libraryUi/index.js";
import { deriveFileIcon } from "../libraryUi/index.js";
import { deriveProjectBacklinks, updateProjectBibliography, type BacklinkMap, type BibliographyUpdate, type CitingProject } from "./citations/index.js";
import { readFigureBuildStates, type FigureState } from "./figures/index.js";
import { readSynctexFile, type SynctexRead } from "./synctexFile.js";
import {
  listVersions, addProjectVersion, createProjectCatalog, addExistingFolder, createProjectFromTemplate, removeProjectFolderForever,
  updateProjectSettings, readLastModified, listProjectFiles, listProjects, listBuildRootFileNames, listDirEntries, readProjectValues,
  type MarkVersionRequest, type ProjectVersion, type ProjectEntry, type FigureRecipe, type ProjectFormat, type ProjectSettingsUpdate, type SourceMarkup,
  type OpenSources, type ProjectReadContext, type ProjectValueLeaf, type ProjectValueSource,
  deriveSourceMarkup,
} from "./project/index.js";

// --- The port ---

/** Paths are OS paths of the host; the implementation binds the logger. */
export interface ProjectContentPort {
  listProjects(libraryRoot: string): Promise<ProjectEntry[]>;
  createProjectFromTemplate(
    libraryRoot: string, request: { title: string; template: ProjectTemplate; files: readonly TemplateFile[] },
  ): Promise<ProjectEntry>;
  addExistingFolder(libraryRoot: string, request: { folder: string; format: ProjectFormat; kind?: "notebook" | undefined }): Promise<ProjectEntry>;
  unregisterProjectFolder(libraryRoot: string, folder: string): Promise<void>;
  /** Removes a library project's folder from disk; a registered external folder is only unregistered and its files stay. */
  deleteProjectForever(libraryRoot: string, folder: string): Promise<void>;
  /** The newest modification time (ms) among the project's source files, or undefined when it has none. */
  lastModified(folder: string): Promise<number | undefined>;
  /** Names of the files directly inside `folder`, for picking a main file. */
  rootFileNames(folder: string): Promise<string[]>;
  /** Every file of the project folder, relative to it, "/"-separated and sorted; hidden folders and node_modules are skipped. */
  listProjectFiles(folder: string): Promise<string[]>;
  updateProjectSettings(folder: string, patch: ProjectSettingsUpdate): Promise<void>;
  listVersions(folder: string): Promise<ProjectVersion[]>;
  /** Returns the folder of the marked version. */
  markVersion(request: MarkVersionRequest): Promise<string>;
  readProjectValues(project: Pick<ProjectValueSource, "folder" | "settings">): Promise<ProjectValueLeaf[]>;
  readFigureStates(folder: string, figures: Readonly<Record<string, FigureRecipe>>): Promise<Record<string, FigureState>>;
  updateProjectBibliography(project: CitingProject, papers: readonly PaperRecord[], open?: OpenSources): Promise<BibliographyUpdate>;
  projectBacklinks(projects: readonly ProjectEntry[], open?: OpenSources): Promise<BacklinkMap>;
  /** The per-project build folder in the device cache; it depends on the host's environment. */
  projectBuildDir(projectId: string): string;
  /** Reads `<outDir>/<base>.synctex.gz`; `cwd` is the folder the build ran in. */
  readSynctexFile(outDir: string, base: string, cwd: string): Promise<SynctexRead>;
}

// --- Device directories ---

export interface ProjectDeviceDirs {
  /** The list of project folders that live outside the library; a host with no device-local folder leaves it out and registers none. */
  readonly projectRegistryPath?: string | undefined;
  /** Holds one build folder per project id. */
  readonly buildCacheDir: string;
  /** Per project text file, the content last known to be common with other devices. */
  readonly mergeBasesDir: string;
}

// --- The implementation ---

export interface ProjectContentDeps {
  fs: LibraryFileSystem;
  path: PathOps;
  logger: ILogger;
  /** Read at every call: a host whose library root changes passes getters. */
  deviceDirs: ProjectDeviceDirs;
}

export function createProjectContent({ fs, path, logger, deviceDirs }: ProjectContentDeps): ProjectContentPort {
  const reads = { fs, paths: path, logger };
  // deviceDirs already names the current library's registry, so the root argument is not needed to locate it.
  const catalog = createProjectCatalog(reads, () => deviceDirs.projectRegistryPath);
  const { registry } = catalog;
  return {
    listProjects: async (libraryRoot) => listProjects(reads, libraryRoot, await registry.folders(libraryRoot)),
    createProjectFromTemplate: (libraryRoot, request) => createProjectFromTemplate(catalog, libraryRoot, request),
    addExistingFolder: (libraryRoot, request) => addExistingFolder(catalog, libraryRoot, request),
    unregisterProjectFolder: (libraryRoot, folder) => registry.unregister(libraryRoot, folder),
    deleteProjectForever: (libraryRoot, folder) => removeProjectFolderForever(catalog, libraryRoot, folder),
    lastModified: (folder) => readLastModified(reads, folder),
    rootFileNames: (folder) => listBuildRootFileNames(reads, folder),
    listProjectFiles: (folder) => listProjectFiles(reads, folder),
    updateProjectSettings: (folder, patch) => updateProjectSettings(reads, folder, patch),
    listVersions: (folder) => listVersions(reads, folder),
    markVersion: (request) => addProjectVersion(reads, request),
    readProjectValues: (project) => readProjectValues(project, reads),
    readFigureStates: (folder, figures) => readFigureBuildStates(reads, folder, figures),
    updateProjectBibliography: (project, papers, open) => updateProjectBibliography(reads, project, papers, open),
    projectBacklinks: (projects, open) => deriveProjectBacklinks(reads, projects, open),
    projectBuildDir: (projectId) => path.join(deviceDirs.buildCacheDir, projectId),
    readSynctexFile: (outDir, base, cwd) => readSynctexFile(reads, outDir, base, cwd),
  };
}

// --- Files tree rows ---

/** An entry of a folder as read from disk. */
export interface DirEntry {
  name: string;
  folder: boolean;
}

/** folder: expands; source: a file of the project's format that is not the main file and can become it. */
export type ProjectFileKind = "folder" | "file" | "source";

export interface ProjectFileRow {
  kind: ProjectFileKind;
  node: SidebarTreeNode;
}

export interface ProjectFileContext {
  /** Undefined without an open project, where no file is a source. */
  format: SourceMarkup | undefined;
  /** The main file's path relative to the project folder, with "/" separators. */
  main: string | undefined;
  /** The talks and posters of the project by path, which the row marks "Talk" or "Poster". */
  decks?: ReadonlyMap<string, "talk" | "poster">;
}

const DECK_LABEL = { talk: "Talk", poster: "Poster" } as const;

// Build output lives in the cache, outside the project, so only these folders are not the user's sources.
const HIDDEN_NAMES = new Set([".git", ".labshelf"]);

/** The entries the Files tree shows: folders first, then by name. */
export function listVisibleEntries<T extends DirEntry>(entries: readonly T[]): T[] {
  return entries
    .filter(({ name }) => !HIDDEN_NAMES.has(name))
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
}

const withoutDots = (path: string): string => path.split("/").filter((part) => part !== "" && part !== ".").join("/");

/** @param path the entry's path relative to the project folder, with "/" separators */
export function createProjectFileRow(path: string, folder: boolean, context: ProjectFileContext): ProjectFileRow {
  const name = path.split("/").pop() ?? path;
  if (folder) { return { kind: "folder", node: { key: path, label: name, icon: { kind: "glyph", name: "folder" }, children: [], open: false } }; }
  const main = context.main !== undefined && withoutDots(context.main) === path;
  const source = context.format !== undefined && name.toLowerCase().endsWith({ latex: ".tex", typst: ".typ", qmd: ".qmd" }[context.format]);
  const deck = context.decks?.get(path);
  const description = [main ? "main" : undefined, deck ? DECK_LABEL[deck] : undefined].filter((part) => part !== undefined).join(" · ");
  return {
    // A source of the project's format that is not already the main file can become it.
    kind: !main && source ? "source" : "file",
    node: { key: path, label: name, icon: deriveFileIcon(name), clickable: true, ...(description ? { description } : {}) },
  };
}

const DECK_SHORTCUT = "deck:";
const DECK_NOUN = { talk: "Presentation", poster: "Poster" } as const;
const DECK_GLYPH = { talk: "play", poster: "grid" } as const;

/** A talk's or poster's name: its deck folder for a file in `talks/<name>/` or `posters/<name>/`, else its file name without the extension. */
export function deriveDeckName(path: string): string {
  const folder = /^(?:talks|posters)\/([^/]+)\//.exec(path)?.[1];
  if (folder) { return folder; }
  const name = path.split("/").pop() ?? path;
  return name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name;
}

/** The Files tree's first rows: one per talk or poster, by name, that opens it in one click without walking its folders; the key is `deck:<path>`. */
export function createDeckShortcutRows(decks: ReadonlyMap<string, "talk" | "poster">): SidebarTreeNode[] {
  return [...decks].map(([path, kind]) => ({ path, kind, name: deriveDeckName(path) }))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "talk" ? -1 : 1))
    .map(({ path, kind, name }) => ({
      key: `${DECK_SHORTCUT}${path}`, label: name, description: DECK_NOUN[kind], tooltip: path, icon: { kind: "glyph", name: DECK_GLYPH[kind] }, clickable: true,
    }));
}

/** The file a Files row opens: a deck shortcut's file, else the row's own path. */
export function readFilesRowPath(key: string): string {
  return key.startsWith(DECK_SHORTCUT) ? key.slice(DECK_SHORTCUT.length) : key;
}

/**
 * The Files tree of a project folder below dir: visible entries, folders first, folders carrying their own children.
 * @param prefix the path of dir relative to the project folder, "" or ending in "/"
 */
export async function listProjectFileTree(
  context: Pick<ProjectReadContext, "fs" | "paths">, project: Extract<ProjectEntry, { kind: "ready" }>, dir: string, prefix: string,
  decks?: ReadonlyMap<string, "talk" | "poster">,
): Promise<SidebarTreeNode[]> {
  const rowContext = { format: deriveSourceMarkup(project.settings), main: project.main, ...(decks ? { decks } : {}) };
  return Promise.all(listVisibleEntries(await listDirEntries(context, dir)).map(async ({ name, folder }) => {
    const row = createProjectFileRow(`${prefix}${name}`, folder, rowContext);
    if (!folder) { return row.node; }
    return { ...row.node, children: await listProjectFileTree(context, project, context.paths.join(dir, name), `${prefix}${name}/`, decks) };
  }));
}
