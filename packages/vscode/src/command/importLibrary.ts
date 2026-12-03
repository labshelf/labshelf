// "Import Library from Zotero, Mendeley or Paperpile…": picks the source, reads it, shows the preview in the library view,
// and applies it once the person confirms. Everything it touches comes in through ImportLibraryDeps, so tests drive it with fakes.
import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";

import {
  convertZoteroAnnotations, countImportOutcomes, applyMigration, createZipSource, deriveImportNote, detectMigrationInput, matchDrivePdfs, planMigration, readMigrationSource,
} from "@labshelf/core";
import type {
  DetectedInput, HostToUi, ILogger, LibraryStore, MigrationLibrary, MigrationResult, MigrationSource, MutationContext, PaperService, PaperSidecarStore, PdfFetchOptions,
} from "@labshelf/core";
import { createFolderSource, readZoteroDatabase as readRealZoteroDatabase, ZoteroLockedError } from "@labshelf/core/node";
import { createDoiPdfFinder, createPdfAttacher, findOpenAccessPdfs } from "./openAccessPdfs.js";

const LOG_MODULE = "command";
const TITLE = "Choose a Zotero data folder, an export folder, a .zip or a .bib/.ris/.json file";
const FIND_PDFS = "Find open-access PDFs";
const FILTER_EXTENSIONS = ["bib", "ris", "json", "rdf", "zip", "sqlite"];

/** The extension-to-kind map for a file the person picked; the detector in core picks by extension order instead. */
const FILE_KINDS: Record<string, "bibtex" | "ris" | "csl" | "rdf"> = { ".bib": "bibtex", ".ris": "ris", ".txt": "ris", ".json": "csl", ".rdf": "rdf" };

interface LibraryViewPort { post(message: HostToUi): Promise<void> }

interface ImportLibraryServices {
  mutations: MutationContext;
  paperService: Pick<PaperService, "listPapers" | "findPaper" | "rewriteRecord">;
  library: Pick<LibraryStore, "snapshot">;
  paperDataStore: Pick<PaperSidecarStore, "importAnnotations">;
  reindexLibrary(): Promise<unknown>;
  logger: ILogger;
}

export interface ImportLibraryDeps {
  services: ImportLibraryServices;
  view: LibraryViewPort;
  window: Pick<typeof vscode.window, "showOpenDialog" | "withProgress" | "showErrorMessage" | "showInformationMessage" | "showWarningMessage">;
  commands: Pick<typeof vscode.commands, "executeCommand">;
  homeDir: string;
  readZoteroDatabase?: typeof readRealZoteroDatabase | undefined;
  /** The network the open-access finder goes out on; the global fetch when absent. */
  download?: Pick<PdfFetchOptions, "fetch" | "headers"> | undefined;
  /** The DOI a Paperpile Drive PDF names, read from its bytes; without it those PDFs are matched by file name only. */
  readPdfDoi?: ((pdf: Uint8Array) => Promise<string | undefined>) | undefined;
}

/** An import waiting for its confirmation or running; `waiting` is true until the confirmation arrives. */
interface PendingImport { waiting: boolean; resolve(confirmed: boolean): void; abort: AbortController }

const pending = new Map<string, PendingImport>();

/** Answers the preview of a waiting import; an unknown or already answered requestId is ignored. */
export function answerImportConfirm(requestId: string, confirmed: boolean): void {
  const entry = pending.get(requestId);
  if (entry?.waiting) { entry.resolve(confirmed); }
}

/** Declines a waiting preview, or aborts the import that is running; an unknown requestId is ignored. */
export function cancelLibraryTask(requestId: string): void {
  const entry = pending.get(requestId);
  if (!entry) { return; }
  if (entry.waiting) { entry.resolve(false); } else { entry.abort.abort(); }
}

/** What was picked, read: the library, where its files are, and the name the preview shows. */
interface ReadSource { library: MigrationLibrary; source: MigrationSource; label: string }

async function exists(target: string): Promise<boolean> {
  return await fs.stat(target).then(() => true, () => false);
}

