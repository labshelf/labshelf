// Composes Spaces over the browser's library folder and workspace navigation and reloads them when library files change outside the page.
import {
  HomeStore,
  SpaceStore,
  createListeners,
  type Listeners,
  posixPathOps,
  type ProjectEntry,
  type ILogger,
  type LibraryFileSystem,
  type LibraryPapers,
  type LibraryTransport,
  type ProjectLibraryPort,
  type SelectionHub,
  type SpacesHostPort,
  createSpaceProjectList,
  createPaperFiles,
  createProjectGlossaryStore,
  createPaperGlossaryStore,
  type Glossary,
  projectExcerpt,
  type ProjectRow,
  deriveSpaceChecklistProgress,
  derivePapersByCiteKey,
  readChecklistSignals,
  createLibraryCodeSource,
  type ProjectNotesStore,
  type Progress,
  deriveSourceMarkup,
} from '@labshelf/core';
import { downloadTextFile, watchVisibility } from '../platform';
import { onPaperRecordsRebuilt } from '../storage';
import { createPaperPdfReader, DEFAULT_DISPLAY_NAME, followMemberName, onLocalFileChanges, onMirrorWrites, type PageShares, type PageShareSpaces } from '../collab';
import type { SpaceSharingPort } from './spaceSharing';
import { createBrowserProjectContent } from '../writing';
import type { Workspace } from './editorArea';

async function projectChecklist(fs: LibraryFileSystem, logger: ILogger, entry: Extract<ProjectEntry, { kind: 'ready' }>, library: LibraryPapers, notes: ProjectNotesStore | undefined): Promise<Progress | undefined> {
  const context = { fs, logger, paths: posixPathOps };
  const signals = await readChecklistSignals(context, entry, notes && { store: notes, projectId: entry.settings.id }, undefined, createLibraryCodeSource(context, entry.folder));
  const papers = derivePapersByCiteKey([...library.values()].map(value => value.record));
  const reading = (entry.settings.papers ?? []).flatMap(({ key }) => {
    const paper = papers.get(key);
    return paper ? [{ key, title: paper.title, status: paper.status }] : [];
  });
  return deriveSpaceChecklistProgress(signals, reading);
}

type ReadyProject = Extract<ProjectEntry, { kind: 'ready' }>;
interface SpaceProjectsOptions {
  fs: LibraryFileSystem;
  logger: ILogger;
  projects(): ProjectLibraryPort | null;
  openProject(entry: ReadyProject): Promise<void>;
  library(): LibraryPapers;
  notes(): ProjectNotesStore | undefined;
}

function rowOf(entry: ReadyProject): ProjectRow {
  return {
    id: entry.folder, title: entry.settings.title ?? entry.settings.id, format: deriveSourceMarkup(entry.settings),
    place: entry.settings.trashed ? 'trash' : entry.settings.archived ? 'archived' : 'projects',
    ...(entry.main === undefined ? {} : { main: entry.main }),
    ...(entry.settings.target === undefined ? {} : { target: entry.settings.target }),
    ...(entry.settings.shared === undefined ? {} : { shared: true }),
  };
}

function glossaryFileDeps(fs: LibraryFileSystem) {
  return {
    readText: async (path: string) => ((await fs.exists(path)) ? fs.readText(path) : undefined),
    writeText: (path: string, text: string) => fs.writeText(path, text),
  };
}

/** The glossary read through `read`; null when the file at `path` does not exist. */
async function readGlossaryIfPresent(fs: LibraryFileSystem, path: string, read: () => Promise<{ glossary: Glossary }>): Promise<Glossary | null> {
  return (await fs.exists(path)) ? (await read()).glossary : null;
}

function createSpaceProjects(options: SpaceProjectsOptions) {
  const { fs, logger } = options;
  const data = createBrowserProjectContent({ fs, logger });
  const entries = async (): Promise<ReadyProject[]> => (await data.listProjects('')).filter((entry): entry is ReadyProject => entry.kind === 'ready');
  return {
    async projects() {
      if (!options.projects()) return [];
      const ready = await entries();
      const byFolder = new Map(ready.map(entry => [entry.folder, entry]));
      const infos = await createSpaceProjectList(ready.map(rowOf), row => projectChecklist(fs, logger, byFolder.get(row.id)!, options.library(), options.notes()), logger);
      return infos.map(info => ({ ...info, projectId: byFolder.get(info.projectId)!.settings.id }));
    },
    async readExcerpt(id: string): Promise<string[] | undefined> {
      const entry = (await entries()).find(project => project.settings.id === id && !project.settings.trashed);
      return entry?.main ? projectExcerpt(await fs.readText(`${entry.folder}/${entry.main}`)) : undefined;
    },
    async readGlossary(id: string): Promise<Glossary | null> {
      const entry = (await entries()).find(project => project.settings.id === id && !project.settings.trashed);
      return entry ? readGlossaryIfPresent(fs, `${entry.folder}/.labshelf/glossary.json`, () => createProjectGlossaryStore(glossaryFileDeps(fs)).read(entry.folder)) : null;
    },
    async openProject(id: string): Promise<void> {
      const host = options.projects();
      const entry = host ? (await entries()).find(project => project.settings.id === id && !project.settings.trashed) : undefined;
      if (!entry || !host) throw new Error(`Project ${id} is not on this device`);
      await options.openProject(entry);
    },
    onChange(listener: () => void): () => void {
      const stopLocal = onLocalFileChanges(paths => {
        if (paths.some(path => path === '' || path === 'projects' || path.startsWith('projects/'))) listener();
      });
      const stopHost = options.projects()?.onDidChange(listener);
      return () => { stopLocal(); stopHost?.(); };
    },
  };
}

