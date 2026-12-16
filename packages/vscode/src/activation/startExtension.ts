// Activates the extension on either platform: wires services, commands, the Library sidebar, the list panel and the Writing view.
import * as vscode from "vscode";

import { createPaperFiles, createLibraryLayout, notesText, type PaperObjectsPort } from "@labshelf/core";
import { createReaderCite, createVsCodeNoteFileIo, type PdfjsLocator } from "../reader/index.js";
import { ListWebviewPanel, NoteLinkIndexer, createNoteSource } from "../libraryUi/index.js";
import { importPaperByIdentifier, registerCommands, registerAiCommands, type FolderCommandHost, type ActiveServices } from "../command/index.js";
import {
  ConflictHandling, VscodeFileSystem, createLibraryEvents, moveLibraryRootToConfig, registerConflictCommand, registerSyncGuideCommand, resolveLibraryRoot, type LibraryEvents,
} from "../library/index.js";
import type { ExtensionPlatform } from "./extensionPlatform.js";
import { createVsCodeSourceFacts, postFetch } from "../equations/equationPort.js";
import type { HostAdapters } from "./hostAdapters.js";
import { ExternalChangeHandling } from "./externalChangeHandling.js";
import { LibraryRootController } from "./libraryRootController.js";
import { registerLibraryCommands } from "./registerLibraryCommands.js";
import { registerLibrarySidebar } from "./registerLibrarySidebar.js";
import { registerPanelCommands, type PanelCommandsDeps } from "./registerPanelCommands.js";
import { registerSettingsTab } from "./settingsPanel.js";
import { registerWritingView } from "./registerWritingView.js";
import { registerNotebookCommands, registerProjectNoteCommands } from "../writing/projects/index.js";
import { registerNoteLens } from "../writing/citations/index.js";
import { registerCodeLinks, registerNoteLinks } from "../writing/index.js";
import { registerOutputLinks } from "../writing/outputs/index.js";
import { registerNotesEditor, type NotesEditorProviderDeps } from "../writing/notesEditor/index.js";
import { createEditorPrefsHost, type EditorPrefsHost } from "../writing/sourceEditor/index.js";
import { openPaperLinkText } from "../writing/index.js";
import { registerDeckEditor } from "../writing/deckEditor/index.js";
import { createDiskMerge, type DiskMerge } from "../localSync/index.js";
import { registerProjectChat } from "../writing/projectChat/index.js";
import { registerSpaces, addToSpace, type SpacesService } from "../spaces/index.js";
import { startAiService } from "./startAiService.js";
import { createAiSettingsStoreOnce } from "../ai/aiSettingsStore.js";
import { createAiServiceHolder, followAiSettings, type AiServiceHolder } from "../ai/aiServiceHolder.js";
import { registerAccountCommand } from "../account/index.js";
import { createPaperGlossaryHost, paperGlossaryHostOf, registerPaperGlossaryHost, type PaperGlossaryHost } from "../glossary/paperGlossaryHost.js";
import { registerGlossaryOffer } from "../glossary/glossaryOffer.js";
import { createProjectGlossaryHost, provideProjectGlossaries } from "../glossary/projectGlossaryHost.js";
import { openEditorSources } from "../writing/citations/backlinks.js";

