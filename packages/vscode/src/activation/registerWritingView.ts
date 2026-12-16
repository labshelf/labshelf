// Registers the Writing sidebar view with its commands, builds, previews, citations and editing support.
import * as vscode from "vscode";

import {
  buildRootOf, CheckCounts, deriveRootFormat, formatError, createProjectNotesStore, createPublishedVersionFinder, type ILogger, type ProjectNotesStore, type PaperRecord, type ReadingStatus, type PathOps, type ProjectLibraryPort, type ProjectDeviceDirs, type PublishedVersionFinder,
} from "@labshelf/core";
import {
  WritingProjects, registerBuildRootCommands, registerBuildRootStatusBar, registerProjectCommands,
  registerProjectItemCommands, registerReadingListCommands, ProjectBacklinks, ProjectReadingLists, type WritingHost,
} from "../writing/index.js";
import {
  BuildProblems, BuildOutcomes, countSuccessfulBuild, IncludeOnlyState, createAutoCompileGate, registerBuildCommand, registerCompilerStatusBar, registerLatexWorkshopNotice, registerPickCompiler,
  setEngine, type FindIncludeOnly, type ProjectBuilders,
} from "../writing/build/index.js";
import { registerInstallCommand } from "../writing/index.js";
import { registerExportCommands } from "../writing/index.js";
import { registerEditorActions, registerInsertActions } from "../writing/index.js";
import {
  ProjectFigures, createProjectNoteFiles, createSignalsReader, registerAllProjects, registerProjectSession, registerProjectValues, registerProjectViews, registerProjectWriteEvents,
  watchFigureFiles, type ProjectSession, type ProjectTreeMirror, type SidebarProjectsSource,
} from "../writing/projects/index.js";
import { registerProjectSearch } from "../writing/search/index.js";
import { registerMarkVersionCommand } from "../writing/history/index.js";
import { BuildPreviews, FocusFollower, provideInlinePreviews, registerShowInPreview, registerShowPreview, type CitationFixDeps } from "../writing/preview/index.js";
import { readActiveProjectSource } from "../writing/preview/index.js";
import { createActiveSource, type ActiveSource } from "../writing/index.js";
import { createKitsHandler, deckWorkspaceBuilds, provideDeckWorkspace } from "../writing/sourceEditor/index.js";
import { CitationSectionsCache, registerCitationProviders, registerImportBibliographyCommand, registerLibraryFolderCommands, type CitationWorkspace } from "../writing/citations/index.js";
import { registerPaperLinks } from "../writing/index.js";
import { createProjectSourceReader, registerLatexCommandCompletion, registerLatexEditing } from "../latex/index.js";
import type { BuildRootOf, PlatformWriting, RegisterPlatformWriting } from "../writing/index.js";
import { registerBibliographyCheck } from "../writing/index.js";
import { createArcIcons } from "../ui/index.js";
import type { LibraryRootController } from "./libraryRootController.js";
import type { HostAdapters } from "./hostAdapters.js";
import { openLibraryLogger } from "./openLibraryLogger.js";

/** What other views read from the Writing view: its project list and the backlink index. */
export interface WritingViewResult {
  /** The open library, or the setup offer when there is none. */
  host: WritingHost;
  projects: WritingProjects;
  readingLists: ProjectReadingLists;
  /** The list panel reads it to show where papers are cited. */
  backlinks: ProjectBacklinks;
  /** The library sidebar renders it as the Projects section. */
  projectsSource: SidebarProjectsSource;
  /** The library sidebar renders the open project's Files, Outline and Checklist from it. */
  projectTrees: ProjectTreeMirror;
  /** The Spaces view reads the same All projects port. */
  projectLibrary: () => ProjectLibraryPort;
  /** The window's one notes store, so Send to and Checklist ticks queue on the same note file. */
  notes: ProjectNotesStore;
  logger: ILogger;
  /** The project open in the sidebar; New Talk and New Poster write into it. */
  session: ProjectSession;
  /** Builds one root of a project; Present and Poster Preview build a LaTeX or Typst talk or poster that has no PDF yet. */
  recompile: (folder: string, root: string) => Promise<unknown>;
  /** The focused source editor, native or LabShelf; the LabShelf editor registers its panels with it. */
  activeSource: ActiveSource;
}