export interface PageSpaces {
  store: SpaceStore;
  /** The personal Home desk, home.json at the library root. */
  home: HomeStore;
  port: SpacesHostPort;
  reload(): Promise<void>;
  /** The Spaces and library the page's sharing reads. */
  shareSpaces(): PageShareSpaces;
  /** Adds the share actions to `port`, once the page's sharing exists; serveSpaces reads them at each call. `shares` names the author from then on. */
  bindSharing(sharing: SpaceSharingPort, shares: Pick<PageShares, 'name'>): void;
  /** The member's display name: the page's shares' once sharing is bound, else the stored one, else DEFAULT_DISPLAY_NAME. */
  author(): string;
  dispose(): void;
}

export interface PageSpacesOptions {
  fs: LibraryFileSystem;
  logger: ILogger;
  transport: LibraryTransport;
  workspace(): Workspace;
  selection: SelectionHub;
  projects(): ProjectLibraryPort | null;
  openProject(entry: Extract<ProjectEntry, { kind: 'ready' }>): Promise<void>;
  /** The page's project notes store; undefined on a page without project wiring, where note tasks do not count. */
  notes?(): ProjectNotesStore | undefined;
}

export function createPageSpaces(options: PageSpacesOptions): PageSpaces {
  const { fs, logger, transport } = options;
  const store = new SpaceStore({ root: '', fs, paths: posixPathOps, logger });
  const home = new HomeStore({ root: '', fs, paths: posixPathOps, logger });
  let library: LibraryPapers = new Map();
  const listeners = createListeners();
  const stopSnapshots = transport.subscribe(message => {
    if (message.type !== 'snapshot') return;
    library = new Map(message.snapshot.papers.map(record => [record.id, { record }]));
    listeners.emit();
  });
  const port = createPort(options, () => library, listeners);
  const reload = async (): Promise<void> => { await store.reload(); };
  const run = (): void => { home.changed(); void reload().catch((error: unknown) => logger.error('spaces', error, { action: 'reloadSpaces' })); };
  // The background's broadcast does not reach the context that ran the rebuild, so this page listens to its own.
  const stopVisibility = watchVisibility({
    onVisible: run,
    onMessage: raw => { if ((raw as { type?: unknown } | null)?.type === 'library.changed') run(); },
  });
  const stopRebuilt = onPaperRecordsRebuilt(run);
  const stopMirror = reloadOnMirrorWrites(reload, logger);
  let storedName: string | undefined;
  const stopName = followMemberName(name => { storedName = name; }, logger);
  let shares: Pick<PageShares, 'name'> | undefined;
  const author = (): string => shares?.name() ?? (storedName === undefined || storedName === '' ? DEFAULT_DISPLAY_NAME : storedName);
  const shareSpaces = (): PageShareSpaces => ({
    store, papers: () => library, onPapersChange: listener => listeners.add(listener), readPdf: createPaperPdfReader(fs, () => library),
  });
  return {
    store, home, port, reload, shareSpaces, author,
    bindSharing: (sharing, names) => { Object.assign(port, sharing); shares = names; },
    dispose: () => { stopMirror(); stopName(); stopRebuilt(); stopVisibility(); stopSnapshots(); listeners.clear(); },
  };
}

/** How long a burst of mirror writes is gathered into one reload. */
const MIRROR_RELOAD_MS = 150;

// TRAP: mirror writes never reach onLocalFileChanges, so a peer's thread or note under spaces/ shows only through this reload.
function reloadOnMirrorWrites(reload: () => Promise<void>, logger: ILogger): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = onMirrorWrites(paths => {
    if (timer !== undefined || !paths.some(path => path.startsWith('spaces/'))) return;
    timer = setTimeout(() => {
      timer = undefined;
      void reload().catch((error: unknown) => logger.error('spaces', error, { action: 'reloadSpacesAfterMirrorWrites' }));
    }, MIRROR_RELOAD_MS);
  });
  return () => { stop(); if (timer !== undefined) clearTimeout(timer); };
}

function createPort(options: PageSpacesOptions, library: () => LibraryPapers, listeners: Listeners): SpacesHostPort {
  const { transport, selection } = options;
  const projects = createSpaceProjects({ ...options, library, notes: () => options.notes?.() });
  const paperGlossaryPath = (paperId: string): string | undefined => {
    const record = library().get(paperId)?.record;
    return record === undefined ? undefined : createPaperFiles(record.path, posixPathOps.join).glossary;
  };
  const paperGlossaries = createPaperGlossaryStore({ ...glossaryFileDeps(options.fs), pathOf: async paperId => paperGlossaryPath(paperId) });
  return {
    library,
    onLibraryChange: listener => listeners.add(listener),
    projects: projects.projects,
    onProjectsChange: projects.onChange,
    openPaper: async paperId => { transport.post({ type: 'paper.open', id: paperId }); },
    selectPaper: async paperId => { selection.publish('spaces', { kind: 'paper', ids: [paperId] }); selection.activate('spaces'); },
    openProject: projects.openProject,
    readProjectExcerpt: projects.readExcerpt,
    openSpace: async (id, tab = 'overview') => { options.workspace().openTab('space', { id, tab }); },
    openCatalog: async () => { options.workspace().openTab('spaces'); },
    saveFile: (name, text) => downloadTextFile(name, text, 'text/calendar;charset=utf-8'),
    paperGlossary: async paperId => {
      const path = paperGlossaryPath(paperId);
      return path === undefined ? null : readGlossaryIfPresent(options.fs, path, () => paperGlossaries.read(paperId));
    },
    projectGlossary: projects.readGlossary,
  };
}