export async function startExtension(context: vscode.ExtensionContext, platform: ExtensionPlatform): Promise<void> {
  const { adapters } = platform;
  const events = createLibraryEvents();
  context.subscriptions.push(...Object.values(events));

  // Reassigned once the Library sidebar is registered; the lifecycle modules below only ever
  // call it after that point, so the forward reference is safe.
  let refreshLibraryViews: () => void = () => {};

  const controller = createLibraryController(context, events, platform, () => refreshLibraryViews());
  const papersRootUri = papersRootResolver(controller);
  const aiStore = createAiSettingsStoreOnce(context);
  const ai = createAiServiceHolder({
    enabled: () => vscode.workspace.getConfiguration("labshelf.ai").get<boolean>("enabled") !== false,
    services: () => controller.currentServices(),
    settings: () => aiStore.read(),
    credentials: aiStore.credentials,
    fetch: postFetch,
    start: (services, embedder) => startAiService(events, services, adapters, embedder),
  });
  context.subscriptions.push(ai, followAiSettings(ai, aiStore));
  await loadConfiguredLibrary(context, controller, platform, ai);

  const requireServices = (): Promise<ActiveServices | null> => controller.require();

  const folderHost = createFolderHost(requireServices, papersRootUri, () => refreshLibraryViews());

  const writing = registerWritingView(context, controller, adapters, platform.registerWriting);
  const { noteSource, outputSources } = registerWritingLinks(context, controller, platform, writing);
  // One runner and one Python per activation, shared by the list panel, the reader and Spaces; none on the web.
  const cells = platform.createCellHosts?.(context, writing.logger) ?? {};
  const paperObjects = paperObjectsOf(context, controller, platform);
  const { editorPrefs, diskMerge } = registerLibraryEditors(context, controller, adapters, writing, cells, paperObjects);
  registerProjectChat(context, { session: writing.session, projects: writing.projects, logger: writing.logger });
  const spaces = registerSpaces(context, controller, adapters, writing, async id => { await vscode.commands.executeCommand("labshelf.revealPaper", id); }, cells, paperObjects);
  const noteLinks = registerNoteIndex(context, controller, writing, spaces);
  const { librarySidebar, showFolderInSidebar, refreshLibraryViews: refreshViews } = registerLibrarySidebar({
    context, events, controller, papersRootUri, folderHost, adapters, projects: writing.projectsSource, projectTrees: writing.projectTrees, spaces,
    ...(platform.libraryChoices ? { libraryChoices: platform.libraryChoices } : {}),
  });
  refreshLibraryViews = refreshViews;

  const glossaryHost = paperGlossaryHostsOf(context, controller, platform, aiStore, ai);
  context.subscriptions.push(registerGlossaryOffer({ ai: aiStore, globalState: context.globalState }));
  const current = controller.currentServices();
  if (current) { glossaryHost(current); }
  context.subscriptions.push(controller.onDidChangeRoot(({ services }) => { glossaryHost(services); }));
  context.subscriptions.push(provideProjectGlossaries(projectGlossaryHostOf(controller, writing, glossaryHost)));

  registerSettingsTab(context, controller, () => controller.currentServices()?.logger, { store: aiStore, service: ai });

  registerPanelCommands({
    ...cells,
    context, events, requireServices, papersRootUri, folderHost, showFolderInSidebar, adapters,
    getAiService: () => ai.current(), similarCount: () => aiStore.cached().settings.similar.count, projectBacklinks: writing.backlinks, addToSpace: ids => addToSpace(spaces, ids), noteLinks, spaces,
    editorPrefs, diskMerge, currentServices: () => controller.currentServices(), libraryRoot: () => controller.currentRoot(), logger: writing.logger,
    cite: createReaderCite({ projects: writing.projects, activeSource: writing.activeSource }), projects: writing.projects, activeSource: writing.activeSource,
    sourceEditor: { ...libraryEditorDeps(controller, noteSource, platform.createDictionaries?.(context, writing.logger)), ...(outputSources ? { outputSources } : {}) },
    ...(platform.createEquationPort ? { createEquationPort: equationPortOf(context, controller, platform), createSourceFacts: sourceFactsOf(context, controller, platform) } : {}),
    ...(paperObjects ? { paperObjects } : {}), ...(platform.createSources ? { createSources: platform.createSources } : {}),
    createGlossary: (services) => glossaryHost(services).port,
  });

  registerLibraryCommands({ context, controller, folderHost, librarySidebar });

  registerServiceCommands(context, controller, requireServices, ai); logPaperEvents(events, controller.currentServices());
  // Last: the platform runs what a first-run choice deferred (the desktop's library import) once every command exists.
  platform.registerPlatformCommands?.(context, controller, writing.projects, spaces);
}

