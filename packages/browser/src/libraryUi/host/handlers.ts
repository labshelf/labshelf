/**
 * Answers the library page UI's messages: paper changes (status, tags, note, move, remove, clipboard), a paper's detail and
 * annotations export, folder create/rename/delete, adding a paper from an open tab, the file tray and the PDF requests.
 * Each change goes through the core library mutations and posts a fresh snapshot; the paper changes shared with VS Code run in
 * core over createLibraryUiHost.
 * INVARIANT: PDF bytes never cross runtime messaging; the page and the background write the library files themselves.
 */
import {
  PAPERS_DIR, PDF_FILE, PaperSidecarStore, arxivIdOfRecord, findInLibrary, deriveBaseName, deriveParentDir, formatAnnotationsMarkdown, formatError, formatKeptFieldNotice, formatPdfSourceLabel,
  checkRelativePath, deriveSourceKind, isBinaryContent, type SourceKind,
  extractIdentifiersFromInput, isPdfBytes, isUnderDir, type DirectoryHandleLike, type LibraryFileSystem, type LibraryUiHost, type MissingPdfAction, type PaperRecord, type PdfAccess, type ReadingStatus, type Reference,
} from "@labshelf/core";
import { pickQuickEntry } from "@labshelf/core/dom";
import { attachPdfToPaper } from "../../capture";
import {
  bx, downloadBytes, downloadTextFile, type AttachPdfReply, type CopyRequestReply,
} from "../../platform";
import { getExtensionPort, runsOnSite, type ExtensionPort } from "../../platform/extensionPort";
import type { InboxItem, SiteIndex } from "../../platform/messages";
import { decodeBase64, deriveIndexKeys } from "../../platform/siteIndex";
import { openReader } from "../reader";
import { canPickFolder } from "../../storage/library/location";
import { createLibraryFileSystem, createLibraryMutationContext, createSidecarPort, refreshFromFiles } from "../../storage";
import { createIdentifierImportDeps, runIdentifierImport, type IdentifierImportDeps } from "./identifierImport";
import type { BrowserMigrationDeps } from "./migration";
import { getBrowserCellPorts } from "../../helper";
import type { HostContext } from "./context";

const deriveReferences = (papers: readonly PaperRecord[]): Reference[] => papers.map((p) => ({ id: p.id, path: p.path }));

// ---- Paper changes

export async function setReadingStatus(ctx: HostContext, ids: readonly string[], status: ReadingStatus): Promise<void> {
  const changed = ctx.papers(ids).filter((p) => p.status !== status);
  if (changed.length === 0) return;
  const { failed } = await ctx.mutations.setStatus(deriveReferences(changed), status);
  await ctx.snapshots.refresh();
  if (failed.length) ctx.notice("error", formatKeptFieldNotice("status", failed.length, failed[0]!.error));
}

/** The port the core paper handlers (tags, note, move, remove, details) answer the UI through; changes go only to papers the snapshot knows. */
export function createLibraryUiHost(ctx: HostContext): LibraryUiHost {
  const cells = getBrowserCellPorts(ctx.log);
  return {
    runCell: cells.runCell,
    runMath: cells.runMath,
    restartCell: async (noteKey, language) => { await cells.restartCell(noteKey, language); },
    installPython: cells.installPython,
    papers: async (ids) => ctx.papers(ids),
    post: (m) => ctx.endpoint.post(m),
    notice: ctx.notice,
    refresh: () => ctx.snapshots.refresh(),
    editTags: (ids, add, remove) => ctx.mutations.editTags(deriveReferences(ctx.papers(ids)), add, remove),
    setFields: async (id, fields) => {
      const [paper] = deriveReferences(ctx.papers([id]));
      if (!paper || !(await ctx.mutations.setFields(paper, fields))) throw new Error("the paper is not in the library");
    },
    library: async () => ctx.snapshots.current().papers,
    citeKeyRename: () => {
      const io = ctx.citeKeyRename?.();
      return io && { ...io, paperNotes: ctx.notes };
    },
    notes: ctx.notes,
    trashPapers: (papers) => ctx.mutations.trashPapers(deriveReferences(papers)),
    setTrashed: (papers, trashed) => ctx.mutations.setTrashed(deriveReferences(papers), trashed),
    movePapers: (ids, target) => ctx.mutations.movePapers(deriveReferences(ctx.papers(ids)), target),
    folderName: (target) => (target === PAPERS_DIR ? undefined : deriveBaseName(target, "/")),
    details: async (paper) => {
      const details = await ctx.sidecars.details(paper);
      const usedIn = await ctx.usedIn?.of(paper);
      return usedIn ? { ...details, usedIn } : details;
    },
  };
}