type Controller = LibraryRootController;

function createWritingHost(controller: Controller): WritingHost {
  const current = (): ReturnType<WritingHost["current"]> => {
    const root = controller.currentRoot();
    const services = controller.currentServices();
    return root && services ? { root: root.fsPath, logger: services.logger } : undefined;
  };
  return {
    current,
    // Offers the library setup when none is configured.
    require: async () => { await controller.require(); return current(); },
  };
}

/** Names the open library's device folders at every read, since the library root can change. */
function openLibraryDeviceDirs(controller: Controller, deviceLayout: HostAdapters["deviceLayout"]): ProjectDeviceDirs {
  const current = (): ProjectDeviceDirs => {
    const root = controller.currentRoot();
    if (!root) { throw new Error("No library is open, so the project folders have no device-local place"); }
    return deviceLayout(root.fsPath);
  };
  return {
    get projectRegistryPath() { return current().projectRegistryPath; },
    get buildCacheDir() { return current().buildCacheDir; },
    get mergeBasesDir() { return current().mergeBasesDir; },
  };
}

function createReadingLists(controller: Controller, backlinks: ProjectBacklinks): ProjectReadingLists {
  return new ProjectReadingLists({
    backlinks,
    session: () => {
      const services = controller.currentServices();
      return services ? {
        listPapers: () => services.paperService.listPapers(),
        isOpened: async (paperId) => (await services.paperDataStore.getReadingState(paperId)) !== null,
        logger: services.logger,
      } : undefined;
    },
  });
}

interface WritingParts {
  context: vscode.ExtensionContext;
  controller: Controller;
  host: WritingHost;
  projects: WritingProjects;
  figures: ProjectFigures;
  readingLists: ProjectReadingLists;
  listPapers: () => Promise<PaperRecord[]>;
  citeSections: CitationSectionsCache;
  includeOnly: IncludeOnlyState;
  includeOnlyTarget: FindIncludeOnly;
  publishedLookup: PublishedVersionFinder;
  adapters: WritingAdapters;
  activeSource: ActiveSource;
}

/** The host values the Writing view reads; `convertDocument` is absent where documents cannot be converted. */
type WritingAdapters = Pick<HostAdapters, "paths" | "uriOf" | "fs" | "createProjectWriteTracking" | "createProjectData" | "deviceLayout" | "reader" | "pdfjs" | "convertDocument" | "pandoc">;

function registerProjectAndFigureCommands(parts: WritingParts): void {
  const { context, controller, host, projects, readingLists, listPapers, activeSource, adapters: { convertDocument, pandoc } } = parts;
  registerProjectCommands({ context, host, projects });
  registerProjectItemCommands({ context, host, projects });
  registerExportCommands({ context, host, projects, ...(convertDocument && { convertDocument }), ...(pandoc && { pandoc }) });
  registerBuildRootCommands({ context, host, projects, activeSource });
  registerBuildRootStatusBar(context, projects, activeSource);
  registerReadingListCommands({ context, host, projects, readingLists, listPapers });
  registerInstallCommand({ context, host, projects, services: () => controller.currentServices() });
}

/** Saves the editors and builds a root of the project with the builder of its format, as Build Project does. */
async function recompileRoot(
  projects: WritingProjects, builders: () => ProjectBuilders | undefined, includeOnlyTarget: FindIncludeOnly, folder: string, root: string, trigger: "command" | "focus" = "command",
): Promise<unknown> {
  const entry = projects.list().find((project) => project.kind === "ready" && project.folder === folder);
  if (entry?.kind !== "ready") { return undefined; }
  const format = deriveRootFormat(entry.settings.format, root);
  await vscode.workspace.saveAll(false);
  return await builders()?.[format].request(folder, root, trigger, await includeOnlyTarget(entry, root));
}