/** @returns the builder of the reader's equation port over the open library: its disk, its papers and its root for the e-print cache. */
function equationPortOf(context: vscode.ExtensionContext, controller: LibraryRootController, platform: ExtensionPlatform): NonNullable<PanelCommandsDeps["createEquationPort"]> {
  return (services) => {
    const root = controller.currentRoot()?.fsPath;
    if (!root || !platform.createEquationPort) { return undefined; }
    return platform.createEquationPort({
      fs: services.fileSystem, join: platform.adapters.paths.join, root, logger: services.logger,
      recordOf: (paperId) => services.paperService.findPaper(paperId),
      version: String(context.extension.packageJSON.version),
    });
  };
}

/** @returns the builder of the reader's source facts over the open library's e-print cache; offered where the equation port is (arXiv is fetched locally). */
function sourceFactsOf(context: vscode.ExtensionContext, controller: LibraryRootController, platform: ExtensionPlatform): NonNullable<PanelCommandsDeps["createSourceFacts"]> {
  return (services) => {
    const root = controller.currentRoot()?.fsPath;
    if (!root) { return undefined; }
    return createVsCodeSourceFacts({ fs: services.fileSystem, join: platform.adapters.paths.join, root, logger: services.logger, version: String(context.extension.packageJSON.version) });
  };
}

/** @returns the paper glossary host of active services, built and registered on first use so the import finds it too: one per services. */
function paperGlossaryHostsOf(
  context: vscode.ExtensionContext, controller: LibraryRootController, platform: ExtensionPlatform,
  aiStore: ReturnType<typeof createAiSettingsStoreOnce>, ai: AiServiceHolder,
): (services: ActiveServices) => PaperGlossaryHost {
  const facts = platform.createEquationPort ? sourceFactsOf(context, controller, platform) : undefined;
  return (services) => {
    const known = paperGlossaryHostOf(services);
    if (known) { return known; }
    const sourceFacts = facts?.(services);
    const host = createPaperGlossaryHost({
      services, fs: services.fileSystem, join: platform.adapters.paths.join, pdfOpener: platform.adapters.pdfOpener,
      ai: { settings: () => aiStore.read(), credentials: aiStore.credentials, fetch: postFetch },
      ...(sourceFacts ? { sourceFacts } : {}),
      search: () => ai.current(),
    });
    registerPaperGlossaryHost(services, host);
    return host;
  };
}

/** @returns the project glossary host over the projects' disk; its papers are the open library's, their glossaries read through the paper glossary host. */
function projectGlossaryHostOf(
  controller: LibraryRootController, writing: ReturnType<typeof registerWritingView>, paperHost: (services: ActiveServices) => PaperGlossaryHost,
): ReturnType<typeof createProjectGlossaryHost> {
  return createProjectGlossaryHost({
    fs: writing.projects.fs, paths: writing.projects.paths, open: openEditorSources, logger: () => controller.currentServices()?.logger,
    library: () => {
      const services = controller.currentServices();
      if (!services) { return undefined; }
      return {
        listPapers: () => services.paperService.listPapers(),
        paperGlossary: async (paperId) => {
          const read = await paperHost(services).port.read(paperId);
          return read.glossary.terms.length > 0 ? read.glossary : null;
        },
        root: controller.currentRoot()?.fsPath,
      };
    },
  });
}

/** The "From paper…" port over whichever library is open when it is called; undefined where the platform cannot render PDF regions (the web). */
function paperObjectsOf(context: vscode.ExtensionContext, controller: LibraryRootController, platform: ExtensionPlatform): PaperObjectsPort | undefined {
  const equationPort = equationPortOf(context, controller, platform);
  return platform.createPaperObjects?.({
    services: () => controller.currentServices() ?? undefined,
    root: () => controller.currentRoot()?.fsPath,
    equationPort,
    version: String(context.extension.packageJSON.version),
  });
}

