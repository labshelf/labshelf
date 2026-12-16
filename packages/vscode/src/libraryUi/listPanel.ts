/**
 * Opens the editor tab that browses the library: a webview running the shared library UI, which this panel feeds with
 * snapshots, the open folder and OCR jobs, and answers through the typed message handlers. Also declares the host
 * services the panel consumes and builds the HTML shell of the library webviews (the list and the sidebar).
 */
import * as vscode from 'vscode';
import { createNonce, isUnderDir } from '@labshelf/core';
import type { Annotation, BacklinkMap, CiteKeyRenameIo, HostToUi, ILogger, LibrarySnapshot, LibraryUiHost, NoteFileIo, NoteLinkIndex, PaperFilesState, PaperNotesStore, PaperRecord, PaperService, PathOps, RunCellPort, SimilarPaper, SpaceStore, SpacesHostPort, TextLayerJobView } from '@labshelf/core';
import type { LibraryEvents } from '../library/index.js';
import { sharingWebviews } from '../share/index.js';
import { createTabIcon, hasBundleFile, renderBundleMissingHtml, renderHtmlShell, webviewChunksDir } from '../ui/index.js';
import { answerListMessage, type ListHostContext } from './handlers.js';
import { showCitationMap, type CitationMapPorts } from './citationMap.js';
import { createFeedHostCompositionRoot, LibraryFeed } from './feed.js';
import type { SourceOpeners, SourcesPort } from './sources.js';
import { createLibraryRootNode, type LibraryNode } from './paths.js';

/** The slice of a paper's reader sidecar the panel reads. */
interface PaperSidecar {
  annotations: Annotation[];
  reading?: { page: number; updatedAt: string };
}

/** Folder changes, each of which refreshes the views itself and throws when it fails. */
interface ListFolderActions {
  create(parentDir: string, name: string): Promise<void>;
  rename(dir: string, name: string): Promise<void>;
  trash(dir: string): Promise<void>;
}

/** The writing projects that cite papers; the panel shows them under "Used in" and opens their sources. */
interface ListProjectBacklinks {
  index(): BacklinkMap;
  /** The folder of the ready project with this id. */
  projectFolder(id: string): string | undefined;
  onDidChange: vscode.Event<void>;
}

/** The open library's Spaces: the store whose Spaces hold papers and notes, the port that opens one and where a Space's folder is. */
export interface ListSpaces {
  current(): { store: SpaceStore; port: Pick<SpacesHostPort, 'openSpace'>; spaceDir(id: string): string } | undefined;
  /** Fires when the Space list may differ. */
  onDidChangeSpaces: vscode.Event<void>;
}

/** The notes that link to papers, for "Used in". */
interface ListNoteLinks {
  index(): Promise<NoteLinkIndex>;
  onDidChange: vscode.Event<void>;
}