/** `label` names what was copied ("2 × cite key"); without it the notice quotes the text. */
export async function writeClipboard(ctx: HostContext, text: string, label?: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    ctx.notice("ok", label ? `Copied ${label}` : `Copied: ${text}`);
  } catch (err) {
    ctx.notice("error", `Clipboard blocked — ${formatError(err)}`);
  }
}

// ---- Detail pane and annotations export

export async function exportAnnotations(ctx: HostContext, id: string): Promise<void> {
  const [paper] = ctx.papers([id]);
  if (!paper) return;
  const { annotations } = await ctx.sidecars.details(paper);
  if (annotations.length === 0) { ctx.notice("info", "This paper has no annotations to export."); return; }
  await downloadTextFile(`${paper.citeKey}-annotations.md`, formatAnnotationsMarkdown(paper, annotations), "text/markdown");
}

// ---- Folders

export async function createFolder(ctx: HostContext, parent: string, name: string): Promise<void> {
  const target = await ctx.mutations.createFolder(parent, name);
  await ctx.snapshots.refresh();
  ctx.endpoint.post({ type: "navigate", folder: target });
}

export async function renameFolder(ctx: HostContext, oldPath: string, name: string): Promise<void> {
  const newPath = await ctx.mutations.renameFolder(oldPath, name);
  await ctx.snapshots.refresh();
  if (isUnderDir(ctx.folder, oldPath, "/")) ctx.endpoint.post({ type: "navigate", folder: newPath + ctx.folder.slice(oldPath.length) });
}

export async function removeFolder(ctx: HostContext, path: string): Promise<void> {
  await ctx.mutations.trashFolder(path);
  await ctx.snapshots.refresh();
  if (isUnderDir(ctx.folder, path, "/")) ctx.endpoint.post({ type: "navigate", folder: deriveParentDir(path, "/") });
  ctx.notice("ok", `Deleted ${deriveBaseName(path, "/")}`);
}

// ---- Add from an open tab

/** Without the extension (the site) the page cannot reach the background: nothing is asked of it and a notice says why. */
function requireExtension(ctx: HostContext, what: string): boolean {
  if (getExtensionPort().available()) return true;
  ctx.notice("info", `${what} needs the LabShelf browser extension.`);
  return false;
}

/** The extension only captures, from its toolbar popup and the search pages: the site never lists or captures tabs, and a capture arrives through the bridge. */
function tellCapturesComeFromExtension(ctx: HostContext): void {
  ctx.notice("info", "Papers are added from the LabShelf browser extension: open the paper's page and use its toolbar button.");
}

export async function offerOpenTabs(ctx: HostContext, _folder: string): Promise<void> {
  tellCapturesComeFromExtension(ctx);
}

export async function addTabPaper(ctx: HostContext, _folder: string, _sourceId: string, _ifNoPdf: MissingPdfAction, _retryPdf: boolean): Promise<void> {
  tellCapturesComeFromExtension(ctx);
}

// ---- Import by identifier (the site)

/**
 * Imports the paper `input` names through core's identifier import, its fetch the broker. A source the broker could not reach for
 * want of a companion turns a failure into the notice that says so, and adds it to the notice of a paper added without that source.
 */
