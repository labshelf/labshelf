// Picks where the library files live: a folder the paired LabShelf Helper serves, a folder picked in the browser (Chromium), the
// owner's Cloudflare Mirror opened after a sign-in, the site's trial store, or none yet; and routes every call there.
import type { ILogger, LibraryFileSystem } from "@labshelf/core";
import { readSiteHelper } from "../helper/client";
import { createPageLiveFiles } from "../localSync/pageLiveFiles";
import { wrapLiveFileSystem } from "../localSync/liveFileSystem";
import type { LiveFiles } from "../localSync/liveFiles";
import { createBrowserLogger } from "../platform";
import { DirFileSystem, ensureFolderGranted, readPickedDir, onPickedDirChange } from "./pickedDir";
import { refreshPaperRecords } from "./records";
import { createTrialFileSystem, openTrialRoot } from "./trialFileSystem";

/** `helper-unavailable`: a Helper folder is remembered but the paired Helper did not answer. */
type NoLibraryReason = "not-chosen" | "helper-unavailable";

export type LibraryLocation =
  | { kind: "folder"; via: "picked"; name: string }
  | { kind: "folder"; via: "helper"; folderId: string; name: string }
  | { kind: "mirror"; workerUrl: string }
  | { kind: "trial" }
  | { kind: "none"; reason: NoLibraryReason };

/** A write while no location is chosen: the page writes nothing until the user picks a folder, the Mirror or the trial. */
export class NoLibraryLocation extends Error {
  override readonly name = "NoLibraryLocation";
  constructor() { super("Choose where the library lives first."); }
}

/** The Mirror opened for this page; its session lives in memory only, so a reload asks to sign in again. */
export interface MirrorDir {
  workerUrl: string;
  fs: LibraryFileSystem;
}

export interface LibraryLocations {
  /** INVARIANT: one shared object; each call goes to exactly one source, never both. */
  fileSystem: LibraryFileSystem;
  /** The folder (or the Mirror) only; its calls fail when it is unreachable instead of reaching the trial store. */
  folderFileSystem: LibraryFileSystem;
  /** The trial store only, whatever the current choice; a later choice never redirects its calls. */
  browserFileSystem: LibraryFileSystem;
  getLibrarySource(): Promise<LibraryLocation>;
  /** Probes again; only a context without a folder can change its choice. */
  recheckLibrarySource(): Promise<LibraryLocation>;
  /** Drops the current choice for the folder the user just chose (picked or added on the Helper); other contexts do the same when it is announced. */
  switchToPickedFolder(): Promise<LibraryLocation>;
  /** Chooses the trial store in this context, even while it is empty. */
  startTrial(): Promise<LibraryLocation>;
  /** Chooses the owner's Mirror in this context only, until a folder is chosen. */
  openMirror(mirror: MirrorDir): Promise<LibraryLocation>;
  onLibraryFilesChanged(listener: (paths: string[]) => void): () => void;
  /** Fires in this context each time the rebuild that follows choosing the folder finishes, so open pages can reload their records. */
  onFolderRecordsRebuilt(listener: () => void): () => void;
}

export interface PickedDir {
  name: string;
  fs: LibraryFileSystem;
}

export interface HelperDir {
  folderId: string;
  name: string;
  fs: LibraryFileSystem & { onChanged?(listener: (paths: string[]) => void): () => void };
}

export interface SourceDeps {
  /** The remembered Helper folder once the paired Helper is ready; "unavailable" when one is remembered but the Helper is not ready. */
  helperFolder: () => Promise<HelperDir | "unavailable" | undefined>;
  /** The folder the user picked in the browser. */
  pickedFolder: () => Promise<PickedDir | undefined>;
  onPickedFolderAnnounced: (listener: () => void) => void;
  logger: ILogger;
  trialFs: LibraryFileSystem;
  /** Refills the paper cache from the folder; runs once each time the probe chooses the folder. */
  rebuild: (folderFs: LibraryFileSystem) => Promise<void>;
}

type FolderSource = Extract<LibraryLocation, { kind: "folder" }>;
type MirrorSource = Extract<LibraryLocation, { kind: "mirror" }>;
/** The locations a context keeps once chosen, never probing again. */
type HeldSource = FolderSource | MirrorSource;

