// The LabShelf editor for .tex and .typ files (D1): a custom text editor whose webview hosts the core source editor over the file's TextDocument, one authority per document shared by every panel on it, and the project files it may read.
import * as vscode from "vscode";

import {
  createNonce, createProjectNotesStore, isConsultOutbound, parseSourceEditorOutbound,
  type Annotation, type DictionaryStore, type ILogger, type NoteInsertSource, type PaperNotesStore, type PaperRecord, type SourceAuthority, type SourceEditorCommand, type SourceEditorInbound, type SourceEditorOutbound, type SelectionPopupPrefs, type TypingHelpers,
} from "@labshelf/core";
import { sharingWebviews } from "../../share/index.js";
import type { EditorPrefsHost } from "./editorPrefsHost.js";
import type { SourceFileComments, SourceFileSuggestions } from "../../collab/index.js";
import { hasBundleFile, renderBundleMissingHtml, renderHtmlShell, webviewChunksDir } from "../../ui/index.js";
import type { ActiveSource, SourceView } from "../activeSource.js";
import { createProjectNoteFiles, deriveBuildRootPath, findOwningProject, type WritingProjects } from "../projects/index.js";
import { ProjectSearchSession } from "../search/index.js";
import { currentInlinePreviews, previewVisibility, type InlinePreviewEndpoint } from "../preview/index.js";
import { buildReaderBoot, createReaderEndpoint, getReaderPrefs, readReaderBundleDir, type ReaderEndpoint } from "../../reader/index.js";
import { isArticleSource, isReaderEnvelope, isReaderPaneMessage, readerPaneBoot, readerPaneSetShown, wrapReaderMessage, type ReaderPaneMessage } from "./readerPane.js";
import { projectChatAvailability } from "../projectChat/index.js";
import { createSourceBridges, type ReviewModeStore, type SourceBridges, type SourceReviewMode } from "./bridges.js";
import { createCodeChangeFeed, createNoteChangeFeed } from "./codeFiles.js";
import { openProjectOutputs, type OutputSourceHost } from "../outputs/index.js";
import { createDeckWorkspaceBridge, currentPdfjs, isDeckSource, type DeckWorkspaceBridge } from "./deckWorkspaceHost.js";
import { describePdfjsAssets, pdfjsResourceRoots } from "./pdfjsAssets.js";
import { createDocumentSync } from "./documentSync.js";
import { lineBreakOf, sourceAuthorities } from "./authorities.js";
import type { DiskMerge } from "../../localSync/index.js";
import { createAutosave } from "../../localSync/index.js";
import { createConsultFiles, createVscodeConsultIo, showConsultWindowsOpen } from "../../consult/index.js";
import { createSourcePresence, currentSourcePresence, type PeerSelection } from "./presenceBridge.js";
import { currentProjectGlossaries } from "../../glossary/projectGlossaryHost.js";

export const SOURCE_EDITOR_VIEW_TYPE = "labshelf.sourceEditor";