export async function importByIdentifier(ctx: HostContext, input: string, folder: string, deps: IdentifierImportDeps = createIdentifierImportDeps(ctx.log)): Promise<void> {
  if (extractIdentifiersFromInput(input).length === 0) { ctx.notice("error", "No arXiv id, DOI, dblp key, PMC id or PMID found"); return; }
  const { outcome, companionNotice: notice } = await runIdentifierImport(input, folder, ctx.snapshots.current().papers, deps);
  switch (outcome.status) {
    case "added": {
      await ctx.snapshots.refresh();
      const added = `Added "${outcome.record.title}"`;
      ctx.notice(notice ? "info" : "ok", notice ? `${added}. ${notice}.` : added);
      return;
    }
    case "duplicate": {
      const [existing] = ctx.papers([outcome.existingId]);
      ctx.notice("info", existing ? `"${existing.title}" is already in your sources` : "That paper is already in your sources");
      return;
    }
    case "failed": ctx.notice("error", notice ?? outcome.error); return;
    case "skipped": return;
  }
}

// ---- Captures from the extension (the site)

/** How long the index waits after a library change before it is pushed, so a burst of changes sends it once. */
const INDEX_PUSH_DELAY_MS = 2000;

/**
 * Writes one capture through the normal add path: a paper the library already holds (same DOI, arXiv id or title) gets the
 * PDF when it has none, any other is imported with its tags and note. Acked only once written; a failure leaves it in the
 * extension's inbox for the next handshake.
 */
async function importCapture(ctx: HostContext, port: ExtensionPort, item: InboxItem): Promise<void> {
  const { metadata } = item;
  try {
    const pdf = item.pdf ? decodeBase64(item.pdf) : undefined;
    const existing = findInLibrary(ctx.snapshots.current().papers, { doi: metadata.doi, url: metadata.url, title: metadata.title, year: metadata.year });
    if (existing) {
      if (pdf) await attachPdfToPaper(ctx.mutations, existing.id, pdf, { version: item.pdfVersion });
    } else {
      const folder = isUnderDir(item.folder, PAPERS_DIR, "/") ? item.folder : PAPERS_DIR;
      const paper = await ctx.mutations.importPaper(folder, {
        metadata, pdf, pdfVersion: item.pdfVersion,
        extra: item.tags?.length ? { tags: item.tags } : {},
        log: { message: "Paper captured", context: { via: "extension", capture: item.id } },
      });
      if (item.note) await ctx.notes.addItem(paper.id, { body: item.note });
    }
    await ctx.snapshots.refresh();
    port.ack([item.id]);
    ctx.notice("ok", existing ? `"${metadata.title}" is already in your sources` : `Added "${metadata.title}"`);
  } catch (err) {
    void ctx.log.error("libraryUi", err, { action: "importCapture", capture: item.id });
    ctx.notice("error", `Could not add "${metadata.title}" — ${formatError(err)}`);
  }
}

/** The whole library as the extension's index: hashed identity keys per paper, trashed papers left out. */
async function buildSiteIndex(papers: readonly PaperRecord[], pdfDirs: ReadonlySet<string>, version: number): Promise<SiteIndex> {
  const kept = papers.filter((p) => !p.trashedAt);
  return {
    v: 1,
    version,
    papers: await Promise.all(kept.map(async (p) => ({
      id: p.id, path: p.path, pdf: pdfDirs.has(p.path),
      keys: await deriveIndexKeys({ doi: p.doi, arxivId: arxivIdOfRecord(p), url: p.url, title: p.title }),
    }))),
  };
}

export interface ExtensionCaptures {
  /** The library changed: the index is pushed again after a pause. */
  libraryChanged(): void;
  stop(): void;
}

/**
 * On the site: imports the captures the extension hands over (one at a time, after the first load) and keeps the extension's
 * index current, pushed on open and after each library change. Off the site it does nothing.
 */