const MODULE = "browser.storage.source";
// Contexts without a folder find one added later (a Helper started, a folder picked elsewhere) without a reload.
const OPEN_CHOICE_MS = 60_000;
const NO_FOLDER_FS: LibraryFileSystem = routedFileSystem(() => Promise.reject(new Error("No library folder is chosen")));

/** Remembers which source the library files come from and probes for it when none is chosen. */
class LibraryLocationChoice {
  // INVARIANT: once set, this context uses only the folder until the user chooses another; a Helper gone or a revoked
  // permission fails calls and never falls back to the trial store.
  private folder: HeldSource | undefined;
  private openChoice: Promise<LibraryLocation> | undefined;
  private openSince: number | undefined;
  private trialChosen = false;
  private stopChanges: (() => void) | undefined;
  private readonly rebuiltListeners = new Set<() => void>();
  private readonly changeListeners = new Set<(paths: string[]) => void>();
  private readonly logger: ILogger;
  folderFs: LibraryFileSystem = NO_FOLDER_FS;

  constructor(private readonly deps: SourceDeps) {
    this.logger = deps.logger;
  }

  /** The chosen source, probing for it first when none is chosen or the open choice is old enough to retry. */
  getLibrarySource = (): Promise<LibraryLocation> => {
    if (this.folder) return Promise.resolve(this.folder);
    if (this.openSince !== undefined && Date.now() - this.openSince > OPEN_CHOICE_MS) this.forgetOpenChoice();
    return (this.openChoice ??= this.probe());
  };

  recheckLibrarySource(): Promise<LibraryLocation> {
    if (this.folder) return Promise.resolve(this.folder);
    this.forgetOpenChoice();
    return this.getLibrarySource();
  }

  switchToPickedFolder(): Promise<LibraryLocation> {
    this.folder = undefined;
    this.stopChanges?.();
    this.stopChanges = undefined;
    this.folderFs = NO_FOLDER_FS;
    this.forgetOpenChoice();
    return this.getLibrarySource();
  }

  openMirror(mirror: MirrorDir): Promise<LibraryLocation> {
    this.stopChanges?.();
    this.stopChanges = undefined;
    this.forgetOpenChoice();
    return Promise.resolve(this.hold({ kind: "mirror", workerUrl: mirror.workerUrl }, mirror.fs));
  }

  startTrial(): Promise<LibraryLocation> {
    this.trialChosen = true;
    return this.switchToPickedFolder();
  }

  onFolderRecordsRebuilt(listener: () => void): () => void {
    this.rebuiltListeners.add(listener);
    return () => { this.rebuiltListeners.delete(listener); };
  }

  onLibraryFilesChanged(listener: (paths: string[]) => void): () => void {
    this.changeListeners.add(listener);
    return () => { this.changeListeners.delete(listener); };
  }

  private forgetOpenChoice(): void {
    this.openChoice = undefined;
    this.openSince = undefined;
  }

  private chooseFolder(source: FolderSource, fs: LibraryFileSystem): FolderSource {
    void this.logger.log("INFO", MODULE, "Library files come from the folder", { name: source.name, via: source.via });
    return this.hold(source, fs);
  }

  private hold<S extends HeldSource>(source: S, fs: LibraryFileSystem): S {
    if (source.kind === "mirror") void this.logger.log("INFO", MODULE, "Library files come from the Mirror", { workerUrl: source.workerUrl });
    this.folder = source;
    this.folderFs = fs;
    // The cache holds whatever an earlier choice left, so the folder's papers are not listed until it is rebuilt.
    // INVARIANT: not awaited, because the scan reads through `fs`, which does not wait for this probe.
    this.deps.rebuild(fs).then(
      () => this.rebuiltListeners.forEach((listener) => listener()),
      (error: unknown) => this.logger.error(MODULE, error, { op: "rebuildOnFolderChoice", via: source.kind === "folder" ? source.via : "mirror" }),
    );
    return source;
  }

  private chooseOpen(source: Exclude<LibraryLocation, HeldSource>): LibraryLocation {
    this.openSince = Date.now();
    void this.logger.log("INFO", MODULE, "No library folder; library files come from", { ...source });
    return source;
  }

