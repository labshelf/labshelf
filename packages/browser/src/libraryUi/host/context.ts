// Wires the library page host: what its handlers share (the channel to the UI, snapshots, mutations, logger, current folder), the dispatch of UI messages to them and adding papers to a Space.
import {
  PAPERS_DIR, PaperNotesStore, formatPaperTabTitle, addPaperNote, cancelPaperCell, evalPaperMath, installPaperPython, restartPaperCell, runPaperCell, editPaperNote, formatError, movePaperFolders, placeOfSpace, listFolderPaths, removePaperNote, removePapers, sendCiteKeyUses, sendPaperDetails, setPapersInTrash, setPaperFields, setPaperTags, answerNoteFileRequest, answerPaperNoteFile,
  type HostEndpoint, type LibraryUiHost, type ILogger, type PaperRecord, type ProjectShareDeps, type ShareHost, type SpaceStore, type SpacesHostPort, type UiToHost,
} from "@labshelf/core";
import { askInputBox, pickQuickEntry } from "@labshelf/core/dom";
import { bx, type LibraryChangedEvent } from "../../platform";
import { runsOnSite } from "../../platform/extensionPort";
import { createBrowserNoteFileIo, createLibraryFileSystem, createLibraryMutations, createPaperNotesPort, type LibraryMutations } from "../../storage";
import {
  addTabPaper, connectExtensionCaptures, importByIdentifier, createFolder, createLibraryUiHost, createMigrationDeps, createPaperFileHandlers, createPdfHandlers, exportAnnotations, offerOpenTabs, removeFolder,
  renameFolder, setReadingStatus, writeClipboard, type ExtensionCaptures, type PaperFileHandlers, type PdfHandlers,
} from "./handlers";
import { createBrowserMigration, type BrowserMigration } from "./migration";
import { createBrowserShareHost, type ShareLinkRelay } from "./browserShareHost";
import { createUsedIn, openNote, type UsedIn, type UsedInSource } from "./usedIn";
import { createLibrarySnapshots, createSidecarReads, watchLibraryChanges, type LibrarySnapshots, type SidecarReads } from "./snapshots";


export interface HostContext {
  endpoint: HostEndpoint;
  snapshots: LibrarySnapshots;
  sidecars: SidecarReads;
  mutations: LibraryMutations;
  /** The paper notes (notes.qmd) in the library files. */
  notes: PaperNotesStore;
  log: ILogger;
  /** The folder the UI shows, kept from its navigate messages. */
  folder: string;
  notice(kind: "info" | "ok" | "error", text: string): void;
  /** The detail pane's Used in lists; absent where the page cannot open projects, notes and Spaces. */
  usedIn?: UsedIn;
  /** What renaming a cite key rewrites besides the paper notes; absent where only the key changes. */
  citeKeyRename?: UsedInSource["citeKeyRename"];
  /** The records of `ids` that exist, in the order given. */
  papers(ids: readonly string[]): PaperRecord[];
}

function createHostCompositionRoot(endpoint: HostEndpoint, log: ILogger): HostContext {
  const sidecars = createSidecarReads(log);
  const snapshots = createLibrarySnapshots(endpoint, sidecars);
  return {
    endpoint, snapshots, sidecars, log,
    mutations: createLibraryMutations(log),
    notes: new PaperNotesStore(createPaperNotesPort(createLibraryFileSystem()), { logger: log }),
    folder: PAPERS_DIR,
    notice: (kind, text) => endpoint.post({ type: "notice", kind, text }),
    papers: (ids) => {
      const byId = new Map(snapshots.current().papers.map((p) => [p.id, p]));
      return ids.map((id) => byId.get(id)).filter((p): p is PaperRecord => !!p);
    },
  };
}

/** @returns a function that stops listening */
function watchChangeNotices(ctx: HostContext): () => void {
  // The background's notices come through runtime messages, which the website does not have (its pages talk over BroadcastChannel, see watchLibraryChanges).
  if (runsOnSite()) return () => undefined;
  // Must stay synchronous and return nothing: a listener returning a Promise would answer popup requests with undefined.
  const onRuntime = (msg: unknown): void => {
    const change = msg as LibraryChangedEvent | undefined;
    if (change?.type === "library.changed" && change.notice) ctx.notice("ok", change.notice);
  };
  bx.runtime.onMessage.addListener(onRuntime);
  return () => bx.runtime.onMessage.removeListener(onRuntime);
}