export function connectExtensionCaptures(ctx: HostContext, loaded: () => Promise<void>, port: ExtensionPort = getExtensionPort()): ExtensionCaptures {
  if (!runsOnSite()) return { libraryChanged: () => undefined, stop: () => undefined };
  let queue = Promise.resolve();
  const unsubscribe = port.onCapture((item) => {
    queue = queue.then(loaded).then(() => importCapture(ctx, port, item));
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const push = async (): Promise<void> => {
    await loaded();
    const snapshot = ctx.snapshots.current();
    port.pushIndex(await buildSiteIndex(snapshot.papers, new Set(snapshot.pdfDirs), Date.now()));
  };
  const schedule = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void push().catch((err: unknown) => ctx.log.error("libraryUi", err, { action: "pushIndex" }));
    }, INDEX_PUSH_DELAY_MS);
  };
  schedule();
  return {
    libraryChanged: schedule,
    stop: () => { unsubscribe(); if (timer) clearTimeout(timer); },
  };
}

// ---- File tray

export interface PaperFileHandlers {
  list(id: string): Promise<void>;
  describe(id: string, name: string, description: string): Promise<void>;
  open(id: string, name: string): Promise<void>;
  copyPath(id: string, name: string): Promise<void>;
  /** Opens the stored text of a source that is not a paper; `file` names one file of a dataset. */
  openSource(id: string, file?: string): Promise<void>;
}

// File messages name one direct entry of the paper folder, so a name that leaves it is refused.
function isEntryName(name: string): boolean {
  return name !== "" && name !== "." && name !== ".." && !name.includes("/");
}

/** The paper and entry a file message names, or undefined after telling the user and logging why. */
function resolveEntry(ctx: HostContext, id: string, name: string, action: string): PaperRecord | undefined {
  const [paper] = ctx.papers([id]);
  if (paper && isEntryName(name)) return paper;
  void ctx.log.log("WARN", "libraryUi", "File message refused", { action, id, name, knownPaper: !!paper });
  ctx.notice("error", paper ? `"${name}" is not a file of this source.` : "That source is no longer in the library.");
  return undefined;
}

async function listFiles(ctx: HostContext, id: string): Promise<void> {
  const [paper] = ctx.papers([id]);
  if (!paper) {
    void ctx.log.log("WARN", "libraryUi", "File listing asked for an unknown paper", { id });
    ctx.endpoint.post({ type: "files", id, state: { status: "failed", message: "That source is no longer in the library." } });
    return;
  }
  ctx.endpoint.post({ type: "files", id, state: await ctx.mutations.listFiles(paper) });
}

async function describeFile(ctx: HostContext, id: string, name: string, description: string): Promise<void> {
  const paper = resolveEntry(ctx, id, name, "describe");
  if (!paper) return;
  try {
    const written = await ctx.mutations.describeFile({ id: paper.id, path: paper.path }, name, description);
    if (!written) throw new Error(`no paper in ${paper.path}`);
  } catch (err) {
    void ctx.log.error("libraryUi", err, { action: "describeFile", id, name });
    ctx.notice("error", `Could not save the description — ${formatError(err)}`);
    return;
  }
  await ctx.snapshots.refresh();
  await listFiles(ctx, id);
}

async function openFile(ctx: HostContext, fs: LibraryFileSystem, openPdf: (id: string) => Promise<void>, id: string, name: string): Promise<void> {
  const paper = resolveEntry(ctx, id, name, "open");
  if (!paper) return;
  if (name === PDF_FILE) { await openPdf(id); return; }
  const path = `${paper.path}/${name}`;
  const bytes = (await fs.stat(path)) ? await fs.readFile(path) : undefined;
  if (!bytes) {
    void ctx.log.log("WARN", "libraryUi", "File to open is missing", { id, name });
    ctx.notice("error", `"${name}" is no longer in this source's folder.`);
    return;
  }
  await openBytes(bytes, name);
}

