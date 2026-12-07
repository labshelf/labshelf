// Answers the runtime messages the popup, the search page buttons and the site app send: capturing a tab or search hit,
// finding and attaching a PDF, the library folders, lookup, open and remove requests, and the site's no-CORS fetches.
import {
  PAPERS_DIR, PDF_FILE, createFolderHash, deriveParentDir, findInLibrary, findPublishedDoi, isCompanionFetchUrl, isPrePublication,
  type FolderTreeNode, type ILogger, type MissingPdfAction,
} from "@labshelf/core";
import { SITE_ORIGIN } from "@labshelf/core/helper";
import { bx, hasSiteAccess, readSettings } from "../platform";
import type {
  AttachPdfReply, CopyRequestReply, DraftView, FetchMessage, FetchReply, FindPdfReply, FolderOption, FoldersReply, LibraryFindItem,
  LibraryFindReply, LibraryReference, RuntimeMessage, WriteOutcome, WrittenPaperReply,
} from "../platform";
import {
  attachPdfToPaper, createDraftFromPaper, derivePdfMiss, findPdf, normalizeFolder, openAccessTab, refreshExisting,
  refreshPdfSearch, writeOrAsk,
} from "../capture/index";
import type { AccessTabDeps, CaptureDraft, SavedPaper, WriteDecision } from "../capture/index";
import { buildFolderTree, createLibraryFileSystem, listCachedPaperRecords, listPdfDirs } from "../storage";
import type { LibraryMutations } from "../storage";
import { sendLibraryChanged } from "./broadcast";
import { readHitDraft, readTabDraft, removePaperDrafts } from "./drafts";
import { sendCopyRequest, type CopyRequestDeps } from "./copyRequest";
import { createCaptureInbox, createInboxItem, createInboxMutations, createSiteBridgeHost, type SiteBridgeHost } from "./inbox";
import { encodeBase64 } from "../platform/siteIndex";

let siteBridgeHost: SiteBridgeHost | undefined;

/** The background's side of the site bridge: the capture inbox, the app tabs and the site's index, over the extension storage. */
export function getSiteBridgeHost(): SiteBridgeHost {
  siteBridgeHost ??= createSiteBridgeHost({
    inbox: createCaptureInbox(),
    session: bx.storage.session,
    local: bx.storage.local,
    sendToTab: (tabId, message) => bx.tabs.sendMessage(tabId, message),
  });
  return siteBridgeHost;
}

/** The app on the site, which the extension opens where it used to open its own library page. */
const SITE_APP_URL = `${SITE_ORIGIN}/app/`;

// ----- Library references

function createLibraryReference(id: string, path: string, hasPdf: boolean): LibraryReference {
  return { id, path, folder: deriveParentDir(path, "/"), hasPdf };
}

/** Whether `<path>/paper.pdf` exists (one stat; library.lookup uses a bulk scan). */
async function hasPdfFile(path: string): Promise<boolean> {
  return (await createLibraryFileSystem().stat(`${path}/${PDF_FILE}`)) !== undefined;
}

// ----- Access pages

/** What a watched tab needs to attach a PDF: the write and the notice to open library pages. */
export function createAccessTabDeps(log: ILogger, mutations: LibraryMutations): AccessTabDeps {
  return {
    log,
    async attach(paperId, bytes) {
      const { record, written } = await attachPdfToPaper(mutations, paperId, bytes);
      if (written) {
        sendLibraryChanged("attach", paperId, `PDF attached to "${record.title}"`);
      }
      return written;
    },
  };
}

/** A capture saved with "open": opens the access page its PDF search ran into, for the paper it saved. */
async function openAccessAfterCapture(deps: AccessTabDeps, draft: CaptureDraft, paper: { id: string; title: string }): Promise<void> {
  const { access } = derivePdfMiss(draft.pdfAttempts);
  if (access) await openAccessTab(deps, paper, access);
  else void deps.log.log("WARN", "capture", "open asked, but no sign-in or bot check stood in the way", { paperId: paper.id });
}