async function pickSource(deps: ImportLibraryDeps): Promise<string | undefined> {
  const zoteroHome = path.join(deps.homeDir, "Zotero");
  const defaultUri = (await exists(zoteroHome)) ? { defaultUri: vscode.Uri.file(zoteroHome) } : {};
  const picked = await deps.window.showOpenDialog({
    canSelectMany: false, canSelectFiles: true, canSelectFolders: true, openLabel: "Import", title: TITLE,
    filters: { "Library files": FILTER_EXTENSIONS }, ...defaultUri,
  });
  return picked?.[0]?.fsPath;
}

/** @returns the library of a Zotero data folder; undefined (after telling the person) when Zotero holds the database */
async function readZotero(deps: ImportLibraryDeps, folder: string): Promise<ReadSource | undefined> {
  try {
    const library = await (deps.readZoteroDatabase ?? readRealZoteroDatabase)(folder, {});
    return { library, source: createFolderSource(folder), label: "Zotero" };
  } catch (error) {
    if (!(error instanceof ZoteroLockedError)) { throw error; }
    void deps.window.showErrorMessage(`LabShelf: ${error.message}`);
    return undefined;
  }
}

/** @returns the library of an export (a folder, a zip or a file) read through core; undefined (after telling the person) when it holds nothing to import */
async function readExport(deps: ImportLibraryDeps, source: MigrationSource, input: DetectedInput, label: string): Promise<ReadSource | undefined> {
  if (input.kind === "none") {
    void deps.window.showErrorMessage(`LabShelf: Nothing to import in ${label}. ${TITLE}.`);
    return undefined;
  }
  return { library: await readMigrationSource(source, input), source, label };
}

async function readPicked(deps: ImportLibraryDeps, picked: string): Promise<ReadSource | undefined> {
  const label = path.basename(picked);
  const extension = path.extname(picked).toLowerCase();
  const isFolder = (await fs.stat(picked)).isDirectory();
  if (!isFolder && extension === ".zip") {
    const source = createZipSource(new Uint8Array(await fs.readFile(picked)), label);
    const input = await detectMigrationInput(source);
    if (input.kind === "zotero-db") { throw new Error("A Zotero database inside a zip cannot be read. Unzip it and choose the folder."); }
    return readExport(deps, source, input, label);
  }
  if (!isFolder) {
    if (extension === ".sqlite") { return readZotero(deps, path.dirname(picked)); }
    const kind = FILE_KINDS[extension];
    // The papers go into "From <file name>", not "From <the folder it sits in>".
    const source = { ...createFolderSource(path.dirname(picked)), name: path.basename(picked, path.extname(picked)) };
    return readExport(deps, source, kind ? { kind, path: label } : { kind: "none" }, label);
  }
  const source = createFolderSource(picked);
  const input = await detectMigrationInput(source);
  if (input.kind === "zotero-db") { return readZotero(deps, path.join(picked, path.dirname(input.path))); }
  return readExport(deps, source, input, label);
}

/** Replaces the waiting import, if any, as not confirmed, and registers the new one. */
function registerPending(requestId: string): { entry: PendingImport; confirmed: Promise<boolean> } {
  for (const entry of pending.values()) { if (entry.waiting) { entry.resolve(false); } }
  let resolve!: (confirmed: boolean) => void;
  const confirmed = new Promise<boolean>((done) => { resolve = done; });
  const entry: PendingImport = { waiting: true, resolve: (answer) => { entry.waiting = false; resolve(answer); }, abort: new AbortController() };
  pending.set(requestId, entry);
  return { entry, confirmed };
}

async function applyWithProgress(deps: ImportLibraryDeps, read: ReadSource, plan: ReturnType<typeof planMigration>, abort: AbortController): Promise<MigrationResult> {
  const { services } = deps;
  return deps.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "LabShelf", cancellable: true },
    async (progress, token) => {
      token.onCancellationRequested(() => abort.abort());
      return applyMigration(services.mutations, read.library, plan, {
        source: read.source,
        libraryRoot: services.mutations.papersRoot,
        sidecar: services.paperDataStore,
        takenIds: () => services.library.snapshot.papers.keys(),
        convertAnnotations: convertZoteroAnnotations,
        signal: abort.signal,
        onProgress: (done, total, title) => { progress.report({ message: `Importing ${done} of ${total}: "${title}"` }); },
      });
    },
  );
}