/** What the preview's citation cards need to fix a citation, while a library is open. */
function citationFixDeps(
  controller: Controller, listPapers: () => Promise<PaperRecord[]>, publishedLookup: PublishedVersionFinder, projectFolder: string, paths: PathOps,
): CitationFixDeps | undefined {
  const services = controller.currentServices();
  if (!services) { return undefined; }
  return {
    projectFolder, paths, logger: services.logger, publishedLookup, importer: services.importer, ctx: services.mutations,
    reindex: services.reindexLibrary, takenIds: () => [...services.library.snapshot.papers.keys()],
    shelfKeys: async () => (await listPapers()).map((paper) => ({
      key: paper.citeKey, authors: paper.authors ?? [], ...(paper.year !== undefined ? { year: String(paper.year) } : {}),
    })),
  };
}

function registerBuildAndPreviewCommands(
  parts: WritingParts, registerPlatformWriting: RegisterPlatformWriting, outcomes: BuildOutcomes,
): { session: ProjectSession; previews: BuildPreviews; recompile: (folder: string, root: string) => Promise<unknown> } {
  const { context, controller, host, projects, figures, listPapers, includeOnly, includeOnlyTarget, publishedLookup, activeSource, adapters: { reader, uriOf } } = parts;
  // The platform registrations need `previews`, and `previews` needs their builders, so it reaches them through this variable once assigned.
  let platform: PlatformWriting | undefined;
  const counts = new CheckCounts();
  const autoCompile = createAutoCompileGate(() => host.current()?.logger);
  context.subscriptions.push(autoCompile);
  const recompile = (folder: string, root: string): Promise<unknown> => recompileRoot(projects, () => platform?.builders, includeOnlyTarget, folder, root);
  const rootOf: BuildRootOf = (folder, main, file) => buildRootOf(projects, folder, main, file);
  const previews = new BuildPreviews({
    host, listPapers, paths: projects.paths, uriOf,
    highlightsOf: async (paperId) => await controller.currentServices()?.paperDataStore.getAnnotations(paperId) ?? [], notesOf: async (paperId) => (await controller.currentServices()?.paperNotesStore.read(paperId)) ?? { segments: [] },
    data: projects.data, extensionUri: context.extensionUri, ...reader,
    buildRootOf: rootOf,
    recompile,
    // A preview attached to a never-built root starts its first build, as an open or a save would, so the auto compile setting gates it.
    requestBuild: (folder, root, trigger) => {
      if (!autoCompile.allows("save")) { return; }
      const entry = projects.list().find((candidate) => candidate.folder === folder);
      if (entry?.kind !== "ready") { return; }
      void platform?.builders[deriveRootFormat(entry.settings.format, root)].request(folder, root, trigger).catch((error: unknown) => host.current()?.logger.error("writing/preview", error, { folder, root, action: "first build" }));
    },
    projects, checkCounts: counts, includeOnly, activeSource, state: context.globalState,
    setEngine: async (project, engine) => { await setEngine({ host, projects }, project, engine); },
    fixes: (projectFolder) => citationFixDeps(controller, listPapers, publishedLookup, projectFolder, projects.paths),
  });
  // The LabShelf editor's article tabs show this preview inside their own page.
  context.subscriptions.push(provideInlinePreviews(previews));
  const session = registerProjectSession({ context, host, projects, previews, activeSource });
  const diagnostics = new BuildProblems();
  context.subscriptions.push(diagnostics);
  const builds = {
    building: (...args: Parameters<BuildPreviews["building"]>) => { previews.building(...args); outcomes.building(...args); deckWorkspaceBuilds.building(...args); },
    // Every build of either format, from any trigger, ends here, so this is the one place that counts the successes.
    finished: (...args: Parameters<BuildPreviews["finished"]>) => {
      previews.finished(...args); outcomes.finished(...args); deckWorkspaceBuilds.finished(args[0], args[1], args[2]);
      if (args[2].status === "succeeded") { void countSuccessfulBuild(context.globalState); }
    },
    hasPreview: (folder: string) => previews.hasPreview(folder),
    couldNotBuild: (folder: string, detail: string) => previews.couldNotBuild(folder, detail),
  };
  platform = registerPlatformWriting({ context, host, projects, activeSource, figures, previews: builds, diagnostics, reader, onFindings: (folder, count) => counts.record(folder, count), includeOnlyTarget });
  const { builders, history, stylePreview, readPageMap } = platform;
  registerBuildCommand({ context, projects, builders, buildRootOf: rootOf, activeSource });
  // A talk's or poster's workspace builds its own root without opening the build preview.
  const logger: ILogger = { log: async (...args) => await host.current()?.logger.log(...args), error: async (...args) => await host.current()?.logger.error(...args) };
  context.subscriptions.push(provideDeckWorkspace({
    projects, locatePdfjs: reader.locatePdfjs, logger,
    recompile: (folder, root) => recompileRoot(projects, () => platform?.builders, includeOnlyTarget, folder, root, "focus"),
    kits: createKitsHandler({ libraryRoot: () => host.current()?.root, fs: projects.fs, paths: projects.paths }),
    ...(stylePreview && { stylePreview: stylePreview({ logger, buildDir: (id: string) => projects.data.projectBuildDir(id) }) }),
    ...(readPageMap && { readPageMap: (project, root) => readPageMap(project, root, logger) }),
  }));
  context.subscriptions.push(new FocusFollower({ session, projects, buildRootOf: rootOf, builders, previews, host, activeSource }));
  registerMarkVersionCommand({ context, host, projects, builders, onMarked: (project, name) => history?.recordVersion(project, name) });
  registerPreviewAndEditorCommands(parts, previews);
  return { session, previews, recompile };
}