const SHOWN_AS: Readonly<Record<string, string>> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
};

/**
 * The type a file of the library opens with. INVARIANT: never a type that runs: a blob has this page's origin, so a stored page.html
 * or an SVG shown as itself, or guessed by the browser, would run its scripts with the page's rights. Those open as plain text.
 */
function deriveOpenType(name: string, bytes: Uint8Array): string {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  return SHOWN_AS[extension] ?? (isBinaryContent(bytes) ? "application/octet-stream" : "text/plain;charset=utf-8");
}

async function openBytes(bytes: Uint8Array, name: string): Promise<void> {
  // PLATFORM: the blob URL lives as long as this page, which the new tab needs while it loads.
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: deriveOpenType(name, bytes) }));
  if (runsOnSite()) window.open(url, "_blank");
  else await bx.tabs.create({ url });
}

// The stored text of each kind, in the order it is looked for; a repo's files are only in a checkout, which the browser has no way to make.
const STORED_TEXT: Partial<Record<SourceKind, readonly string[]>> = {
  web: ["page.md", "page.txt"], transcript: ["transcript.md", "transcript.txt", "transcript.jsonl", "transcript.json"],
};

function listStoredFiles(item: PaperRecord, file: string | undefined): readonly string[] {
  const { source } = item;
  if (source?.kind !== "dataset") return file === undefined ? STORED_TEXT[deriveSourceKind(item)] ?? [] : [];
  // Only files the item declares, whatever else its folder holds.
  const stored = source.files.filter((entry) => entry.stored).map((entry) => entry.path);
  return file === undefined ? (stored.length === 1 ? stored : []) : stored.filter((path) => path === file);
}

/** Opens what the library keeps of a source as text in a new tab, or a talk's link. */
async function openSource(ctx: HostContext, fs: LibraryFileSystem, id: string, file: string | undefined): Promise<void> {
  const [item] = ctx.papers([id]);
  if (!item) return;
  if (item.source?.kind === "talk" && item.source.url) {
    if (runsOnSite()) window.open(item.source.url, "_blank", "noopener");
    else await bx.tabs.create({ url: item.source.url });
    return;
  }
  for (const name of listStoredFiles(item, file)) {
    const path = `${item.path}/${name}`;
    const bytes = checkRelativePath(name) === undefined && (await fs.stat(path)) ? await fs.readFile(path) : undefined;
    if (bytes) { await openBytes(bytes, name); return; }
  }
  ctx.notice("info", item.source?.kind === "dataset" && file === undefined ? "Open a file from the list in the details of this dataset." : "The library has no stored text of this source.");
}

/** `openPdf` is the reader route paper.pdf takes, the same one the paper's Open uses. */
export function createPaperFileHandlers(ctx: HostContext, openPdf: (id: string) => Promise<void>): PaperFileHandlers {
  const fs = createLibraryFileSystem();
  return {
    list: (id) => listFiles(ctx, id),
    describe: (id, name, description) => describeFile(ctx, id, name, description),
    open: (id, name) => openFile(ctx, fs, openPdf, id, name),
    openSource: (id, file) => openSource(ctx, fs, id, file),
    async copyPath(id, name) {
      const paper = resolveEntry(ctx, id, name, "copyPath");
      if (paper) await writeClipboard(ctx, `${paper.path}/${name}`);
    },
  };
}

// ---- PDF

/** Local PDFs above this size are refused, matching the fetch layer's cap. */
const MAX_PDF_BYTES = 120 * 1024 * 1024;

export interface PdfHandlers {
  open(id: string): Promise<void>;
  /** `replace` looks for a better version of the paper's preprint or accepted PDF and replaces it. */
  find(id: string, replace: boolean): Promise<void>;
  /** Opens the file picker synchronously, so it must be called inside the user's click. */
  attach(id: string): void;
  /** Opens the sign-in or bot-check page in a tab the background watches for the PDF. */
  openForPdf(id: string, access: PdfAccess): Promise<void>;
  /** Opens the request email to the paper's authors, or its article page when no address is found. */
  askAuthor(id: string): Promise<void>;
}