// ----- Capture

async function tabUrl(tabId: number): Promise<string> {
  const tab = await bx.tabs.get(tabId);
  return tab.url ?? "";
}

/** The library copy the popup marks: the site's index first (the same lookup library.lookup uses), then the extension's own records. */
async function findExisting(d: CaptureDraft): Promise<LibraryReference | undefined> {
  const m = d.metadata;
  const key = "draft";
  const item: LibraryFindItem = { key, ...(m.doi ? { doi: m.doi } : {}), ...(m.title ? { title: m.title } : {}), ...(m.year ? { year: m.year } : {}) };
  const fromSite = (await getSiteBridgeHost().lookup([item]))[key];
  if (fromSite) return fromSite;
  return d.existing ? createLibraryReference(d.existing.id, d.existing.path, await hasPdfFile(d.existing.path)) : undefined;
}

async function draftView(d: CaptureDraft): Promise<DraftView> {
  const m = d.metadata;
  const venue = m.journal ?? m.publisher;
  const existing = await findExisting(d);
  return {
    isPaper: d.isPaper,
    title: m.title ?? "",
    authors: m.authors ?? [],
    ...(m.year ? { year: m.year } : {}),
    ...(venue ? { venue } : {}),
    ...(existing ? { existing } : {}),
  };
}

/** Turns a consent-gated save decision into the reply the surfaces switch on. */
function outcome(draft: CaptureDraft, decision: WriteDecision): WriteOutcome {
  if (decision.kind === "saved") return saved(decision.saved);
  return {
    status: "no-pdf",
    title: draft.metadata.title ?? "Untitled",
    miss: decision.miss,
  };
}

// A capture wrote to IDB; tell open pages.
function saved(result: SavedPaper): WrittenPaperReply {
  const { paper } = result;
  sendLibraryChanged("capture", paper.id);
  return {
    ...createLibraryReference(paper.id, paper.path, result.pdfSource !== null),
    status: "saved",
    title: paper.title,
    pdfSource: result.pdfSource,
  };
}

async function libraryCopy(d: CaptureDraft): Promise<WrittenPaperReply> {
  const paper = d.existing!;
  return {
    ...createLibraryReference(paper.id, paper.path, await hasPdfFile(paper.path)),
    status: "saved",
    title: paper.title,
    pdfSource: null,
    alreadyInLibrary: true,
  };
}

export async function answerCaptureInspect(log: ILogger, msg: Extract<RuntimeMessage, { type: "capture.inspect" }>): Promise<DraftView> {
  const draft = await readTabDraft(log, msg.tabId, await tabUrl(msg.tabId));
  const view = await draftView(draft);
  // Start the PDF search now; also for a library copy that still has no PDF,
  // so the popup can offer to attach what this page yields. The popup asks
  // for the result separately.
  if (draft.isPaper && !view.existing?.hasPdf) void findPdf(log, draft);
  return view;
}

export async function answerCaptureFindPdf(log: ILogger, msg: Extract<RuntimeMessage, { type: "capture.findPdf" }>): Promise<FindPdfReply> {
  const draft = await readTabDraft(log, msg.tabId, await tabUrl(msg.tabId));
  // The cached draft keeps its finished miss; once the user has allowed site access, that miss is stale.
  // Checked again after the await so two concurrent calls restart the search once.
  if (draft.needsSiteAccess && (await hasSiteAccess()) && draft.needsSiteAccess) refreshPdfSearch(draft);
  const pdf = await findPdf(log, draft);
  if (pdf) return { found: true, source: pdf.source };
  return { found: false, ...(draft.needsSiteAccess ? { needsSiteAccess: true } : {}), miss: derivePdfMiss(draft.pdfAttempts, draft.needsSiteAccess) };
}