function registerPreviewAndEditorCommands(parts: WritingParts, previews: BuildPreviews): void {
  const { context, host, projects, activeSource } = parts;
  registerShowPreview({ context, projects, previews, activeSource });
  registerShowInPreview({ context, projects, previews, activeSource });
  registerEditorActions({ context, host, activeSource });
  registerInsertActions({ context, host, projects, activeSource });
  registerProjectSearch({ context, projects, host, activeSource });
  registerPickCompiler({ context, host, projects, activeSource });
  registerCompilerStatusBar(context, projects, activeSource);
  registerLatexWorkshopNotice({ context, host, projects });
}

function registerEditingSupport(parts: WritingParts): void {
  const { context, controller, host, projects, citeSections, activeSource, listPapers } = parts;
  const session = (): ReturnType<CitationWorkspace["session"]> => {
    const services = controller.currentServices();
    return services ? {
      listPapers: () => services.paperService.listPapers(),
      highlightsOf: (paperId) => services.paperDataStore.getAnnotations(paperId),
      notesOf: async (paperId) => {
        try {
          return await services.paperNotesStore.read(paperId);
        } catch (error) {
          void services.logger.log("WARN", "citations", "Notes of a paper could not be read", { paperId, error: formatError(error) });
          return undefined;
        }
      },
      citeSections: (project) => citeSections.get(project, services.logger),
      logger: services.logger,
    } : undefined;
  };
  const logger = (): ILogger | undefined => controller.currentServices()?.logger;
  const sync = registerCitationProviders(context, { projects, session }, activeSource);
  const folderDeps = { context, host, projects, activeSource, listPapers, sync };
  registerLibraryFolderCommands(folderDeps, controller.events);
  registerImportBibliographyCommand({
    ...folderDeps,
    library: () => {
      const services = controller.currentServices();
      return services ? { ctx: services.mutations, reindex: services.reindexLibrary, takenIds: () => [...services.library.snapshot.papers.keys()] } : undefined;
    },
  });
  registerPaperLinks(context, { session });
  registerLatexCommandCompletion(context);
  registerLatexEditing(context, { projects, logger });
  registerProjectValues(context, { projects, logger });
  registerBibliographyCheck(context, { logger });
}

function createIncludeOnly(
  controller: LibraryRootController, projects: WritingProjects, activeSource: ActiveSource,
): { includeOnly: IncludeOnlyState; includeOnlyTarget: FindIncludeOnly } {
  const includeOnly = new IncludeOnlyState({
    readerFor: (folder) => createProjectSourceReader(vscode.Uri.file(folder), () => controller.currentServices()?.logger),
  });
  const includeOnlyTarget: FindIncludeOnly = async (project, root) => {
    const source = readActiveProjectSource(projects.paths, project.folder, activeSource);
    if (!source) { return undefined; }
    const focused = projects.paths.relative(project.folder, source.uri.fsPath).split(projects.paths.sep).join("/");
    return includeOnly.target(project, root, focused);
  };
  return { includeOnly, includeOnlyTarget };
}