const ASK_AUTHOR_NOTICE: Record<CopyRequestReply["opened"], [kind: "ok" | "info" | "error", text: string]> = {
  mail: ["ok", "The request email is open in your mail client."],
  article: ["info", "No author address was found, so the article page is open. Look for a contact there."],
  none: ["error", "No author address or article page is known for this paper."],
};

async function ingestLocalPdf(ctx: HostContext, id: string, file: File): Promise<void> {
  if (file.size > MAX_PDF_BYTES) { ctx.notice("error", "That file is larger than 120 MB."); return; }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isPdfBytes(bytes)) { ctx.notice("error", "That file does not look like a PDF."); return; }
  // attachPdfToPaper re-reads the record's current path, so a move during the pick cannot orphan the file, and it
  // refuses to overwrite a PDF that arrived meanwhile.
  const { written } = await attachPdfToPaper(ctx.mutations, id, bytes);
  await ctx.snapshots.refresh();
  if (!written) { ctx.notice("info", "This paper already has a PDF."); return; }
  ctx.notice("ok", "PDF attached");
}

async function reportFind(ctx: HostContext, id: string, result: AttachPdfReply, replace: boolean): Promise<void> {
  if (replace) {
    if (result.attached) await ctx.snapshots.refresh();
    if (result.attached) ctx.notice("ok", `PDF replaced with a better version (via ${formatPdfSourceLabel(result.source)})`);
    else ctx.notice("info", "No published version found. The PDF you have stays.");
    return;
  }
  if (result.attached || result.alreadyHadPdf) {
    await ctx.snapshots.refresh();
    if (result.attached) ctx.notice("ok", `PDF attached (via ${formatPdfSourceLabel(result.source)})`);
    else ctx.notice("info", "This paper already has a PDF.");
    return;
  }
  ctx.endpoint.post({ type: "pdf.findResult", id, miss: result.miss ?? { tried: 0, sources: [], blocked: false, needsLogin: false } });
}

async function openPdf(ctx: HostContext, fs: LibraryFileSystem, openPaper: (id: string) => Promise<void>, id: string): Promise<void> {
  const paper = ctx.papers([id])[0];
  if (!paper) return;
  // A key can exist with zero or corrupt bytes, so the header is checked before the reader opens.
  const pdfPath = `${paper.path}/${PDF_FILE}`;
  const bytes = (await fs.stat(pdfPath)) ? await fs.readFile(pdfPath).catch(() => undefined) : undefined;
  if (!bytes || !isPdfBytes(bytes)) { ctx.endpoint.post({ type: "pdf.missing", id }); return; }
  await openPaper(paper.id);
}

async function findPdfOnline(ctx: HostContext, searching: Set<string>, id: string, replace: boolean): Promise<void> {
  if (searching.has(id) || ctx.papers([id]).length === 0) return;
  if (!requireExtension(ctx, "Finding a PDF online")) return;
  searching.add(id);
  ctx.endpoint.post({ type: "pdf.busy", id, busy: true });
  ctx.endpoint.post({ type: "progress", key: `find:${id}`, text: replace ? "Looking for the published version…" : "Looking for the PDF…" });
  let result: AttachPdfReply;
  try {
    result = await getExtensionPort().request<AttachPdfReply>(replace ? { type: "paper.findPdf", id, replace } : { type: "paper.findPdf", id });
  } finally {
    searching.delete(id);
    ctx.endpoint.post({ type: "progress", key: `find:${id}`, text: null });
    ctx.endpoint.post({ type: "pdf.busy", id, busy: false });
  }
  await reportFind(ctx, id, result, replace);
}