export interface ListPanelDeps {
  addToSpace?: (ids: string[]) => Promise<boolean>;
  extensionUri: vscode.Uri;
  paperService: PaperService;
  events: LibraryEvents;
  logger: ILogger;
  pathOps: PathOps;
  /** Absolute path of papers/, or null while no library is configured. */
  getPapersRoot: () => string | null;
  /** The library's current snapshot, whose collections are the folder tree. */
  getSnapshot: () => LibrarySnapshot;
  folders: ListFolderActions;
  citationMap: CitationMapPorts;
  /** Adds, checks and reads the kinds that are not papers; absent where there is no Git and no disk (the web). */
  sources?: SourcesPort;
  /** Shows a source's files and the notes on them in a tab of its own. */
  sourceViewer?: SourceOpeners['viewer'];
  /** Called whenever the panel shows a different folder, so the sidebar tree can follow. */
  onDidNavigate?: (folder: LibraryNode) => void;
  /** Papers waiting for or undergoing OCR, shown on their rows while it runs. */
  textLayerJobs?: {
    current: () => TextLayerJobView[];
    onDidChange: (listener: (jobs: TextLayerJobView[]) => void) => vscode.Disposable;
  };
  /** Reads a paper's reader sidecar (annotations, reading position). Without it the panel shows no annotations. */
  loadSidecar?: (paperId: string) => Promise<PaperSidecar>;
  /** The paper notes (notes.qmd). Without it the panel serves read-only notes. */
  paperNotes?: PaperNotesStore;
  /** Runs a note's code cell; without it the notes show no Run button. */
  runCell?: RunCellPort;
  /** Stops a note's process of one language, so its next cell starts fresh. */
  restartCell?: NonNullable<LibraryUiHost['restartCell']>;
  /** Installs the Python cells run with, when the missing-python prompt asks. */
  installPython?: () => void;
  /** How the notes' noteFile requests read, write and pick files; without it they answer unsupported. */
  noteFileIo?: NoteFileIo;
  projectBacklinks?: ListProjectBacklinks;
  /** The notes linking to papers; without it "Used in" lists no notes. */
  noteLinks?: ListNoteLinks;
  /** The Spaces; without it "Used in" lists no Spaces and a Space or Space note cannot be opened. */
  spaces?: ListSpaces;
  /** What renaming a cite key counts and rewrites; undefined (or absent) where only the key changes. */
  citeKeyRename?: () => CiteKeyRenameIo | undefined;
  /** Papers with similar content, when the AI index is running. */
  findSimilar?: (paper: PaperRecord) => Promise<SimilarPaper[]>;
  /** A paper folder's files and their descriptions; `describe` resolves undefined when it refuses the name. */
  paperFiles?: {
    list(paperId: string): Promise<PaperFilesState>;
    describe(paperId: string, name: string, description: string): Promise<PaperFilesState | undefined>;
  };
}

/** <extension>/dist/library, for localResourceRoots. */
export function readLibraryBundleDir(extensionUri: vscode.Uri): vscode.Uri {
  return vscode.Uri.joinPath(extensionUri, 'dist', 'library');
}

const REOPEN = { library: 'the list', sidebar: 'the sidebar' } as const;

export async function listPanelHtml(webview: vscode.Webview, extensionUri: vscode.Uri, bundle: 'library' | 'sidebar' = 'library', withSources = false): Promise<string> {
  const dir = readLibraryBundleDir(extensionUri);
  const script = vscode.Uri.joinPath(dir, `${bundle}.js`);
  if (!(await hasBundleFile(script))) {
    return renderBundleMissingHtml({ title: 'LabShelf', heading: 'Sources bundle not built', file: `dist/library/${bundle}.js`, reopen: REOPEN[bundle] });
  }
  return renderHtmlShell({
    nonce: createNonce(),
    cspSource: webview.cspSource,
    title: 'LabShelf',
    stylesheetUrl: webview.asWebviewUri(vscode.Uri.joinPath(dir, `${bundle}.css`)).toString(),
    scriptUrl: webview.asWebviewUri(script).toString(),
    images: 'qmd',
    ...(bundle === 'library' ? { rootData: { 'library-defaults': JSON.stringify(readLibraryListDefaults()), ...(withSources ? { 'library-sources': 'true' } : {}) } } : {}),
  });
}

/** The sort and columns a library list starts with until the user changes them in it (Settings, Library). */
function readLibraryListDefaults(): { sortKey?: string; sortDir?: 1 | -1; columns?: string[] } {
  const config = vscode.workspace.getConfiguration('labshelf.library');
  const columns = config.get<string[]>('columns');
  return {
    sortKey: config.get<string>('defaultSort') ?? 'title',
    sortDir: config.get<string>('sortDirection') === 'desc' ? -1 : 1,
    ...(Array.isArray(columns) ? { columns } : {}),
  };
}