export interface LibraryHostOptions {
  log: ILogger;
  /** The page's Spaces, which papers are added to; `port` opens one in a tab. */
  spaces?: { store: SpaceStore; port?: Pick<SpacesHostPort, "openSpace"> };
  /** What the detail pane's Used in section reads and opens; it is shown only together with `spaces`. */
  usedIn?: UsedInSource;
  /** A paper to select once the library has loaded (the page opened from the popup or Scholar). */
  initialPaper?: string | null;
  /** Receives the ids the UI reports as selected (an empty list when nothing is). */
  onSelection?: (ids: string[]) => void;
  /** The owner's relay, which a folder shared as a link is uploaded to. */
  shareRelay: ShareLinkRelay;
  /** Shows a paper's PDF; without it the reader opens in its own browser tab. */
  openPaper?: (id: string) => Promise<void>;
  /** Shows a paper's notes.qmd in a full editor; without it the page has no notes editor and the request is ignored. */
  openPaperNotes?: (id: string) => void;
  /** Makes a notebook project from the paper's notes and opens it. */
  notebookFromNotes?: (paper: PaperRecord) => Promise<void>;
}

function run(ctx: HostContext, work: () => Promise<void>): void {
  void work().catch((err: unknown) => {
    ctx.notice("error", formatError(err));
    void ctx.log.error("libraryUi", err);
  });
}

/** Throws for an id absent from the snapshot, so no notes file is written for it; `run` shows the error notice. */
function requirePaper(ctx: HostContext, id: string): void {
  if (ctx.papers([id]).length === 0) throw new Error("That paper is not in the library.");
}

// A repeat ready (another surface mounting after the load) gets the snapshot the first load already posted.
async function onReady(ctx: HostContext, loaded: () => Promise<void>, initialPaper: string | null | undefined, repeat: boolean): Promise<void> {
  await loaded();
  if (repeat) { ctx.endpoint.post({ type: "snapshot", snapshot: ctx.snapshots.current() }); return; }
  if (initialPaper && ctx.papers([initialPaper]).length) ctx.endpoint.post({ type: "select", id: initialPaper });
}

interface Handlers {
  ui: LibraryUiHost;
  pdf: PdfHandlers;
  files: PaperFileHandlers;
  migration: BrowserMigration;
}