export interface SourceEditorProviderDeps {
  extensionUri: vscode.Uri;
  /** The writing projects a file belongs to, and the disk its project files are read from. */
  projects: Pick<WritingProjects, "list" | "paths" | "data" | "fs">;
  logger: ILogger;
  /** Each open panel registers its view here, so Build, Show in Preview and reverse search find it. */
  activeSource: Pick<ActiveSource, "register" | "current">;
  /** The open library's papers, for the editor's citations. */
  library: { listPapers(): Promise<PaperRecord[]> };
  /** Adds the paper a pasted DOI or arXiv id names to the library; without it such a paste the library lacks stays text. */
  importPaper?(input: string): Promise<PaperRecord>;
  /** The papers' notes, for the "N notes" gutter. */
  paperNotes: Pick<PaperNotesStore, "read">;
  /** Where the equations and outputs of a project's notes and its cited papers' notes are read from, for "Insert from note". */
  noteSource(project: NonNullable<ReturnType<typeof findOwningProject>>): NoteInsertSource;
  /** Shows a paper's notes where the library page does. */
  openNotes(paperId: string): void;
  /** A paper's highlights, for citing one and the cite hover. */
  highlightsOf?(paperId: string): Promise<Annotation[]>;
  /** Opens a paper in the reader, at a page when given. */
  openPaper?(paperId: string, page?: number): void;
  /** The comment manager's port, read when a panel opens; absent where comments do not run (the web). */
  comments?(): SourceFileComments | undefined;
  /** The suggestion store's port, read when a panel opens; absent where it does not run (the web). */
  suggestions?(): SourceFileSuggestions | undefined;
  /** The machine-local spelling dictionaries and the user's words; without it the page proofs nothing. */
  dictionaries?: DictionaryStore;
  /** The typing helpers' switches, stored in the library's editor-prefs.json; without it the panels keep them for the session only. */
  editorPrefs?: EditorPrefsHost;
  /** Where each project's review mode is kept (the workspace state); without it no panel offers review. */
  state?: Pick<vscode.Memento, "get" | "update">;
  /** This machine's source folders of linked outputs; absent on the web, where the page links no outputs. */
  outputSources?: OutputSourceHost;
  /** Takes a disk change of the open file into its dirty document by a merge; without it VS Code's own reload rules apply. */
  diskMerge?: DiskMerge;
}

/** A project's review mode is kept under this key; Editing until the user picks Reviewing. */
const reviewModeKey = (projectId: string): string => `labshelf.reviewMode.${projectId}`;

/** The stored mode of a project; a panel reads it when it opens, so another panel's change shows after reopening. */
function createReviewModeStore(state: NonNullable<SourceEditorProviderDeps["state"]>, projectId: string, logger: ILogger): ReviewModeStore {
  return {
    get: () => state.get<SourceReviewMode>(reviewModeKey(projectId)) === "reviewing" ? "reviewing" : "editing",
    set: (mode) => { void Promise.resolve(state.update(reviewModeKey(projectId), mode)).catch((error: unknown) => logger.error("writing/sourceEditor", error, { action: "storeReviewMode", projectId })); },
  };
}

type Request = Extract<SourceEditorOutbound, { type: "request" }>;
type Response = Extract<SourceEditorInbound, { type: "response" }>;

/** <extension>/dist/sourceEditor, for localResourceRoots. */
function bundleDirectory(extensionUri: vscode.Uri): vscode.Uri {
  return vscode.Uri.joinPath(extensionUri, "dist", "sourceEditor");
}

/** Every page may show PDF pages: a talk's or poster's workspace, and Cite from Library's popup and the cite hover in any file. An article's page also hosts the reader, whose pdf.js layers style elements inline. */
async function sourceEditorHtml(webview: vscode.Webview, extensionUri: vscode.Uri, hostsReader = false): Promise<string> {
  const dir = bundleDirectory(extensionUri);
  const script = vscode.Uri.joinPath(dir, "sourceEditor.js");
  if (!(await hasBundleFile(script))) {
    return renderBundleMissingHtml({ title: "LabShelf Editor", heading: "Source editor bundle not built", file: "dist/sourceEditor/sourceEditor.js", reopen: "the file" });
  }
  return renderHtmlShell({
    nonce: createNonce(),
    cspSource: webview.cspSource,
    title: "LabShelf Editor",
    stylesheetUrl: webview.asWebviewUri(vscode.Uri.joinPath(dir, "sourceEditor.css")).toString(),
    scriptUrl: webview.asWebviewUri(script).toString(),
    images: "qmd",
    pdfPages: true,
    wasm: true,
    inlineStyles: hostsReader,
  });
}