async function resolveShownFolder(wanted: LibraryNode | undefined, root: string, pathOps: PathOps): Promise<LibraryNode> {
  if (!wanted || wanted.isRoot || wanted.dirPath === root || !isUnderDir(wanted.dirPath, root, pathOps.sep)) { return createLibraryRootNode(root); }
  try {
    const stat = await vscode.workspace.fs.stat(vscode.Uri.file(wanted.dirPath));
    if (stat.type & vscode.FileType.Directory) { return { label: pathOps.basename(wanted.dirPath), dirPath: wanted.dirPath }; }
  } catch {
    // The folder is gone: fall through to the root.
  }
  return createLibraryRootNode(root);
}

export class ListWebviewPanel {
  public static currentPanel: ListWebviewPanel | undefined;

  private readonly _disposables: vscode.Disposable[] = [];
  private readonly _host: ListHostContext;
  private _folder: LibraryNode | undefined;
  /** The folder the UI shows, as the UI names it. */
  private _uiFolder: string | undefined;
  private readonly _feed: LibraryFeed;
  private _disposed = false;
  private _citationMapRequested = false;
  private _lastNotified: string | undefined;

  /** Reveals the open list panel, or opens one, on the given folder (papers/ when omitted). */
  public static createOrShow(deps: ListPanelDeps, folder?: LibraryNode): void {
    if (ListWebviewPanel.currentPanel) {
      ListWebviewPanel.currentPanel._panel.reveal(vscode.ViewColumn.One);
      void ListWebviewPanel.currentPanel.navigateTo(folder);
      return;
    }
    const panel = vscode.window.createWebviewPanel('labshelfList', folder?.label ?? 'Sources', vscode.ViewColumn.One, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [readLibraryBundleDir(deps.extensionUri), webviewChunksDir(deps.extensionUri)],
    });
    panel.iconPath = createTabIcon(deps.extensionUri);
    ListWebviewPanel.currentPanel = new ListWebviewPanel(panel, deps, folder);
  }

  /** Reveals or opens the panel and shows the citation map in it, once the UI is ready. */
  public static showCitationMap(deps: ListPanelDeps): void {
    const panel = ListWebviewPanel._revealOrOpen(deps);
    if (panel?._feed.queue.ready) { void showCitationMap(panel._host); } else if (panel) { panel._citationMapRequested = true; }
  }

  /** Reveals or opens the panel, without changing its folder, and selects the paper once the UI is ready. */
  public static async revealPaper(deps: ListPanelDeps, id: string): Promise<void> {
    await ListWebviewPanel._revealOrOpen(deps)?._feed.queue.post({ type: 'reveal', id });
  }

  /** Brings the panel forward and searches for papers with this tag. */
  public static async showTag(deps: ListPanelDeps, tag: string): Promise<void> {
    await ListWebviewPanel._revealOrOpen(deps)?._feed.queue.post({ type: 'searchTag', tag });
  }

  /** Reveals or opens the panel, without changing its folder, and posts the message to the UI once it is ready. */
  public static async postMessage(deps: ListPanelDeps, message: HostToUi): Promise<void> {
    await ListWebviewPanel._revealOrOpen(deps)?._feed.queue.post(message);
  }

  // Brings the panel forward on whatever folder it shows; createOrShow would navigate it.
  private static _revealOrOpen(deps: ListPanelDeps): ListWebviewPanel | undefined {
    if (ListWebviewPanel.currentPanel) { ListWebviewPanel.currentPanel._panel.reveal(vscode.ViewColumn.One); } else { ListWebviewPanel.createOrShow(deps); }
    return ListWebviewPanel.currentPanel;
  }

  private constructor(private readonly _panel: vscode.WebviewPanel, private readonly _deps: ListPanelDeps, folder?: LibraryNode) {
    this._folder = folder;
    this._feed = new LibraryFeed(_deps, (message) => this._panel.webview.postMessage(message), () => this._resolveFolder());
    this._host = this._hostContext();
    // The shell is rendered once; folder changes and paper events arrive as messages, so the UI keeps its state.
    void listPanelHtml(this._panel.webview, _deps.extensionUri, 'library', _deps.sources !== undefined).then((html) => {
      if (!this._disposed) { this._panel.webview.html = html; }
    });
    this._panel.webview.onDidReceiveMessage((raw: unknown) => answerListMessage(this._host, raw), null, this._disposables);
    this._disposables.push(sharingWebviews.attach(this._panel.webview));
    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
  }

  /** The folder shown, so the sidebar tree can select it. */
  public get currentFolder(): LibraryNode | undefined {
    return this._folder;
  }

  /** Shows the given folder; anything missing or outside papers/ falls back to the library root. */
  public async navigateTo(folder?: LibraryNode): Promise<void> {
    this._folder = folder;
    await this._pushState();
  }

  /** Re-reads the library; called after folders are created, renamed, moved or deleted. */
  public async refresh(): Promise<void> {
    await this._pushState();
  }

  /** Keeps the panel on the same folder after it (or one of its ancestors) moved from oldDir to newDir. */
  public async followFolderMove(oldDir: string, newDir: string): Promise<void> {
    const current = this._folder;
    if (current && !current.isRoot && isUnderDir(current.dirPath, oldDir, this._deps.pathOps.sep)) {
      const dirPath = newDir + current.dirPath.slice(oldDir.length);
      this._folder = { label: this._deps.pathOps.basename(dirPath), dirPath };
    }
    await this._pushState();
  }

  private _hostContext(): ListHostContext {
    return createFeedHostCompositionRoot(this._deps, this._feed, {
      onReady: async () => {
        this._feed.queue.markReady(); this._uiFolder = undefined;
        await this._pushState();
        await this._feed.queue.flush();
        if (this._citationMapRequested) { this._citationMapRequested = false; await showCitationMap(this._host); }
      },
      onNavigate: (dir) => this._showFolder(this._nodeFor(dir), false),
    });
  }

  private _nodeFor(dirPath: string): LibraryNode {
    return dirPath === this._deps.getPapersRoot() ? createLibraryRootNode(dirPath) : { label: this._deps.pathOps.basename(dirPath), dirPath };
  }

  // Shows `folder` in the tab title and the sidebar tree; `tellUi` also opens it in the UI when the UI is elsewhere.
  private _showFolder(folder: LibraryNode, tellUi: boolean): void {
    this._folder = folder;
    this._panel.title = folder.isRoot ? 'Sources' : folder.label;
    const ui = this._feed.paths()?.toUi(folder.dirPath) ?? undefined;
    if (tellUi && ui && ui !== this._uiFolder) { void this._feed.queue.post({ type: 'navigate', folder: ui }); }
    this._uiFolder = ui;
    if (this._lastNotified !== folder.dirPath) {
      this._lastNotified = folder.dirPath;
      this._deps.onDidNavigate?.(folder);
    }
  }

  private async _pushState(): Promise<void> {
    await this._feed.push();
  }

  // The folder is resolved while the snapshot is read; it is shown only if no newer push overtook this one.
  private async _resolveFolder(): Promise<() => void> {
    const root = this._feed.paths()?.root;
    const folder = root ? await resolveShownFolder(this._folder, root, this._deps.pathOps) : undefined;
    return () => { if (folder) { this._showFolder(folder, true); } };
  }

  /** Clears the static panel reference, detaches event listeners, and disposes the webview panel. */
  public dispose(): void {
    // panel.dispose() below re-enters through onDidDispose.
    if (this._disposed) { return; }
    this._disposed = true;
    this._feed.dispose();
    if (ListWebviewPanel.currentPanel === this) { ListWebviewPanel.currentPanel = undefined; }
    this._panel.dispose();
    while (this._disposables.length) { this._disposables.pop()?.dispose(); }
  }
}