function dispatch(ctx: HostContext, { ui, pdf, files, migration }: Handlers, loaded: () => Promise<void>, m: UiToHost, options: LibraryHostOptions, repeat: boolean): void {
  switch (m.type) {
    case "ready": run(ctx, () => onReady(ctx, loaded, options.initialPaper, repeat)); return;
    case "navigate": ctx.folder = m.folder; return;
    case "folder.create": run(ctx, () => createFolder(ctx, m.parent, m.name)); return;
    case "folder.rename": run(ctx, () => renameFolder(ctx, m.path, m.name)); return;
    case "folder.delete": run(ctx, () => removeFolder(ctx, m.path)); return;
    case "paper.open": run(ctx, () => pdf.open(m.id)); return;
    case "paper.findPdf": run(ctx, () => pdf.find(m.id, m.replace ?? false)); return;
    case "paper.attachPdf": pdf.attach(m.id); return;
    case "paper.openForPdf": run(ctx, () => pdf.openForPdf(m.id, m.access)); return;
    case "paper.askAuthor": run(ctx, () => pdf.askAuthor(m.id)); return;
    case "paper.setStatus": run(ctx, () => setReadingStatus(ctx, m.ids, m.status)); return;
    // The page has no tree of its own to mark, so the selection needs no answer.
    case "paper.selected": options.onSelection?.(m.ids); return;
    case "paper.files": run(ctx, () => files.list(m.id)); return;
    case "paper.describeFile": run(ctx, () => files.describe(m.id, m.name, m.description)); return;
    case "paper.openFile": run(ctx, () => files.open(m.id, m.name)); return;
    case "source.open": run(ctx, () => files.openSource(m.id, m.file)); return;
    case "paper.openNotes": options.openPaperNotes?.(m.id); return;
    case "paper.notebookFromNotes": run(ctx, async () => {
      const [paper] = ctx.papers([m.id]);
      if (!paper) return;
      if (!options.notebookFromNotes) throw new Error("Projects are not loaded here.");
      await options.notebookFromNotes(paper);
    }); return;
    case "paper.copyFilePath": run(ctx, () => files.copyPath(m.id, m.name)); return;
    case "paper.details": run(ctx, () => sendPaperDetails(ui, m.id)); return;
    case "paper.setTags": run(ctx, () => setPaperTags(ui, m.ids, m.add, m.remove)); return;
    case "paper.setFields": run(ctx, () => setPaperFields(ui, m.id, m.fields, m.updateReferences)); return;
    case "paper.citeKeyUses": run(ctx, () => sendCiteKeyUses(ui, m.id)); return;
    case "paper.addNote": run(ctx, async () => { requirePaper(ctx, m.id); await addPaperNote(ui, m.id, m.body); }); return;
    case "paper.editNote": run(ctx, async () => { requirePaper(ctx, m.id); await editPaperNote(ui, m.id, m.itemId, m.body); }); return;
    case "paper.removeNote": run(ctx, async () => { requirePaper(ctx, m.id); await removePaperNote(ui, m.id, m.itemId); }); return;
    case "paper.noteFile": run(ctx, () => answerPaperNoteFile(ui, m, (reply) => ctx.endpoint.post(reply))); return;
    case "paper.runCell": run(ctx, () => runPaperCell(ui, m)); return;
    case "paper.evalMath": run(ctx, () => evalPaperMath(ui, m)); return;
    case "paper.cancelCell": cancelPaperCell(m.requestId); return;
    case "paper.restartCell": run(ctx, async () => { await restartPaperCell(ui, m); }); return;
    case "paper.installPython": installPaperPython(ui); return;
    case "annotations.export": run(ctx, () => exportAnnotations(ctx, m.id)); return;
    case "paper.addToSpace": run(ctx, () => addToPageSpace(ctx, options, m.ids)); return;
    case "paper.move": run(ctx, () => movePaperFolders(ui, m.ids, m.target)); return;
    case "paper.remove": run(ctx, () => removePapers(ui, m.ids)); return;
    case "paper.trash": run(ctx, () => setPapersInTrash(ui, m.ids, true)); return;
    case "paper.restore": run(ctx, () => setPapersInTrash(ui, m.ids, false)); return;
    case "paper.add": run(ctx, () => offerOpenTabs(ctx, m.folder)); return;
    case "paper.importIdentifier": run(ctx, () => importByIdentifier(ctx, m.input, m.folder)); return;
    case "paper.addFrom": run(ctx, () => addTabPaper(ctx, m.folder, m.sourceId, m.ifNoPdf, m.retryPdf)); return;
    case "project.openSource": options.usedIn?.openProjectFile(m.project, m.file, m.line); return;
    case "note.open": openNoteRef(options, m.ref); return;
    case "space.open": void options.spaces?.port?.openSpace(m.id, "papers"); return;
    case "importLibrary": run(ctx, () => migration.importLibrary()); return;
    case "importLibraryConfirm": migration.confirm(m.requestId, m.confirmed); return;
    case "exportLibrary": run(ctx, () => migration.exportLibrary(m.folder, m.embedHighlights)); return;
    case "cancelLibraryTask": migration.cancel(m.requestId); return;
    case "clipboard.write": run(ctx, () => writeClipboard(ctx, m.text, m.label)); return;
    default:
      // The page declares none of the capabilities behind the other messages (text layer, similar content, reveal,
      // open in the default app, fetch metadata) and never shows the citation map, so the UI never sends them.
      void ctx.log.log("WARN", "libraryUi", "Unhandled library UI message", { type: m.type });
  }
}

function openNoteRef(options: LibraryHostOptions, ref: Parameters<typeof openNote>[0]): void {
  const { usedIn, spaces } = options;
  if (!usedIn || !spaces?.port) return;
  openNote(ref, { openProjectFile: usedIn.openProjectFile, openSpace: (id, tab) => { void spaces.port?.openSpace(id, tab); }, openPaperNotes: options.openPaperNotes });
}

/** Adds papers to a Space through the page's Spaces store; pages without Spaces refuse. */
async function addToPageSpace(ctx: HostContext, options: LibraryHostOptions, ids: string[]): Promise<void> {
  if (!options.spaces) throw new Error("Spaces are unavailable on this page");
  await addToSpace(options.spaces.store, ids, ctx.notice, ctx.log);
}