  private async loadHelper(): Promise<HelperDir | "unavailable" | undefined> {
    return this.deps.helperFolder().catch((error: unknown) => {
      void this.logger.error(MODULE, error, { op: "loadHelperFolder" });
      return "unavailable" as const;
    });
  }

  private loadPicked(): Promise<PickedDir | undefined> {
    return this.deps.pickedFolder().catch((error: unknown) => {
      void this.logger.error(MODULE, error, { op: "loadPickedFolder" });
      return undefined;
    });
  }

  private async trialHasFiles(): Promise<boolean> {
    try { return (await this.deps.trialFs.listDir("")).length > 0; }
    catch (error) { void this.logger.error(MODULE, error, { op: "readTrialStore" }); return false; }
  }

  // ORDER: the remembered Helper folder, the picked folder, the trial store when chosen or holding files, none.
  private async probe(): Promise<LibraryLocation> {
    const helper = await this.loadHelper();
    if (helper && helper !== "unavailable") {
      const changes = helper.fs.onChanged?.((paths) => this.changeListeners.forEach((listener) => listener(paths)));
      this.stopChanges = changes;
      return this.chooseFolder({ kind: "folder", via: "helper", folderId: helper.folderId, name: helper.name }, helper.fs);
    }
    const picked = await this.loadPicked();
    if (picked) return this.chooseFolder({ kind: "folder", via: "picked", name: picked.name }, picked.fs);
    if (this.trialChosen || (await this.trialHasFiles())) return this.chooseOpen({ kind: "trial" });
    return this.chooseOpen({ kind: "none", reason: helper === "unavailable" ? "helper-unavailable" : "not-chosen" });
  }
}

export function createLibraryLocations(deps: SourceDeps): LibraryLocations {
  const { logger, trialFs } = deps;
  const choice = new LibraryLocationChoice(deps);
  // INVARIANT: with no location chosen yet, reads reach the empty trial store and writes refuse with NoLibraryLocation.
  const pick = async (write: boolean): Promise<LibraryFileSystem> => {
    const source = await choice.getLibrarySource();
    if (source.kind === "folder" || source.kind === "mirror") return choice.folderFs;
    if (source.kind === "none" && write) throw new NoLibraryLocation();
    return trialFs;
  };
  const fileSystem = routedFileSystem(() => pick(false), () => pick(true));
  deps.onPickedFolderAnnounced(() => {
    choice.switchToPickedFolder().catch((error: unknown) => logger.error(MODULE, error, { op: "switchToPickedFolder" }));
  });
  return {
    fileSystem, folderFileSystem: routedFileSystem(async () => choice.folderFs), browserFileSystem: trialFs,
    getLibrarySource: choice.getLibrarySource,
    recheckLibrarySource: () => choice.recheckLibrarySource(),
    switchToPickedFolder: () => choice.switchToPickedFolder(),
    startTrial: () => choice.startTrial(),
    openMirror: (mirror) => choice.openMirror(mirror),
    onLibraryFilesChanged: (listener) => choice.onLibraryFilesChanged(listener),
    onFolderRecordsRebuilt: (listener) => choice.onFolderRecordsRebuilt(listener),
  };
}

/** Routes reads through `pick` and writes (anything that changes a file or folder) through `pickForWrite`. */
function routedFileSystem(pick: () => Promise<LibraryFileSystem>, pickForWrite = pick): LibraryFileSystem {
  const run = async <T>(call: (fs: LibraryFileSystem) => Promise<T>): Promise<T> => call(await pick());
  const change = async <T>(call: (fs: LibraryFileSystem) => Promise<T>): Promise<T> => call(await pickForWrite());
  return {
    listDir: (path) => run((fs) => fs.listDir(path)),
    readFile: (path) => run((fs) => fs.readFile(path)),
    writeFile: (path, content) => change((fs) => fs.writeFile(path, content)),
    deleteFile: (path) => change((fs) => fs.deleteFile(path)),
    stat: (path) => run((fs) => fs.stat(path)),
    ensureDir: (path) => change((fs) => fs.ensureDir(path)),
    exists: (path) => run((fs) => fs.exists(path)),
    writeText: (path, text) => change((fs) => fs.writeText(path, text)),
    readText: (path) => run((fs) => fs.readText(path)),
    rename: (from, to) => change((fs) => fs.rename(from, to)),
    trash: (target) => change((fs) => fs.trash(target)),
    removeTree: (target) => change((fs) => fs.removeTree(target)),
    mkdir: (dir) => change((fs) => fs.mkdir(dir)),
  };
}