export async function answerCaptureWrite(
  log: ILogger,
  mutations: LibraryMutations,
  msg: Extract<RuntimeMessage, { type: "capture.save" }>,
): Promise<WriteOutcome> {
  const draft = await readTabDraft(log, msg.tabId, await tabUrl(msg.tabId));
  if (msg.retryPdf) refreshPdfSearch(draft);
  const ifNoPdf = msg.ifNoPdf ?? "ask";
  // The paper goes to the app on the site through the inbox, its note with it.
  const decision = await writeOrAsk(log, createInboxMutations(mutations, getSiteBridgeHost, { note: msg.note?.trim() }), draft, {
    ...(msg.folder ? { folder: msg.folder } : {}),
    ...(msg.tags ? { tags: msg.tags } : {}),
  }, ifNoPdf);
  const reply = outcome(draft, decision);
  return withCopyRequest(reply, await afterSave({ log, mutations }, draft, reply, ifNoPdf, msg.tabId));
}

/**
 * The "open" and "author" choices: the reference is saved (or was already there) without a PDF, so the page in the way
 * or the request email opens. The email opens in the captured tab.
 * @returns the request email's reply of the "author" choice, undefined otherwise
 */
async function afterSave(
  deps: CopyRequestDeps, draft: CaptureDraft, reply: WriteOutcome | WrittenPaperReply, ifNoPdf: MissingPdfAction, tabId: number | undefined,
): Promise<CopyRequestReply | undefined> {
  if (reply.status !== "saved" || reply.hasPdf || !draft.existing) return undefined;
  if (ifNoPdf === "open") await openAccessAfterCapture(createAccessTabDeps(deps.log, deps.mutations), draft, { id: reply.id, title: reply.title });
  if (ifNoPdf === "author") return sendCopyRequest(deps, draft.existing, { tabId, page: draft.page, articleUrl: draft.pageUrl });
  return undefined;
}

/** The save's reply, saying so when its "author" choice sent nothing for want of the all-sites grant. */
function withCopyRequest<R extends WriteOutcome | WrittenPaperReply>(reply: R, copy: CopyRequestReply | undefined): R {
  return copy?.needsSiteAccess ? { ...reply, needsSiteAccess: true } : reply;
}

interface UnlessSaved {
  folder?: string | undefined;
  ifNoPdf?: MissingPdfAction | undefined;
  retryPdf?: boolean | undefined;
  /** The tab the request email opens in. */
  tabId?: number | undefined;
}

// The paper may already be in the library (saved or removed elsewhere since the draft was cached): never write a duplicate.
async function saveUnlessInLibrary(
  log: ILogger,
  mutations: LibraryMutations,
  draft: CaptureDraft,
  request: UnlessSaved,
): Promise<WriteOutcome | WrittenPaperReply> {
  // As in answerCaptureFindPdf: a cached miss for want of site access is stale once the grant exists.
  if (request.retryPdf || (draft.needsSiteAccess && (await hasSiteAccess()) && draft.needsSiteAccess)) refreshPdfSearch(draft);
  await refreshExisting(draft);
  const ifNoPdf = request.ifNoPdf ?? "ask";
  const reply = draft.existing
    ? await libraryCopy(draft)
    : outcome(draft, await writeOrAsk(log, createInboxMutations(mutations, getSiteBridgeHost), draft, request.folder ? { folder: request.folder } : {}, ifNoPdf));
  return withCopyRequest(reply, await afterSave({ log, mutations }, draft, reply, ifNoPdf, request.tabId));
}

export async function answerSearchHitWrite(
  log: ILogger,
  mutations: LibraryMutations,
  msg: Extract<RuntimeMessage, { type: "searchHit.save" }>,
  pageTabId: number | undefined,
): Promise<WriteOutcome | WrittenPaperReply> {
  return saveUnlessInLibrary(log, mutations, await readHitDraft(log, msg.hit), { ...msg, tabId: pageTabId });
}

/**
 * Runs (or reuses) the draft's PDF search and writes what it finds into the paper already saved under `id`.
 * @returns whether paper.pdf was written now, or what the search tried
 */
