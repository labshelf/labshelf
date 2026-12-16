/**
 * The library page's Import library… and Export library…: picks a folder or a file, shows the preview, imports into the current
 * library once confirmed, and builds the export zip and hands it to the browser's download.
 * INVARIANT: everything runs in the page; no PDF or zip bytes go through runtime messaging or the UI channel.
 */
import {
  applyMigration, buildExportBundle, collectLibraryForExport, convertZoteroAnnotations, countImportOutcomes, createDirectoryHandleSource, createZipSource,
  detectMigrationInput, embedAnnotations, planMigration, readMigrationSource,
  type DetectedInput, type DirectoryHandleLike, type HostToUi, type MigrationSource, type MutationContext, type PaperRecord, type PaperSidecarStore,
} from "@labshelf/core";

export interface BrowserMigrationDeps {
  mutations: MutationContext;
  sidecar: Pick<PaperSidecarStore, "importAnnotations" | "getAnnotations">;
  listPapers(): Promise<PaperRecord[]>;
  takenIds(): Iterable<string>;
  post(message: HostToUi): void;
  notice(kind: "info" | "ok" | "error", text: string): void;
  canPickFolder(): boolean;
  chooseSourceKind(choices: ReadonlyArray<"folder" | "file">): Promise<"folder" | "file" | undefined>;
  pickFolder(): Promise<DirectoryHandleLike | undefined>;
  pickFile(accept: string): Promise<{ name: string; arrayBuffer(): Promise<ArrayBuffer> } | undefined>;
  download(bytes: Uint8Array, filename: string, mime: string): Promise<void>;
  reload(): Promise<void>;
  now?: (() => Date) | undefined;
}

const ACCEPT = ".zip,.bib,.ris,.json,.rdf";
const RDF_HINT = "Reading the Zotero database needs LabShelf for VS Code or the terminal. In Zotero, use File › Export Library… › Zotero RDF with Export Files, zip the folder and import the zip.";

/** The kind of a single export file by its extension. */
const FILE_KINDS: Record<string, "bibtex" | "ris" | "csl" | "rdf"> = { ".bib": "bibtex", ".ris": "ris", ".json": "csl", ".rdf": "rdf" };

/** What was picked, ready to read: where its files are, what it holds and the name the preview shows. */
interface Picked { source: MigrationSource; input: DetectedInput; label: string }

/** A task waiting for its confirmation or running; `waiting` is true until the confirmation arrives. */
interface Task { waiting: boolean; resolve(confirmed: boolean): void; abort: AbortController }

const extensionOf = (name: string): string => (name.includes(".") ? name.slice(name.lastIndexOf(".")).toLowerCase() : "");

/** @returns a source holding one file, named without its extension so the papers go into "From <file name>". */
function singleFileSource(fileName: string, bytes: Uint8Array): MigrationSource {
  const name = fileName.slice(0, fileName.length - extensionOf(fileName).length);
  return {
    name,
    list: async (dir) => (dir === "" ? [{ name: fileName, kind: "file" }] : []),
    read: async (path) => { if (path !== fileName) throw new Error(`Cannot read ${path}: file not found`); return bytes; },
    stat: async (path) => (path === "" ? { kind: "directory", size: 0 } : path === fileName ? { kind: "file", size: bytes.length } : undefined),
  };
}

async function pickedFile(file: { name: string; arrayBuffer(): Promise<ArrayBuffer> }): Promise<Picked> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (extensionOf(file.name) === ".zip") {
    const source = createZipSource(bytes, file.name);
    return { source, input: await detectMigrationInput(source), label: file.name };
  }
  const kind = FILE_KINDS[extensionOf(file.name)];
  return { source: singleFileSource(file.name, bytes), input: kind ? { kind, path: file.name } : { kind: "none" }, label: file.name };
}

async function pickedFolder(handle: DirectoryHandleLike): Promise<Picked> {
  const source = createDirectoryHandleSource(handle);
  return { source, input: await detectMigrationInput(source), label: handle.name };
}

export interface BrowserMigration {
  importLibrary(): Promise<void>;
  confirm(requestId: string, confirmed: boolean): void;
  cancel(requestId: string): void;
  exportLibrary(folder: string | undefined, embedHighlights: boolean): Promise<void>;
}