/** Adds papers to the Space the user picks, or to a new one. */
export async function addToSpace(
  store: SpaceStore, ids: string[], notice: (kind: "ok", text: string) => void, log: ILogger,
): Promise<void> {
  const choices = store.list().flatMap((result) => result.state === "ready" && placeOfSpace(result.space) === "spaces" ? [{ label: result.space.name, value: result.space.id }] : []);
  const choice = await pickQuickEntry<string | { create: true }>([...choices, { label: "New Space…", value: { create: true } }], { title: "Add to Space" });
  if (choice === undefined) return;
  let id: string;
  if (typeof choice === "string") id = choice;
  else {
    const name = await askInputBox({ title: "New Space", validate: (value) => value.trim() ? null : "Enter a Space name" });
    if (name === undefined) return;
    id = await store.createSpace(name);
  }
  await store.addPapers(id, ids);
  void log.log("INFO", "spaces", "Added papers to Space", { spaceId: id, paperIds: ids });
  notice("ok", `Added ${ids.length === 1 ? "source" : "sources"} to Space`);
}

/** Starts answering the UI on `endpoint`. */
export function attachLibraryHost(
  endpoint: HostEndpoint, options: LibraryHostOptions,
): { reloadSnapshots(): Promise<void>; libraryFolders(): Array<{ label: string; path: string }>; paperIdAtPath(path: string): Promise<string | null>; paperTabName(id: string): string | undefined; papers(): Promise<PaperRecord[]>; sharing: ShareHost; addProjectSharing(deps: ProjectShareDeps): void } {
  // Every snapshot posted means the library may have changed: the extension's index follows it.
  let captures: ExtensionCaptures | undefined;
  const tapped: HostEndpoint = {
    ...endpoint,
    subscribe: (listener) => endpoint.subscribe(listener),
    post: (m) => { endpoint.post(m); if (m.type === "snapshot") captures?.libraryChanged(); },
  };
  const ctx = createHostCompositionRoot(tapped, options.log);
  // The pane shows Used in only where all three open messages are answered: Spaces open in a tab and the page can open projects.
  if (options.usedIn?.citeKeyRename) ctx.citeKeyRename = options.usedIn.citeKeyRename;
  if (options.usedIn && options.spaces?.port) ctx.usedIn = createUsedIn(options.usedIn, options.log, () => endpoint.post({ type: "sidecarChanged", id: null }));
  const pdf = createPdfHandlers(ctx, options.openPaper);
  const { host: sharing, addProjects } = createBrowserShareHost(ctx, options.shareRelay, options.log);
  const noteFileIo = createBrowserNoteFileIo(createLibraryFileSystem());
  // A paper note's files live in the paper's own folder.
  const noteFiles: LibraryUiHost["noteFiles"] = async (paperId, request) => {
    const [paper] = ctx.papers([paperId]);
    if (!paper) return { type: "noteFile.reply", requestId: request.requestId, error: "That paper is not in the library." };
    return answerNoteFileRequest(noteFileIo, paper.path, request);
  };
  const handlers: Handlers = { ui: { ...createLibraryUiHost(ctx), noteFiles }, pdf, files: createPaperFileHandlers(ctx, pdf.open), migration: createBrowserMigration(createMigrationDeps(ctx)) };
  // The router asks for a paper path while the first load is still running; both wait on the same load.
  let firstLoad: Promise<void> | null = null;
  const loaded = (): Promise<void> => (firstLoad ??= ctx.snapshots.load());
  let readySeen = false;
  endpoint.subscribe((m) => {
    const repeat = m.type === "ready" && readySeen;
    if (m.type === "ready") readySeen = true;
    dispatch(ctx, handlers, loaded, m, options, repeat);
  });
  watchLibraryChanges(ctx.snapshots, ctx.log);
  watchChangeNotices(ctx);
  captures = connectExtensionCaptures(ctx, loaded);
  return {
    reloadSnapshots: () => ctx.snapshots.reload(),
    libraryFolders: () => listFolderPaths(ctx.snapshots.current().folders),
    // Waits for the first load, so a run before it never reads an empty library as every paper gone.
    papers: async () => { await loaded(); return ctx.snapshots.current().papers; },
    sharing,
    addProjectSharing: addProjects,
    paperTabName: (id) => { const paper = ctx.papers([id])[0]; return paper ? formatPaperTabTitle(paper) : undefined; },
    paperIdAtPath: async (path) => {
      await loaded();
      return ctx.snapshots.current().papers.find((p) => p.path === path)?.id ?? null;
    },
  };
}