async function attachFoundPdf(
  log: ILogger,
  mutations: LibraryMutations,
  draft: CaptureDraft,
  id: string,
): Promise<AttachPdfReply> {
  const pdf = await findPdf(log, draft);
  if (!pdf) return { id, attached: false, miss: derivePdfMiss(draft.pdfAttempts, draft.needsSiteAccess) };
  const { written } = await attachPdfToPaper(mutations, id, pdf.bytes, { version: pdf.version });
  if (written) {
    sendLibraryChanged("attach", id);
  }
  return { id, attached: written, ...(written ? { source: pdf.source } : { alreadyHadPdf: true }) };
}

export async function answerCaptureAttachPdf(
  log: ILogger,
  mutations: LibraryMutations,
  msg: Extract<RuntimeMessage, { type: "capture.attachPdf" }>,
): Promise<AttachPdfReply> {
  const draft = await readTabDraft(log, msg.tabId, await tabUrl(msg.tabId));
  // The search already ran at inspect; findPdf returns the memoised result. The PDF goes to the app on the site, whose add
  // path finds the paper by its identifiers and attaches it there.
  const pdf = await findPdf(log, draft);
  const id = draft.existing?.id;
  if (!pdf) return { id: id ?? "", attached: false, miss: derivePdfMiss(draft.pdfAttempts, draft.needsSiteAccess) };
  const item = createInboxItem(draft.existing?.path ?? normalizeFolder(undefined), { ...draft.metadata, title: draft.metadata.title ?? "Untitled" }, pdf.bytes, pdf.version);
  await getSiteBridgeHost().queue(item);
  return { id: id ?? item.id, attached: true, source: pdf.source };
}

// ----- Library

// "Find PDF" for a paper already saved (no tab). One run per id is kept in
// flight so repeated clicks share the search, and paper.pdf is written at the
// record's CURRENT path (attachPdfToPaper re-reads it).
const findingPdf = new Map<string, Promise<AttachPdfReply>>();

function shareInflight(key: string, start: () => Promise<AttachPdfReply>): Promise<AttachPdfReply> {
  const inflight = findingPdf.get(key);
  if (inflight) return inflight;
  const run = start();
  findingPdf.set(key, run);
  void run.catch(() => undefined).finally(() => { if (findingPdf.get(key) === run) findingPdf.delete(key); });
  return run;
}

export function answerFindPdfForPaper(log: ILogger, mutations: LibraryMutations, id: string): Promise<AttachPdfReply> {
  return shareInflight(id, async () => {
    const record = (await listCachedPaperRecords()).find((r) => r.id === id);
    if (!record) throw new Error("This paper is no longer in your library.");
    return attachFoundPdf(log, mutations, await createDraftFromPaper(log, record), id);
  });
}

/**
 * "Find Published Version" on a paper whose PDF is a preprint or accepted manuscript: the search learns the journal
 * DOI when the preprint records one, keeps only copies that outrank the current file, and replaces it with the best.
 */
export function answerFindBetterPdf(log: ILogger, mutations: LibraryMutations, id: string): Promise<AttachPdfReply> {
  return shareInflight(`better:${id}`, async () => {
    const record = (await listCachedPaperRecords()).find((r) => r.id === id);
    if (!record) throw new Error("This paper is no longer in your library.");
    if (!isPrePublication(record.pdfVersion)) throw new Error("This paper's PDF is not a preprint.");
    const draft = await createDraftFromPaper(log, record);
    const doi = await findPublishedDoi(
      { logger: log, contactEmail: (await readSettings()).contactEmail },
      { arxivId: draft.ids.arxivId, doi: draft.ids.doi ?? draft.metadata.doi },
    );
    if (doi) draft.ids = { ...draft.ids, doi };
    draft.betterThan = record.pdfVersion;
    const pdf = await findPdf(log, draft);
    if (!pdf) return { id, attached: false, miss: derivePdfMiss(draft.pdfAttempts, draft.needsSiteAccess) };
    await attachPdfToPaper(mutations, id, pdf.bytes, { version: pdf.version, replace: true });
    void log.log("INFO", "library", "PDF replaced by a better version", { id, from: record.pdfVersion, to: pdf.version ?? null, url: pdf.url, publishedDoi: doi ?? null });
    sendLibraryChanged("attach", id);
    return { id, attached: true, replaced: true, source: pdf.source };
  });
}