/** The first message a panel gets: the file, its project and the authority's text, LF inside the editor. */
function initMessage(
  document: vscode.TextDocument, authority: SourceAuthority, projects: SourceEditorProviderDeps["projects"], review: ReturnType<SourceBridges["review"]>, typing: TypingHelpers | undefined,
  selectionPopup?: SelectionPopupPrefs,
): SourceEditorInbound {
  const file = document.uri.fsPath;
  const project = document.uri.scheme === "file" ? findOwningProject(projects, file) : undefined;
  const path = project ? deriveBuildRootPath(projects.paths, project, file) : projects.paths.basename(file);
  return {
    type: "init", path, projectId: project?.settings.id ?? "", language: file.endsWith(".typ") ? "typst" : "latex",
    text: authority.text().replace(/\r\n/g, "\n"), lineBreak: lineBreakOf(document), version: authority.version,
    readOnly: false, dirty: document.isDirty,
    mathPreview: vscode.workspace.getConfiguration("labshelf.writing").get<boolean>("mathPreview", true),
    spelling: vscode.workspace.getConfiguration("labshelf.writing").get<boolean>("spelling", true),
    ...(review && { review }), ...(typing && { typing }), ...(selectionPopup && { selectionPopup }),
  };
}

/** Answers a request of the page from the workspace bridge, else the bridges; a rejection is its error response. */
async function answerRequest(request: Request, bridges: SourceBridges, deck: DeckWorkspaceBridge | undefined): Promise<Response> {
  const { id, method, params } = request;
  try {
    return { type: "response", id, ok: true, value: await (deck?.handle(method, params) ?? bridges.handle(method, params)) };
  } catch (error) {
    return { type: "response", id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Notes of a file that belongs to no project: nothing to list or read. */
const NO_NOTES: NoteInsertSource = {
  listProjectNotes: async () => [], readProjectNote: async () => undefined, listCitedPaperIds: async () => [], readPaperNote: async () => undefined,
};

type Post = (message: SourceEditorInbound | { type: string; [key: string]: unknown }) => void;

/** The channel to the page: nothing reaches it before it is listening (its init carries everything sent until then), and a reveal asked before waits for it. */
function createPage(panel: vscode.WebviewPanel) {
  let ready = false;
  let pendingReveal: number | undefined;
  const post: Post = (message) => {
    if (ready) { void panel.webview.postMessage(message); }
  };
  return {
    post,
    becomeReady(): void { ready = true; },
    reveal(line: number): void {
      panel.reveal(panel.viewColumn, true);
      if (ready) { post({ type: "reveal", line }); } else { pendingReveal = line; }
    },
    flushReveal(): void {
      if (pendingReveal === undefined) { return; }
      post({ type: "reveal", line: pendingReveal });
      pendingReveal = undefined;
    },
  };
}

type Page = ReturnType<typeof createPage>;

/** The open panels by document, for a command that only the page runs (Insert Symbol Table, Project Glossary). */
const openPanels = new Map<string, Set<{ panel: vscode.WebviewPanel; page: Page }>>();

/** Posts a command to the LabShelf editor of the file, the active panel first; false when none is open. */
export function postSourceEditorCommand(uri: vscode.Uri, command: SourceEditorCommand): boolean {
  const panels = [...(openPanels.get(uri.toString()) ?? [])];
  const target = panels.find((open) => open.panel.active) ?? panels.at(-1);
  target?.page.post({ type: "command", command });
  return target !== undefined;
}

function trackPanel(document: vscode.TextDocument, panel: vscode.WebviewPanel, page: Page): vscode.Disposable {
  const key = document.uri.toString();
  const entry = { panel, page };
  const set = openPanels.get(key) ?? new Set();
  set.add(entry);
  openPanels.set(key, set);
  return { dispose: () => { set.delete(entry); if (set.size === 0 && openPanels.get(key) === set) { openPanels.delete(key); } } };
}

/** The editor takes part in activeSource: its cursor line answers Show in Preview, and the editor title actions and the citation insert reach the page as one command each. */
function createSourceView(document: vscode.TextDocument, page: Page, cursor: { line: number }, consultWindows: { open: boolean }): SourceView {
  return {
    uri: document.uri,
    line: () => cursor.line,
    consultWindowsOpen: () => consultWindows.open,
    reveal: (line) => page.reveal(line),
    updates: {
      insertText: (text) => page.post({ type: "command", command: { kind: "insertText", text } }),
      insertSnippet: (snippet) => page.post({ type: "command", command: { kind: "insertSnippet", snippet } }),
      insertBlock: (block) => page.post({ type: "command", command: { kind: "insertBlock", block } }),
      wrap: (style) => page.post({ type: "command", command: { kind: "wrap", style } }),
      citeFromLibrary: () => page.post({ type: "command", command: { kind: "citeFromLibrary" } }),
      linkOutput: () => page.post({ type: "command", command: { kind: "linkOutput" } }),
      insertFromNote: () => page.post({ type: "command", command: { kind: "insertFromNote" } }),
      consult: () => page.post({ type: "command", command: { kind: "consult" } }),
      cycleConsultFocus: (backward) => page.post({ type: "command", command: { kind: "cycleConsultFocus", backward } }),
    },
  };
}

/** The bridges of the file's owning project as the projects list it now. */
function createPanelBridges(deps: SourceEditorProviderDeps, document: vscode.TextDocument, webview: vscode.Webview): SourceBridges {
  const project = document.uri.scheme === "file" ? findOwningProject(deps.projects, document.uri.fsPath) : undefined;
  return createSourceBridges({
    outputs: project && deps.outputSources ? openProjectOutputs(deps.outputSources, project, deps.projects.fs, deps.projects.paths.join) : undefined,
    citations: { store: { fs: deps.projects.fs, paths: deps.projects.paths, logger: deps.logger }, pdfAssets: () => describePdfjsAssets(webview, currentPdfjs()) },
    comments: deps.comments?.(),
    // A file in no project has no mode to keep, so it offers no review.
    suggestions: deps.suggestions?.(), reviewMode: project && deps.state ? createReviewModeStore(deps.state, project.settings.id, deps.logger) : undefined,
    uri: document.uri, projectRoot: project ? vscode.Uri.file(project.folder) : undefined, library: deps.library,
    notes: { ...(project ? deps.noteSource(project) : NO_NOTES), read: (paperId) => deps.paperNotes.read(paperId) },
    projectNotes: project ? { store: createProjectNotesStore(createProjectNoteFiles(deps.projects), deps.logger), projectId: project.settings.id } : undefined,
    openNotes: deps.openNotes, ...(deps.highlightsOf && { highlightsOf: deps.highlightsOf }), ...(deps.openPaper && { openPaper: deps.openPaper }), ...(deps.importPaper && { importPaper: deps.importPaper }), dictionaries: deps.dictionaries, editorPrefs: deps.editorPrefs, logger: deps.logger,
    // Share opens the project's dialog over this editor (attached to the sharing webviews below) rather than in the side bar.
    shareProject: project ? () => sharingWebviews.openIn(webview, { kind: "shareProject", projectId: project.folder }) : undefined,
    glossary: project ? currentProjectGlossaries()?.forProject(project) : undefined,
  });
}

/** The last peers posted to the page, resent once the page is ready. */
interface PeerMemory { last?: PeerSelection[] }

/** In a shared project the page's selection is published and the peers on the file are posted back. */
function openPresence(document: vscode.TextDocument, post: Post, peers: PeerMemory): ReturnType<typeof createSourcePresence> | undefined {
  const sharing = currentSourcePresence();
  return sharing && createSourcePresence({
    document,
    publish: (uri, selection) => sharing.publishSelection(uri, selection),
    unpublish: (uri) => sharing.dropSelection(uri),
    subscribePeers: (uri, listener) => sharing.peersOf(uri, listener),
    post: (message) => {
      if (message.type === "peers") { peers.last = message.peers; }
      post(message);
    },
  });
}

/** Everything one open panel works with. */
interface PanelSession {
  document: vscode.TextDocument;
  authority: SourceAuthority;
  projects: SourceEditorProviderDeps["projects"];
  page: Page;
  bridges: SourceBridges;
  /** New bridges for the owning project as listed now; a panel restored with the window resolves before the projects are listed. */
  createBridges(): SourceBridges;
  sync: ReturnType<typeof createDocumentSync>;
  focus: vscode.EventEmitter<boolean>;
  cursor: { line: number };
  /** Whether the page has a consult window open, as it last said. */
  consultWindows: { open: boolean };
  peers: PeerMemory;
  presence: ReturnType<typeof createSourcePresence> | undefined;
  /** The file's comment threads, followed from the page's first ready until the panel closes. */
  commentWatch: { current?: vscode.Disposable };
  /** The file's tracked changes, followed the same way. */
  suggestionWatch: { current?: vscode.Disposable | undefined };
  /** The talk and poster workspace's requests and build state; undefined for any other file. */
  deck: DeckWorkspaceBridge | undefined;
  deckWatch: { current?: vscode.Disposable | undefined };
  /** The typing helpers shared by both apps; undefined where there is none. */
  editorPrefs: EditorPrefsHost | undefined;
  /** The files the panel's consult windows edit, one session per window key. */
  consult: ReturnType<typeof createConsultFiles>;
  /** The page's subscription to changes of the typing helpers. */
  typingWatch: { current?: vscode.Disposable | undefined };
  /** The project's preview inside an article's page; undefined for any other file. */
  inline: InlinePane | undefined;
}

type Project = NonNullable<ReturnType<typeof findOwningProject>>;

/** The reader of an article's page: booted on every mount of its pane, attached to the project's previews while it lives. */
interface InlinePane {
  handle(message: ReaderPaneMessage): void;
  receive(message: unknown): void;
  focus(): void;
  dispose(): void;
}

/** The folders an article's page reads its project's PDF from: a LaTeX build leaves it beside the root, a Typst one in the project's build folder. */
function inlinePreviewRoots(deps: SourceEditorProviderDeps, project: Project): vscode.Uri[] {
  return [readReaderBundleDir(deps.extensionUri), vscode.Uri.file(project.folder), vscode.Uri.file(deps.projects.data.projectBuildDir(project.settings.id))];
}

function openInlinePane(deps: SourceEditorProviderDeps, panel: vscode.WebviewPanel, document: vscode.TextDocument, project: Project): InlinePane {
  const webview = panel.webview;
  let current: { endpoint: ReaderEndpoint; inline: InlinePreviewEndpoint; attached: vscode.Disposable } | undefined;
  let mounts = 0;
  let disposed = false;
  const release = (): void => {
    current?.attached.dispose();
    current?.endpoint.dispose();
    current = undefined;
  };
  const mount = async (): Promise<void> => {
    // A reloaded page mounts again: its old reader is gone, so the endpoint is made anew.
    const mounted = ++mounts;
    release();
    const previews = currentInlinePreviews();
    const start = await previews?.prepareInline(project, document.uri.fsPath);
    if (!previews || !start || disposed || mounted !== mounts) { return; }
    const endpoint = createReaderEndpoint(start.deps, start.source, {
      post: (message) => void webview.postMessage(wrapReaderMessage(message)),
      asWebviewUri: (uri) => webview.asWebviewUri(uri),
    });
    const inline: InlinePreviewEndpoint = {
      controller: endpoint.controller,
      showDocument: (pdf, title) => endpoint.showDocument(pdf, title),
      setShown: (shown) => void webview.postMessage(readerPaneSetShown(shown)),
    };
    const { boot, viewerCssUrl } = buildReaderBoot(webview, {
      pdfUri: start.source.pdfUri, paperId: start.source.paper.id, paperTitle: start.source.paper.title,
      preview: true, prefs: getReaderPrefs(), pdfjs: start.deps.locatePdfjs(), isMac: start.deps.isMac,
    });
    // The boot goes first: the attach sends the pane's shown state, and the build status waits for the reader's init.
    void webview.postMessage(readerPaneBoot(boot, viewerCssUrl));
    current = { endpoint, inline, attached: previews.attachInline(project.folder, inline, start.root) };
    if (panel.active) { previews.focusInline(inline); }
  };
  return {
    handle(message) {
      if (message.type === "mount") {
        mount().catch((error: unknown) => deps.logger.error("writing/sourceEditor", error, { action: "mountInlinePreview", projectFolder: project.folder }));
      } else if (message.type === "shown") {
        currentInlinePreviews()?.setInlineShown(message.shown);
      }
    },
    receive(message) { void current?.endpoint.controller.handle(message); },
    focus() { if (current) { currentInlinePreviews()?.focusInline(current.inline); } },
    dispose() { disposed = true; release(); },
  };
}

/** The page is listening: send it the file, its problems, comments, the peers and any reveal that waited. */
async function sendReady(session: PanelSession): Promise<void> {
  // Read before the page becomes ready, so the init carries the stored switches and no change slips between the read and the subscription below.
  const typing = await session.editorPrefs?.typing();
  const selectionPopup = await session.editorPrefs?.selectionPopup();
  session.bridges.dispose();
  session.bridges = session.createBridges();
  const { page, bridges, commentWatch, suggestionWatch } = session;
  page.becomeReady();
  page.post(initMessage(session.document, session.authority, session.projects, bridges.review(), typing, selectionPopup));
  session.typingWatch.current?.dispose();
  const unsubscribe = session.editorPrefs?.onChange((next) => page.post({ type: "typing", typing: next }));
  const unsubscribePopup = session.editorPrefs?.onSelectionPopupChange((next) => page.post({ type: "selectionPopup", selectionPopup: next }));
  session.typingWatch.current = unsubscribe && { dispose: () => { unsubscribe(); unsubscribePopup?.(); } };
  page.post(bridges.problems());
  commentWatch.current?.dispose();
  commentWatch.current = bridges.watchComments(page.post);
  suggestionWatch.current?.dispose();
  suggestionWatch.current = bridges.review() ? bridges.watchSuggestions(page.post) : undefined;
  if (session.peers.last) { page.post({ type: "peers", peers: session.peers.last }); }
  session.deckWatch.current?.dispose();
  session.deckWatch.current = session.deck?.watch(page.post);
  page.flushReveal();
}

/** `isCurrent` says whether the panel is the LabShelf editor in use, whose consult windows the F6 context key follows. */
function handlePageMessage(raw: unknown, session: PanelSession, isCurrent: () => boolean): void {
  const message = parseSourceEditorOutbound(raw);
  if (!message) { return; }
  if (message.type === "ready") {
    void sendReady(session);
  } else if (message.type === "focus") {
    session.focus.fire(message.focused);
  } else if (message.type === "consultWindows") {
    session.consultWindows.open = message.open;
    if (isCurrent()) { showConsultWindowsOpen(message.open); }
  } else if (message.type === "selection") {
    session.cursor.line = message.line;
    session.presence?.selection(message);
  } else if (message.type === "request") {
    void answerRequest(message, session.bridges, session.deck).then(session.page.post);
  } else if (message.type === "addSuggestions" || message.type === "removeSuggestions" || message.type === "reviewMode") {
    void session.bridges.receiveReview(message);
  } else {
    void session.sync.receive(message);
  }
}

const isSearchEnvelope = (raw: unknown): raw is { type: "projectSearch"; message: unknown } =>
  typeof raw === "object" && raw !== null && (raw as { type?: unknown }).type === "projectSearch";

/** What the panel listens to; the panel's disposal releases them all. */
function listenToPanel(deps: SourceEditorProviderDeps, panel: vscode.WebviewPanel, session: PanelSession, view: SourceView): vscode.Disposable[] {
  const { document, focus, page } = session;
  const registration = deps.activeSource.register(view, focus.event);
  const previewFolder = document.uri.scheme === "file" ? findOwningProject(deps.projects, document.uri.fsPath)?.folder : undefined;
  const postPreviewOpen = (): void => {
    if (previewFolder !== undefined) { void panel.webview.postMessage({ type: "previewOpen", open: previewVisibility.isOpen(previewFolder) }); }
  };
  // The chat icon shows only for a project with a chat, which is a shared one (D2).
  const postProjectChat = (): void => {
    void panel.webview.postMessage({ type: "projectChat", available: previewFolder !== undefined && projectChatAvailability.isAvailable(previewFolder) });
  };
  // The floating search covers this file's project, with the same searches, opens and replacements as the bottom panel.
  const search = new ProjectSearchSession({ projects: deps.projects, logger: () => deps.logger },
    (message) => void panel.webview.postMessage({ type: "projectSearch", message }), () => (document.uri.scheme === "file" ? document.uri.fsPath : undefined));
  // A panel that opens or is restored in front reports no view state change, so it would never become the current source.
  if (panel.active) { focus.fire(true); }
  return [
    focus,
    { dispose: () => session.commentWatch.current?.dispose() },
    { dispose: () => session.suggestionWatch.current?.dispose() },
    { dispose: () => session.deckWatch.current?.dispose() },
    { dispose: () => session.typingWatch.current?.dispose() },
    { dispose: () => session.presence?.dispose() },
    registration,
    panel.onDidChangeViewState(() => focus.fire(panel.active)),
    // Revealed points and the logs go to the article tab focused last.
    focus.event((focused) => { if (focused) { session.inline?.focus(); } }),
    { dispose: () => session.inline?.dispose() },
    // The build's and other extensions' diagnostics of this file, whenever any collection changes them.
    vscode.languages.onDidChangeDiagnostics((event) => {
      const key = document.uri.toString();
      if (event.uris.some((changed) => changed.toString() === key)) { page.post(session.bridges.problems()); }
    }),
    search,
    previewVisibility.onDidChange((changed) => { if (changed === previewFolder) { postPreviewOpen(); } }),
    projectChatAvailability.onDidChange(postProjectChat),
    // The floating search's messages travel in a "projectSearch" envelope beside the editor's own.
    panel.webview.onDidReceiveMessage((raw: unknown) => {
      if (isSearchEnvelope(raw)) { void search.handle(raw.message); return; }
      // The consult window's messages ride the same way, each naming its window.
      if (isConsultOutbound(raw)) { void session.consult.handle(raw); return; }
      // An article's page hosts the project's preview: its pane's control and the reader's own traffic.
      if (isReaderPaneMessage(raw)) { session.inline?.handle(raw); return; }
      if (isReaderEnvelope(raw)) { session.inline?.receive(raw.message); return; }
      // A page that starts or reloads learns whether the PDF is open, for its eye button.
      if ((raw as { type?: unknown } | null)?.type === "ready") { postPreviewOpen(); postProjectChat(); }
      return handlePageMessage(raw, session, () => deps.activeSource.current() === view);
    }),
  ];
}

/** The consult windows of a panel: their requests answered over the library and the panel's project, their files as clients of the shared authorities. */
function openConsult(deps: SourceEditorProviderDeps, project: ReturnType<typeof findOwningProject>, post: Post, autosave: ReturnType<typeof createAutosave>): ReturnType<typeof createConsultFiles> {
  const io = createVscodeConsultIo({ library: deps.library, projects: deps.projects, highlightsOf: deps.highlightsOf, paperNotes: deps.paperNotes, projectFolder: project?.folder });
  return createConsultFiles({
    post, io, projectId: project?.settings.id, projectFolder: project?.folder, projects: deps.projects, library: deps.library,
    authorities: sourceAuthorities, autosave, logger: deps.logger,
  });
}

export function createSourceEditorProvider(deps: SourceEditorProviderDeps): vscode.CustomTextEditorProvider {
  const codeChanges = createCodeChangeFeed();
  const noteChanges = createNoteChangeFeed();
  return {
    async resolveCustomTextEditor(document, panel) {
      const { extensionUri, logger } = deps;
      const deck = isDeckSource(document);
      const project = document.uri.scheme === "file" ? findOwningProject(deps.projects, document.uri.fsPath) : undefined;
      // An article (a LaTeX or Typst source that is no talk or poster) shows its project's PDF inside its own page.
      const article = project?.kind === "ready" && isArticleSource(document.uri.fsPath, document.getText()) ? project : undefined;
      panel.webview.options = {
        enableScripts: true,
        localResourceRoots: [bundleDirectory(extensionUri), webviewChunksDir(extensionUri), ...pdfjsResourceRoots(currentPdfjs()), ...(article ? inlinePreviewRoots(deps, article) : [])],
      };
      const authority = sourceAuthorities.acquire(document);
      const page = createPage(panel);
      const autosave = createAutosave();
      const peers: PeerMemory = {};
      const cursor = { line: 1 };
      const session: PanelSession = {
        document, authority, projects: deps.projects, page, cursor, consultWindows: { open: false }, peers, commentWatch: {}, suggestionWatch: {},
        deck: deck ? createDeckWorkspaceBridge(document, logger) : undefined, deckWatch: {},
        editorPrefs: deps.editorPrefs, typingWatch: {},
        bridges: createPanelBridges(deps, document, panel.webview), createBridges: () => createPanelBridges(deps, document, panel.webview),
        sync: createDocumentSync({ document, authority, applyEdit: (edit) => vscode.workspace.applyEdit(edit), post: page.post, logger }),
        focus: new vscode.EventEmitter<boolean>(),
        presence: project ? openPresence(document, page.post, peers) : undefined,
        consult: openConsult(deps, project, page.post, autosave),
        inline: article ? openInlinePane(deps, panel, document, article) : undefined,
      };
      const subscriptions = [...listenToPanel(deps, panel, session, createSourceView(document, page, cursor, session.consultWindows)), sharingWebviews.attach(panel.webview)];
      // A saved or rewritten code file redraws the marks of the listings copied from it.
      subscriptions.push(codeChanges.subscribe(() => page.post({ type: "codeChanged" })));
      // A saved or rewritten note redraws the marks of the equations copied from it.
      subscriptions.push(noteChanges.subscribe(() => page.post({ type: "notesChanged" })));
      // A linked source file, a copy or the outputs file changed: the page resolves its output references again.
      if (project && deps.outputSources) {
        const outputs = openProjectOutputs(deps.outputSources, project, deps.projects.fs, deps.projects.paths.join);
        subscriptions.push(outputs.watch(() => page.post({ type: "outputsChanged" })));
      }
      subscriptions.push({ dispose: () => session.bridges.dispose() }, trackPanel(document, panel, page));
      // The project's glossary.json or a paper's glossary changed: the page reads its panel, hover and symbol table again.
      const glossary = project ? currentProjectGlossaries()?.forProject(project) : undefined;
      if (glossary) { subscriptions.push(glossary.watch(() => page.post({ type: "glossaryChanged" }))); }
      const tracked = deps.diskMerge?.track(document);
      if (tracked) { subscriptions.push(tracked); }
      panel.onDidDispose(() => {
        session.sync.dispose();
        session.consult.dispose();
        autosave.dispose();
        while (subscriptions.length) { subscriptions.pop()?.dispose(); }
        sourceAuthorities.release(document);
      });
      panel.webview.html = await sourceEditorHtml(panel.webview, extensionUri, article !== undefined);
    },
  };
}