/** What the notes editor serves from the host: the files beside a note on the host's disk, From paper… and the paper whose notes.qmd a file is. */
function notesEditorLibrary(controller: LibraryRootController, adapters: HostAdapters, paperObjects: PaperObjectsPort | undefined): Pick<NotesEditorProviderDeps, "files" | "paperObjects" | "paperOf"> {
  const { paths, uriOf } = adapters;
  return {
    // Writes are staged beside their target, so a project's notes outside any library can still write assets/.
    files: {
      io: createVsCodeNoteFileIo(new VscodeFileSystem(undefined, paths, uriOf), paths.join),
      folderOf: (uri) => (uriOf(uri.fsPath).toString() === uri.toString() ? paths.dirname(uri.fsPath) : undefined),
      // A note's images may sit anywhere in its workspace folder (`../figures/x.png` from notes/), as Quarto resolves them.
      rootOf: (uri) => vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath,
    },
    ...(paperObjects ? { paperObjects } : {}),
    paperOf: async (uri) => {
      const services = controller.currentServices();
      if (!services) { return undefined; }
      const papers = await services.paperService.listPapers();
      return papers.find((paper) => uriOf(createPaperFiles(paper.path, paths.join).notes).toString() === uri.toString())?.id;
    },
  };
}

/** The project notes and the links a manuscript makes to notes, code and linked outputs; returns the note source and this machine's output sources. */
function registerWritingLinks(context: vscode.ExtensionContext, controller: LibraryRootController, platform: ExtensionPlatform, writing: ReturnType<typeof registerWritingView>) {
  registerProjectNoteCommands({ context, projects: writing.projects, store: writing.notes, logger: writing.logger, activeSource: writing.activeSource, session: writing.session });
  registerNoteLensOf(context, controller, writing);
  const noteSource = registerLibraryNoteLinks(context, controller, writing);
  registerCodeLinks(context, { projects: writing.projects, logger: writing.logger, activeSource: writing.activeSource });
  // This machine's folders of linked outputs' sources; none on the web.
  const outputSources = platform.createOutputSources?.(context, writing.logger);
  if (outputSources) { registerOutputLinks(context, { projects: writing.projects, logger: writing.logger, activeSource: writing.activeSource, sources: outputSources }); }
  return { noteSource, outputSources };
}

/** The editors' shared hosts (typing helpers and settings, the disk merge) and the custom editors that use them; returns the hosts for the reader and source editor. */
function registerLibraryEditors(
  context: vscode.ExtensionContext, controller: LibraryRootController, adapters: HostAdapters, writing: ReturnType<typeof registerWritingView>,
  cells: NonNullable<Parameters<typeof registerNotesEditor>[1]["cells"]>, paperObjects: PaperObjectsPort | undefined,
): { editorPrefs: EditorPrefsHost; diskMerge: DiskMerge } {
  // The editors' settings live in the open library's editor-prefs.json, which the other app and sync tools may change.
  const editorPrefs = createEditorPrefsHost({
    current: () => {
      const services = controller.currentServices();
      const root = controller.currentRoot()?.fsPath;
      return services && root ? { store: services.editorPrefsStore, root } : undefined;
    },
    onDidChangeRoot: controller.onDidChangeRoot,
  });
  context.subscriptions.push(editorPrefs);
  // One merge of disk changes into dirty documents for every LabShelf editor.
  const diskMerge = createDiskMerge({ textMerge: adapters.textMerge, logger: writing.logger });
  context.subscriptions.push(diskMerge);
  const noteLibrary = notesEditorLibrary(controller, adapters, paperObjects);
  registerNotebookCommands({
    context, host: writing.host, projects: writing.projects, paperOf: async (uri) => await noteLibrary.paperOf?.(uri),
    listPapers: async () => await controller.currentServices()?.paperService.listPapers() ?? [],
  });
  registerCustomEditors(context, writing, cells, adapters.reader.locatePdfjs, diskMerge, {
    ...noteLibrary, editorPrefs,
    openPaperLink: (href) => openPaperLinkText({ session: () => {
      const services = controller.currentServices();
      return services ? { listPapers: () => services.paperService.listPapers(), logger: services.logger } : undefined;
    } }, href),
    // A pasted DOI or arXiv id: no library open lists no papers and refuses the import.
    library: {
      listPapers: async () => await controller.currentServices()?.paperService.listPapers() ?? [],
      importByIdentifier: async (input) => {
        const services = controller.currentServices();
        if (!services) { throw new Error("Open a library to add papers."); }
        return await importPaperByIdentifier(services, input);
      },
    },
  });
  return { editorPrefs, diskMerge };
}