/** Looks the papers up by DOI with a cancellable progress notification, attaches the PDFs found and tells the person how many. */
export async function runOpenAccessSearch(deps: ImportLibraryDeps, papers: ReadonlyArray<{ id: string; title: string; doi?: string | undefined }>): Promise<{ found: number; missing: number }> {
  const { services, window } = deps;
  const find = createDoiPdfFinder(deps.download ?? { fetch: globalThis.fetch }, services.logger);
  const attach = createPdfAttacher(services.mutations, services.paperService);
  const result = await window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "LabShelf", cancellable: true },
    async (progress, token) => {
      const abort = new AbortController();
      token.onCancellationRequested(() => abort.abort());
      return findOpenAccessPdfs({
        papers, find, attach, signal: abort.signal,
        onProgress: (done, total, title) => { progress.report({ message: `Looking for PDFs ${done} of ${total}: "${title}"` }); },
      });
    },
  );
  await services.reindexLibrary();
  void window.showInformationMessage(`LabShelf: ${result.found} ${result.found === 1 ? "PDF" : "PDFs"} found, ${result.missing} not available.`);
  return result;
}

/** Reindexes, tells the person what happened and reveals the new folder. */
async function reportResult(deps: ImportLibraryDeps, result: MigrationResult): Promise<void> {
  const { services, window } = deps;
  await services.reindexLibrary();
  for (const problem of result.problems) { await services.logger.log("WARN", LOG_MODULE, problem); }
  const summary = countImportOutcomes(result.outcomes);
  const skipped = result.skippedAnnotations > 0 ? ` Highlights not imported: ${result.skippedAnnotations} (ink or text).` : "";
  const show = summary.level === "warn" ? window.showWarningMessage : window.showInformationMessage;
  const withoutPdf = result.outcomes.flatMap((outcome) =>
    outcome.status === "added" && outcome.record.doi && !outcome.record.hasPdf ? [{ id: outcome.record.id, title: outcome.record.title ?? outcome.input, doi: outcome.record.doi }] : []);
  // The notification stays up until it is closed, so the import does not wait for the answer.
  void show(`LabShelf: ${result.cancelled ? "Import cancelled. " : ""}${summary.text}${skipped}`, ...(withoutPdf.length > 0 ? [FIND_PDFS] : []))
    .then((choice) => (choice === FIND_PDFS ? runOpenAccessSearch(deps, withoutPdf) : undefined));
  const dirPath = path.join(services.mutations.papersRoot, result.rootFolder);
  if (await services.mutations.fs.exists(dirPath)) {
    await deps.commands.executeCommand("labshelf.openListTab", { label: path.basename(result.rootFolder), dirPath });
  }
}

/**
 * Picks a source, shows what importing it would do and, once confirmed, imports it.
 * @returns the result of the import (also when cancelled mid-way), or undefined when nothing was written: the pick or the preview was cancelled, nothing was found or Zotero holds its database
 */
export async function runLibraryImport(deps: ImportLibraryDeps): Promise<MigrationResult | undefined> {
  const { services } = deps;
  const picked = await pickSource(deps);
  if (!picked) { return undefined; }
  const readSource = await readPicked(deps, picked);
  if (!readSource) { return undefined; }
  // A Paperpile library carries no PDFs of its own; the Drive folder next to it does.
  const read = readSource.library.source.kind === "paperpile"
    ? { ...readSource, library: await matchDrivePdfs(readSource.library, readSource.source, deps.readPdfDoi ?? (async () => undefined)) }
    : readSource;
  const takenRootNames = await services.mutations.fs.listDir(services.mutations.papersRoot);
  const plan = planMigration(read.library, await services.paperService.listPapers(), { takenRootNames });
  const requestId = randomUUID();
  const { entry, confirmed } = registerPending(requestId);
  try {
    await deps.view.post({
      type: "importLibraryPreview",
      preview: {
        requestId, sourceLabel: read.label, rootFolder: plan.rootFolder, counts: plan.counts,
        items: plan.items.map((item) => ({ title: item.title, state: item.state, folder: item.folder, problem: item.problem })),
        note: deriveImportNote(read.library.source.kind),
      },
    });
    if (!(await confirmed)) { return undefined; }
    const result = await applyWithProgress(deps, read, plan, entry.abort);
    await reportResult(deps, result);
    return result;
  } finally {
    pending.delete(requestId);
  }
}