export async function answerRemovePaper(
  id: string,
  mutations: LibraryMutations,
  log: ILogger,
): Promise<{ removed: boolean }> {
  const record = (await listCachedPaperRecords()).find((r) => r.id === id);
  if (!record) return { removed: false };
  const { done, failed } = await mutations.trashPapers([{ id: record.id, path: record.path }]);
  if (!done.length) throw new Error(failed[0]?.error ?? "The paper could not be removed.");
  removePaperDrafts(record.id);
  sendLibraryChanged("remove", record.id);
  await log.log("INFO", "background", "paper removed from popup", { id: record.id });
  return { removed: true };
}

export async function answerLibraryFolders(): Promise<FoldersReply> {
  const [tree, settings] = await Promise.all([buildFolderTree(PAPERS_DIR), readSettings()]);
  const folders: FolderOption[] = [{ path: PAPERS_DIR, depth: 0 }];
  const walk = (nodes: FolderTreeNode[], depth: number): void => {
    for (const n of nodes) { folders.push({ path: n.path, depth }); walk(n.children, depth + 1); }
  };
  walk(tree, 1);
  // A remembered folder that was since deleted or renamed falls back to the root.
  const lastFolder = folders.some((f) => f.path === settings.lastFolder) ? settings.lastFolder : PAPERS_DIR;
  return { folders, lastFolder };
}

/** The site's index answers first (the folder library lives there); the extension's own records fill the rest. */
export async function answerLibraryFind(items: LibraryFindItem[]): Promise<LibraryFindReply> {
  const [records, dirs, fromSite] = await Promise.all([listCachedPaperRecords(), listPdfDirs(), getSiteBridgeHost().lookup(items)]);
  const out: LibraryFindReply = { ...fromSite };
  for (const item of items) {
    const hit = out[item.key] ? undefined : findInLibrary(records, item);
    if (hit) out[item.key] = createLibraryReference(hit.id, hit.path, dirs.has(hit.path));
  }
  return out;
}

/** Opens the app on the site (labshelf.org/app/) on a collection, optionally selecting a paper; the extension has no library page. */
export async function answerLibraryOpen(msg: Extract<RuntimeMessage, { type: "library.open" }>): Promise<{ opened: true }> {
  const folder = normalizeFolder(msg.folder);
  const query = msg.paperId ? `?paper=${encodeURIComponent(msg.paperId)}` : "";
  await bx.tabs.create({ url: `${SITE_APP_URL}${query}${createFolderHash(folder)}` });
  return { opened: true };
}

// ----- No-CORS fetch for the site

/** Fetches a URL on core's companion host list (metadata and PDF hosts that send no CORS headers) for the site; https only, GET only, no port and no credentials, and a redirect that lands elsewhere is refused too; any other host, scheme or method is refused before a request is made. */
export async function answerFetch(msg: FetchMessage, fetchFn: typeof fetch = fetch): Promise<FetchReply> {
  const method = msg.method ?? "GET";
  if (method !== "GET") throw new Error(`Fetch not allowed: method ${method}`);
  if (typeof msg.url !== "string" || !isCompanionFetchUrl(msg.url)) throw new Error("Fetch not allowed: host not on the list");
  const response = await fetchFn(msg.url, { method: "GET", credentials: "omit", redirect: "follow" });
  const finalUrl = response.url || msg.url;
  if (!isCompanionFetchUrl(finalUrl)) throw new Error("Fetch not allowed: redirected off the list");
  return {
    ok: response.ok,
    status: response.status,
    url: finalUrl,
    contentType: response.headers.get("content-type"),
    body: encodeBase64(new Uint8Array(await response.arrayBuffer())),
  };
}