/** The LabShelf note editor and the deck editor, both custom editors hosted on the extension's webviews. */
function registerCustomEditors(
  context: vscode.ExtensionContext, writing: ReturnType<typeof registerWritingView>, cells: NonNullable<Parameters<typeof registerNotesEditor>[1]["cells"]>, locatePdfjs: PdfjsLocator, diskMerge: DiskMerge,
  library: Pick<NotesEditorProviderDeps, "files" | "paperObjects" | "paperOf" | "editorPrefs" | "openPaperLink" | "library">,
): void {
  registerNotesEditor(context, { extensionUri: context.extensionUri, logger: writing.logger, cells, diskMerge, ...library });
  registerDeckEditor(context, { extensionUri: context.extensionUri, logger: writing.logger, diskMerge, projects: writing.projects, session: writing.session, locatePdfjs, recompile: writing.recompile });
}

/** The commands that act on the open library's services, the sync guide and the AI commands. */
function registerServiceCommands(
  context: vscode.ExtensionContext, controller: LibraryRootController, requireServices: () => Promise<ActiveServices | null>, ai: AiServiceHolder,
): void {
  registerSyncGuideCommand(context, () => controller.currentServices()?.logger);
  registerAccountCommand(context);
  registerCommands(context, requireServices);
  registerAiCommands(context, ai);
}

/** What the LabShelf editor reads from the open library: a paper's notes, the note links, and where its notes popover opens; and the platform's spelling dictionaries, if it has any. */
function libraryEditorDeps(
  controller: LibraryRootController, noteSource: ReturnType<typeof registerLibraryNoteLinks>, dictionaries: PanelCommandsDeps["sourceEditor"]["dictionaries"],
): PanelCommandsDeps["sourceEditor"] {
  return {
    ...(dictionaries ? { dictionaries } : {}),
    // The open library's notes; with no library open the editor lists no papers, so the read is never asked for.
    paperNotes: {
      read: async (paperId) => {
        const services = controller.currentServices();
        if (!services) { throw new Error("No library is open"); }
        return await services.paperNotesStore.read(paperId);
      },
    },
    noteSource,
    // The library page shows a paper's notes in its detail, so the editor's "N notes" popover reveals the paper there.
    openNotes: (paperId) => { void vscode.commands.executeCommand("labshelf.revealPaper", paperId); },
  };
}

function registerLibraryNoteLinks(context: vscode.ExtensionContext, controller: ReturnType<typeof createLibraryController>, writing: ReturnType<typeof registerWritingView>) {
  return registerNoteLinks(context, {
    projects: writing.projects, notes: writing.notes, logger: writing.logger, activeSource: writing.activeSource,
    library: () => {
      const services = controller.currentServices();
      return services ? {
        listPapers: () => services.paperService.listPapers(),
        readNotesText: async (paperId) => notesText(await services.paperNotesStore.read(paperId)),
      } : undefined;
    },
  });
}

/** The notes that link to papers, which the list panel's Used in section reads; built when it is first asked for. */
function registerNoteIndex(
  context: vscode.ExtensionContext, controller: LibraryRootController, writing: ReturnType<typeof registerWritingView>, spaces: SpacesService,
): NoteLinkIndexer {
  const indexer = new NoteLinkIndexer({
    source: () => createNoteSource({ services: () => controller.currentServices() ?? undefined, projects: writing.projects, spaces, logger: writing.logger }),
    folders: () => [
      ...(controller.currentRoot() ? [controller.currentRoot()!.fsPath] : []),
      ...writing.projects.list().flatMap((entry) => entry.kind === "ready" ? [entry.folder] : []),
    ],
    changes: [(listener) => controller.onDidChangeRoot(() => listener()), writing.projects.onDidChange, spaces.onDidChangeSpaces],
    logger: writing.logger,
  });
  context.subscriptions.push(indexer);
  return indexer;
}