function createTrackedProjects(
  context: vscode.ExtensionContext, controller: LibraryRootController, adapters: WritingAdapters,
  host: WritingHost, logger: ILogger,
) {
  const saves = adapters.createProjectWriteTracking(() => host.current()?.root, logger);
  const data = adapters.createProjectData(logger, openLibraryDeviceDirs(controller, adapters.deviceLayout), saves.fs);
  const projects = new WritingProjects(host, adapters.paths, saves.fs, data);
  registerProjectWriteEvents(context, saves, logger);
  return { projects, data };
}

function createCitationSections(context: vscode.ExtensionContext, projects: WritingProjects, notes: ProjectNotesStore): CitationSectionsCache {
  const readSignals = createSignalsReader(projects, notes);
  const citeSections = new CitationSectionsCache({
    readSources: async (project, siteLogger) => (await readSignals(project, siteLogger)).sources,
    onDidSaveTextDocument: vscode.workspace.onDidSaveTextDocument, paths: projects.paths,
  });
  context.subscriptions.push(citeSections);
  return citeSections;
}

export function registerWritingView(
  context: vscode.ExtensionContext, controller: LibraryRootController, adapters: WritingAdapters,
  registerPlatformWriting: RegisterPlatformWriting,
): WritingViewResult {
  const host = createWritingHost(controller);
  const logger = openLibraryLogger(controller);
  const { projects, data } = createTrackedProjects(context, controller, adapters, host, logger);
  const figures = new ProjectFigures(host, data);
  const backlinks = new ProjectBacklinks(projects, host);
  const readingLists = createReadingLists(controller, backlinks);
  context.subscriptions.push(
    projects,
    figures,
    backlinks,
    watchFigureFiles(projects, () => figures.refresh()),
    controller.onDidChangeRoot(() => void projects.reload()),
  );
  const listPapers = async (): Promise<PaperRecord[]> => await controller.currentServices()?.paperService.listPapers() ?? [];
  const notes = createProjectNotesStore(createProjectNoteFiles(projects), logger);
  const citeSections = createCitationSections(context, projects, notes);
  // One for the extension, next to the focus follower that reads it; the LabShelf editor registers its panels with it.
  const activeSource = createActiveSource(vscode.window);
  const { includeOnly, includeOnlyTarget } = createIncludeOnly(controller, projects, activeSource);
  const publishedLookup = createPublishedVersionFinder({ fetch: globalThis.fetch, get logger() { return logger; } });
  const parts: WritingParts = {
    context, controller, host, projects, figures, readingLists, listPapers, citeSections, includeOnly, includeOnlyTarget, publishedLookup, adapters, activeSource,
  };
  registerProjectAndFigureCommands(parts);
  const outcomes = new BuildOutcomes();
  context.subscriptions.push(outcomes);
  const { session, previews, recompile } = registerBuildAndPreviewCommands(parts, registerPlatformWriting, outcomes);
  const arcIcon = createArcIcons(context.extensionUri);
  // With no library open every id failed, so the Checklist reports the write as failed.
  const setStatus = async (ids: string[], status: ReadingStatus): Promise<string[]> =>
    await controller.currentServices()?.paperService.updatePapersStatus(ids, status) ?? ids;
  const { projectsSource, projectTrees } = registerProjectViews({
    context, projects, figures, session, logger, arcIcon, readingLists, outcomes, previews, onDidChangeBacklinks: backlinks.onDidChange, setStatus, notes, activeSource: parts.activeSource, listPapers,
  });
  const projectLibrary = registerAllProjects({
    context, host, projects, session, source: projectsSource, logger, outcomes, builds: previews.builds,
    onDidChangeRootBuild: previews.onDidChangeRootBuild, listPapers, pdfjs: adapters.pdfjs, recompile,
  });
  registerEditingSupport(parts);
  void projects.reload();
  return { host, projects, readingLists, backlinks, projectsSource, projectTrees, projectLibrary, notes, logger, activeSource, session, recompile };
}