export function createBrowserMigration(deps: BrowserMigrationDeps): BrowserMigration {
  const tasks = new Map<string, Task>();

  /** Registers a task; a preview still waiting is declined, as the VS Code host does. */
  const register = (requestId: string): { task: Task; confirmed: Promise<boolean> } => {
    for (const other of tasks.values()) { if (other.waiting) { other.resolve(false); } }
    let resolve!: (confirmed: boolean) => void;
    const confirmed = new Promise<boolean>((done) => { resolve = done; });
    const task: Task = { waiting: true, resolve: (answer) => { task.waiting = false; resolve(answer); }, abort: new AbortController() };
    tasks.set(requestId, task);
    return { task, confirmed };
  };

  /** @returns what the person picked; undefined when they dismissed the pick. */
  const pick = async (): Promise<Picked | undefined> => {
    const kind = deps.canPickFolder() ? await deps.chooseSourceKind(["folder", "file"]) : "file";
    if (kind === undefined) { return undefined; }
    if (kind === "folder") {
      const handle = await deps.pickFolder();
      return handle && pickedFolder(handle);
    }
    const file = await deps.pickFile(ACCEPT);
    return file && pickedFile(file);
  };

  const apply = async (requestId: string, task: Task, picked: Picked, library: Awaited<ReturnType<typeof readMigrationSource>>, plan: ReturnType<typeof planMigration>): Promise<void> => {
    const result = await applyMigration(deps.mutations, library, plan, {
      source: picked.source,
      libraryRoot: deps.mutations.papersRoot,
      sidecar: deps.sidecar,
      takenIds: () => deps.takenIds(),
      convertAnnotations: convertZoteroAnnotations,
      signal: task.abort.signal,
      onProgress: (done, total, title) => { deps.post({ type: "libraryTaskProgress", requestId, done, total, label: `Importing ${done} of ${total}: "${title}"` }); },
    });
    await deps.reload();
    deps.post({ type: "libraryTaskDone", requestId, summary: `${result.cancelled ? "Import cancelled. " : ""}${countImportOutcomes(result.outcomes).text}` });
  };

  const importLibrary = async (): Promise<void> => {
    const picked = await pick();
    if (!picked) { return; }
    if (picked.input.kind === "zotero-db") { deps.notice("error", RDF_HINT); return; }
    if (picked.input.kind === "none") { deps.notice("error", `Nothing to import in ${picked.label}.`); return; }
    const library = await readMigrationSource(picked.source, picked.input);
    const plan = planMigration(library, await deps.listPapers(), { takenRootNames: await deps.mutations.fs.listDir(deps.mutations.papersRoot) });
    const requestId = crypto.randomUUID();
    const { task, confirmed } = register(requestId);
    try {
      deps.post({
        type: "importLibraryPreview",
        preview: {
          requestId, sourceLabel: picked.label, rootFolder: plan.rootFolder, counts: plan.counts,
          items: plan.items.map((item) => ({ title: item.title, state: item.state, folder: item.folder, problem: item.problem })),
        },
      });
      if (await confirmed) { await apply(requestId, task, picked, library, plan); }
    } finally {
      tasks.delete(requestId);
    }
  };

  /** @returns the zip of the library or of `folder` (a library path such as "papers/A"); rejects with the abort reason when cancelled. */
  const buildExport = async (folder: string | undefined, embed: boolean, requestId: string, signal: AbortSignal): Promise<{ name: string; bytes: Uint8Array; count: number }> => {
    const root = `${deps.mutations.papersRoot}/`;
    const inside = folder?.startsWith(root) ? folder.slice(root.length) : undefined;
    const { library, papers } = await collectLibraryForExport(deps.mutations, await deps.listPapers(), {
      libraryRoot: deps.mutations.papersRoot, folder: inside, readAnnotations: (id) => deps.sidecar.getAnnotations(id),
    });
    const pdfPaths = new Map(papers.map((paper) => [paper.paperId, paper.pdfPath]));
    const bundle = await buildExportBundle({
      library, papers, signal,
      readPdf: async (id) => {
        const path = pdfPaths.get(id);
        return path === undefined ? undefined : deps.mutations.fs.readFile(path).catch(() => undefined);
      },
      readFile: (path) => deps.mutations.fs.readFile(path).catch(() => undefined),
      embed: embed ? embedAnnotations : undefined,
      date: (deps.now ?? (() => new Date()))(),
      onProgress: (done, total) => { deps.post({ type: "libraryTaskProgress", requestId, done, total, label: `Exporting ${done} of ${total}` }); },
    });
    return { ...bundle, count: papers.length };
  };

  const exportLibrary = async (folder: string | undefined, embedHighlights: boolean): Promise<void> => {
    const requestId = crypto.randomUUID();
    // A running export is cancellable, never confirmable, and leaves a preview that is still waiting alone.
    const task: Task = { waiting: false, resolve: () => undefined, abort: new AbortController() };
    tasks.set(requestId, task);
    try {
      const { name, bytes, count } = await buildExport(folder, embedHighlights, requestId, task.abort.signal);
      await deps.download(bytes, name, "application/zip");
      deps.post({ type: "libraryTaskDone", requestId, summary: `Exported ${count} ${count === 1 ? "paper" : "papers"}.` });
    } catch (error) {
      deps.post({ type: "libraryTaskDone", requestId, summary: task.abort.signal.aborted ? "Export cancelled." : "Export failed." });
      if (!task.abort.signal.aborted) { throw error; }
    } finally {
      tasks.delete(requestId);
    }
  };

  return {
    importLibrary,
    exportLibrary,
    /** Answers the preview of a waiting import; an unknown or already answered requestId is ignored. */
    confirm(requestId, confirmed) {
      const task = tasks.get(requestId);
      if (task?.waiting) { task.resolve(confirmed); }
    },
    /** Declines a waiting preview, or aborts the task that is running; an unknown requestId is ignored. */
    cancel(requestId) {
      const task = tasks.get(requestId);
      if (!task) { return; }
      if (task.waiting) { task.resolve(false); } else { task.abort.abort(); }
    },
  };
}