/** Registers the note lens over the open project, reading the paper library through the active services. */
function registerNoteLensOf(context: vscode.ExtensionContext, controller: LibraryRootController, writing: ReturnType<typeof registerWritingView>): void {
  registerNoteLens({
    context, projects: writing.projects, backlinks: writing.backlinks,
    library: () => {
      const root = controller.currentRoot();
      const services = controller.currentServices();
      return root && services ? {
        root: root.fsPath, logger: services.logger,
        listPapers: () => services.paperService.listPapers(), paperFolder: (paperId) => services.library.paper(paperId)?.record.path, readNotes: (paperId) => services.paperNotesStore.read(paperId),
      } : undefined;
    },
  });
}

function createFolderHost(
  requireServices: () => Promise<ActiveServices | null>, papersRoot: () => vscode.Uri | null, refreshViews: () => void,
): FolderCommandHost {
  return {
    requireServices, papersRoot: () => papersRoot()?.fsPath ?? null, refreshViews,
    followFolderMove: async (from, to) => { await ListWebviewPanel.currentPanel?.followFolderMove(from, to); },
  };
}

function papersRootResolver(controller: LibraryRootController): () => vscode.Uri | null {
  return () => {
    const root = controller.currentRoot();
    return root ? createLibraryLayout(root, vscode.Uri.joinPath).papersRoot() : null;
  };
}

function createLibraryController(
  context: vscode.ExtensionContext, events: LibraryEvents, platform: ExtensionPlatform, refreshViews: () => void,
): LibraryRootController {
  const { adapters } = platform;
  const conflicts = new ConflictHandling({
    getServices: () => controller.currentServices(),
    getRoot: () => controller.currentRoot()?.fsPath ?? null,
    scanConflicts: adapters.scanLibraryConflicts,
    resolveCopy: (copy, resolution, logger) => {
      const root = controller.currentRoot();
      if (!root) throw new Error("Open a library before resolving a conflict");
      return adapters.resolveConflictCopy(copy, resolution, logger, root.fsPath);
    },
    paths: adapters.paths,
  });
  registerConflictCommand(context, conflicts);
  const externalChangeHandling: ExternalChangeHandling = new ExternalChangeHandling({
    context,
    getActiveServices: () => controller.currentServices(),
    onRefresh: refreshViews,
    onConflicts: (copies) => conflicts.onConflicts(copies),
    scanConflicts: adapters.scanLibraryConflicts,
  });
  const controller: LibraryRootController = new LibraryRootController(context, events, externalChangeHandling, adapters, () => platform.browseLibraryRoot());
  return controller;
}

/** Opens the configured library, or reveals the Library sidebar to choose one; then starts the Similar papers service over it. */
async function loadConfiguredLibrary(
  context: vscode.ExtensionContext,
  controller: LibraryRootController,
  platform: ExtensionPlatform,
  ai: AiServiceHolder,
): Promise<void> {
  const { adapters } = platform;
  const unmigratedRoot = await moveLibraryRootToConfig(context.globalState, adapters.sharedLibraryConfig, (root) =>
    adapters.createLogger(adapters.deviceLayout(root).appLogPath));
  const savedRoot = await resolveLibraryRoot(adapters.sharedLibraryConfig)
    ?? (unmigratedRoot ? vscode.Uri.file(unmigratedRoot) : undefined);
  const initialRoot = savedRoot;
  if (!initialRoot) {
    // No library yet: the Library sidebar's welcome view is where it is chosen.
    Promise.resolve(vscode.commands.executeCommand("labshelf.library.focus")).catch(() => undefined);
    return;
  }

  // The progress bar on the Library view covers the time the index takes to open.
  await vscode.window.withProgress({ location: { viewId: "labshelf.library" } }, async () => {
    const services = await controller.applyRoot(initialRoot);
    await ai.restart();
    return services;
  });
  if (savedRoot &&platform.afterSavedLibraryOpened) {
    platform.afterSavedLibraryOpened(controller).catch((error: unknown) => {
      void controller.currentServices()?.logger.error("libraryMove", error, { action: "offer library move" });
    });
  }
}

function logPaperEvents(events: LibraryEvents, services: ActiveServices | null): void {
  if (!services) { return; }
  events.paperAdded.event(async (payload) => {
    await services.logger.log("INFO", "extension", "Paper added", { payload });
  });
  events.paperUpdated.event(async (payload) => {
    await services.logger.log("INFO", "extension", "Paper updated", { payload });
  });
}