let shared: LibraryLocations | undefined;
let pageLiveFiles: () => Promise<LiveFiles | undefined> = () => Promise.resolve(undefined);

/** The remembered Helper folder, asked for only when one is remembered, so a page without one never probes the Helper's ports. */
async function readHelperFolder(): Promise<HelperDir | "unavailable" | undefined> {
  const site = readSiteHelper();
  const folder = await site.rememberedFolder();
  if (!folder) return undefined;
  const status = await site.client.connect();
  return status === "ready" ? { folderId: folder.id, name: folder.name, fs: site.folderFileSystem(folder.id) } : "unavailable";
}

function sharedSources(): LibraryLocations {
  if (shared) return shared;
  const logger = createBrowserLogger();
  const trial = openTrialRoot().then((root) => createTrialFileSystem({ root }));
  const locations = createLibraryLocations({
    helperFolder: readHelperFolder,
    pickedFolder: async () => {
      const handle = await readPickedDir();
      return handle && { name: handle.name, fs: new DirFileSystem(() => ensureFolderGranted(handle)) };
    },
    onPickedFolderAnnounced: onPickedDirChange,
    logger,
    trialFs: routedFileSystem(() => trial),
    rebuild: (folderFs) => refreshPaperRecords(folderFs, logger),
  });
  // INVARIANT: the replicas and writers use the routed (unwrapped) files, else a writer would write into its own replica.
  pageLiveFiles = createPageLiveFiles({
    // PLATFORM: records.ts imports this module, so its library id is reached lazily to keep the static graph acyclic.
    libraryId: async () => (await import("./records")).readCurrentLibraryId(),
    fs: locations.fileSystem,
    filesChanged: (listener) => locations.onLibraryFilesChanged(listener),
  });
  shared = { ...locations, fileSystem: wrapLiveFileSystem(locations.fileSystem, () => pageLiveFiles()) };
  return shared;
}

/** The page's live files of the current library; undefined where the browser lacks BroadcastChannel or Web Locks. */
export function readPageLiveFiles(): Promise<LiveFiles | undefined> {
  sharedSources();
  return pageLiveFiles();
}

/** The page's one set of library sources, for composition roots that hand them to adapters. */
export function readLibraryLocations(): LibraryLocations {
  return sharedSources();
}

export function refreshFromFiles(logger: ILogger): Promise<void> {
  return refreshPaperRecords(sharedSources().fileSystem, logger);
}

export function createLibraryFileSystem(): LibraryFileSystem {
  return sharedSources().fileSystem;
}

export function readFolderFileSystem(): LibraryFileSystem {
  return sharedSources().folderFileSystem;
}

export function readLibraryLocation(): Promise<LibraryLocation> {
  return sharedSources().getLibrarySource();
}

export function refreshStoredLibraryLocation(): Promise<LibraryLocation> {
  return sharedSources().recheckLibrarySource();
}

export function attachPickedDir(): Promise<LibraryLocation> {
  return sharedSources().switchToPickedFolder();
}

/** Chooses the trial store in this page; the next probe elsewhere finds it once it holds files. */
export function startTrialLibrary(): Promise<LibraryLocation> {
  return sharedSources().startTrial();
}

/** Makes the owner's Mirror the library of this page; a reload asks for the sign-in again. */
export function openMirrorLibrary(mirror: MirrorDir): Promise<LibraryLocation> {
  return sharedSources().openMirror(mirror);
}

export function onLibraryFilesChanged(listener: (paths: string[]) => void): () => void {
  return sharedSources().onLibraryFilesChanged(listener);
}

export function onPaperRecordsRebuilt(listener: () => void): () => void {
  return sharedSources().onFolderRecordsRebuilt(listener);
}