/** Opens the browser's file chooser (needs a click); resolves undefined when the person closes it without a file. */
function pickFile(accept: string): Promise<File | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => resolve(input.files?.[0]));
    input.addEventListener("cancel", () => resolve(undefined));
    input.click();
  });
}

/** Opens the browser's folder chooser for reading (Chromium only); resolves undefined when the person closes it. */
async function pickFolder(): Promise<DirectoryHandleLike | undefined> {
  try {
    return (await window.showDirectoryPicker!({ mode: "read" })) as unknown as DirectoryHandleLike;
  } catch (err) {
    if ((err as { name?: unknown }).name === "AbortError") return undefined;
    throw err;
  }
}

function pickLocalPdf(ctx: HostContext, id: string): void {
  void pickFile(".pdf,application/pdf").then((file) => (file ? ingestLocalPdf(ctx, id, file) : undefined)).catch((err: unknown) => ctx.notice("error", formatError(err)));
}

const SOURCE_CHOICES = { folder: "Choose a folder", file: "Choose a file" } as const;

/** What Import library… reads and writes through: the page's library files, its cached papers and the browser's pickers and download. */
export function createMigrationDeps(ctx: HostContext): BrowserMigrationDeps {
  const log = ctx.log;
  // Built on first use: attaching the host does not open library storage until an import or export runs.
  let mutations: ReturnType<typeof createLibraryMutationContext> | undefined;
  let sidecar: PaperSidecarStore | undefined;
  return {
    get mutations() { return (mutations ??= createLibraryMutationContext(log)); },
    get sidecar() { return (sidecar ??= new PaperSidecarStore(createSidecarPort(createLibraryFileSystem()), { logger: log })); },
    listPapers: async () => ctx.snapshots.current().papers,
    takenIds: () => ctx.snapshots.current().papers.map((paper) => paper.id),
    post: (message) => ctx.endpoint.post(message),
    notice: ctx.notice,
    canPickFolder,
    chooseSourceKind: (choices) => pickQuickEntry(choices.map((value) => ({ label: SOURCE_CHOICES[value], value })), { title: "Import library" }),
    pickFolder,
    pickFile,
    download: downloadBytes,
    // The imported papers are on disk; the cached records the library lists are rebuilt from the files.
    reload: async () => { await refreshFromFiles(log); await ctx.snapshots.reload(); },
  };
}

/** `openPaper` shows a paper whose PDF checked out; it defaults to the reader page in its own browser tab. */
export function createPdfHandlers(ctx: HostContext, openPaper: (id: string) => Promise<void> = (id) => openReader(id)): PdfHandlers {
  const fs = createLibraryFileSystem();
  const searching = new Set<string>();
  return {
    open: (id) => openPdf(ctx, fs, openPaper, id),
    find: (id, replace) => findPdfOnline(ctx, searching, id, replace),
    attach: (id) => pickLocalPdf(ctx, id),
    // The extension no longer opens the publisher's page and watches it, so the person gets the PDF there and attaches it here.
    async openForPdf(_id, access) {
      const step = access.kind === "login" ? "sign in" : "pass the check";
      ctx.notice("info", `Open the paper's page, ${step} there, then attach the PDF you download with Attach PDF.`);
    },
    async askAuthor(id) {
      if (!requireExtension(ctx, "Asking the author")) return;
      ctx.endpoint.post({ type: "progress", key: `author:${id}`, text: "Looking for the author's address…" });
      try {
        const { opened, needsSiteAccess } = await getExtensionPort().request<CopyRequestReply>({ type: "paper.askAuthor", id });
        // The page explains and offers Allow, which asks the author again once the access is given.
        if (needsSiteAccess) {
          ctx.endpoint.post({ type: "author.needsSiteAccess", id });
          return;
        }
        if (opened === "mail") await ctx.snapshots.refresh();
        ctx.notice(...ASK_AUTHOR_NOTICE[opened]);
      } finally {
        ctx.endpoint.post({ type: "progress", key: `author:${id}`, text: null });
      }
    },
  };
}
