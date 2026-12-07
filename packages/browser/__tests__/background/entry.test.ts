// Spec 8.1 (website-app): the router drops the app-page messages and takes 'fetch' from the app. Spec site-access-gaps, gaps.a3 and gaps.d: it searches
// again a cached hit whose miss was for want of site access once the grant exists, and says so when the "author" choice sent nothing.
import type { ILogger } from "@labshelf/core";

type MessageListener = (message: unknown, sender: { url?: string; tab?: { id?: number } }) => Promise<unknown>;
const mockListeners: MessageListener[] = [];
const mockCreateTab = jest.fn(async (_props: unknown) => ({ id: 99 }));
const mockUpdateTab = jest.fn(async (..._args: unknown[]) => ({}));
const mockHasSiteAccess = jest.fn();
const mockReadHitDraft = jest.fn();
const mockReadTabDraft = jest.fn();
const mockRefreshPdfSearch = jest.fn();
const mockWriteOrAsk = jest.fn();
const noop = (): void => undefined;
const noEvent = { addListener: noop, removeListener: noop };

jest.mock("../../src/platform", () => ({
  bx: {
    runtime: {
      getURL: (path: string) => `chrome-extension://labshelf-id/${path}`,
      onMessage: { addListener: (listener: MessageListener) => { mockListeners.push(listener); } },
      onInstalled: noEvent,
      onStartup: noEvent,
    },
    tabs: {
      create: (props: unknown) => mockCreateTab(props),
      update: (...args: unknown[]) => mockUpdateTab(...args),
      get: async () => ({ url: "https://publisher.example/article" }),
      query: async () => [],
      onUpdated: noEvent,
      onRemoved: noEvent,
    },
    downloads: { onChanged: noEvent },
  },
  createBrowserLogger: () => ({ log: async () => undefined, error: async () => undefined }),
  hasSiteAccess: () => mockHasSiteAccess(),
  onSiteAccessChanged: noop,
  readSettings: async () => ({ contactEmail: "me@uni.edu" }),
}));
jest.mock("../../src/storage", () => ({
  createLibraryMutations: () => ({}),
  readLibraryLocation: async () => undefined,
  onPaperRecordsRebuilt: noop,
  onLibraryFilesChanged: noop,
  refreshFromFiles: async () => undefined,
  listCachedPaperRecords: async () => [],
  buildFolderTree: () => [],
  createLibraryFileSystem: () => ({ stat: async () => undefined }),
  createPaperNotesPort: () => ({}),
  listPdfDirs: async () => new Set(),
}));
jest.mock("../../src/capture/index", () => ({
  removeWatch: async () => undefined,
  onTabLoaded: async () => undefined,
  attachPdfToPaper: async () => ({ record: {}, written: true }),
  createDraftFromPaper: jest.fn(),
  findPdf: async () => undefined,
  normalizeFolder: (folder?: string) => folder ?? "papers",
  derivePdfMiss: () => ({ tried: 0, sources: [], blocked: false, needsLogin: false }),
  openAccessTab: async () => undefined,
  refreshExisting: async () => undefined,
  refreshPdfSearch: (...args: unknown[]) => mockRefreshPdfSearch(...args),
  writeOrAsk: (...args: unknown[]) => mockWriteOrAsk(...args),
}));
jest.mock("../../src/background/drafts", () => ({
  readHitDraft: (...args: unknown[]) => mockReadHitDraft(...args),
  readTabDraft: (...args: unknown[]) => mockReadTabDraft(...args),
  removePaperDrafts: noop,
  removeTabDraft: noop,
}));
jest.mock("../../src/background/broadcast", () => ({ sendLibraryChanged: noop }));
jest.mock("../../src/background/offers", () => ({
  answerPdfOfferMessage: async () => undefined,
  isPdfOfferMessage: () => false,
  onDownloadChanged: async () => undefined,
  onPdfTabLoaded: async () => undefined,
  closeTabOffer: async () => undefined,
}));

import "../../src/background/entry";
import { answerCaptureWrite, answerSearchHitWrite } from "../../src/background/handlers";

const log: ILogger = { log: async () => undefined, error: async () => undefined };
const mutations = {} as never;

beforeEach(() => {
  mockCreateTab.mockClear();
  mockUpdateTab.mockClear();
  mockRefreshPdfSearch.mockReset();
  mockHasSiteAccess.mockReset();
  mockReadHitDraft.mockReset();
  mockReadTabDraft.mockReset();
  mockWriteOrAsk.mockReset();
});

describe("the router after the extension shrank to capture", () => {
  const send = (message: unknown, url: string | undefined) => mockListeners[0]!(message, { ...(url ? { url } : {}), tab: { id: 7 } });
  const EXTENSION_PAGE = "chrome-extension://labshelf-id/popup/index.html";

  it.each([
    { type: "capture.tab", tabId: 3 },
    { type: "tabs.list" },
    { type: "paper.openForPdf", id: "p1", access: { url: "https://x.org", kind: "login" } },
    { type: "settings.openSiteAccess" },
  ])("8.1c refuses the removed message $type, opening no tab", async (message) => {
    const reply = (await send(message, EXTENSION_PAGE)) as { ok: boolean; error?: string };
    expect(reply.ok).toBe(false);
    expect(mockCreateTab).not.toHaveBeenCalled();
  });

  it("8.1c answers library.open from a search page with the app on the site", async () => {
    await expect(send({ type: "library.open" }, "https://scholar.google.com/scholar?q=x")).resolves.toEqual({ ok: true, data: { opened: true } });
    expect(mockCreateTab).toHaveBeenCalledWith({ url: "https://labshelf.org/app/#/papers" });
  });

  it("8.1c refuses a fetch to an unlisted host from the app", async () => {
    const reply = (await send({ type: "fetch", url: "https://example.org/x" }, "https://labshelf.org/app/")) as { ok: boolean; error?: string };
    expect(reply).toEqual({ ok: false, error: expect.stringMatching(/not allowed/i) });
  });

  it("8.1c refuses a fetch from a web page that is not the app", async () => {
    const reply = (await send({ type: "fetch", url: "https://dblp.org/x" }, "https://example.org/app/")) as { ok: boolean; error?: string };
    expect(reply).toEqual({ ok: false, error: "Not allowed from this page" });
  });

  it("8.1c refuses a fetch from labshelf.org outside /app/", async () => {
    const reply = (await send({ type: "fetch", url: "https://dblp.org/x" }, "https://labshelf.org/open/")) as { ok: boolean; error?: string };
    expect(reply).toEqual({ ok: false, error: "Not allowed from this page" });
  });
});

/** A cached hit draft of a paper whose PDF search ended for want of site access. */
function staleDraft(over: Record<string, unknown> = {}) {
  return {
    isPaper: true, pdfAttempts: [], metadata: { title: "Deep" }, needsSiteAccess: true,
    existing: { id: "p1", path: "papers/p1", title: "Deep" }, ...over,
  };
}
const hitMessage = { type: "searchHit.save" as const, hit: { key: "k", title: "Deep", authors: [] as string[] }, ifNoPdf: "ask" as const };

describe("searchHit.save on a cached draft that needed site access", () => {
  it("gaps.a3 runs the PDF search again once the grant exists", async () => {
    const draft = staleDraft();
    mockReadHitDraft.mockResolvedValue(draft);
    mockHasSiteAccess.mockResolvedValue(true);
    await answerSearchHitWrite(log, mutations, hitMessage, 7);
    expect(mockRefreshPdfSearch).toHaveBeenCalledTimes(1);
    expect(mockRefreshPdfSearch).toHaveBeenCalledWith(draft);
  });

  it("gaps.a3 leaves the finished search alone while the grant is missing", async () => {
    mockReadHitDraft.mockResolvedValue(staleDraft());
    mockHasSiteAccess.mockResolvedValue(false);
    await answerSearchHitWrite(log, mutations, hitMessage, 7);
    expect(mockRefreshPdfSearch).not.toHaveBeenCalled();
  });

  it("gaps.a3 leaves a draft that did not need site access alone even with the grant", async () => {
    mockReadHitDraft.mockResolvedValue(staleDraft({ needsSiteAccess: undefined }));
    mockHasSiteAccess.mockResolvedValue(true);
    await answerSearchHitWrite(log, mutations, hitMessage, 7);
    expect(mockRefreshPdfSearch).not.toHaveBeenCalled();
  });

  it("gaps.a3 still runs the search again on an explicit retryPdf without the grant", async () => {
    const draft = staleDraft();
    mockReadHitDraft.mockResolvedValue(draft);
    mockHasSiteAccess.mockResolvedValue(false);
    await answerSearchHitWrite(log, mutations, { ...hitMessage, retryPdf: true }, 7);
    expect(mockRefreshPdfSearch).toHaveBeenCalledWith(draft);
  });
});

/** A tab draft of a paper the library already holds, saved without its PDF. */
function savedWithoutPdf() {
  const paper = { id: "p1", path: "papers/p1", title: "Deep" };
  mockReadTabDraft.mockResolvedValue({
    isPaper: true, pdfAttempts: [], metadata: { title: "Deep" }, pageUrl: "https://publisher.example/article", existing: paper,
  });
  mockWriteOrAsk.mockResolvedValue({ kind: "saved", saved: { paper, pdfSource: null } });
}

describe("a save whose author choice sent nothing", () => {
  it("gaps.d capture.save with ifNoPdf author, without the grant, replies saved with needsSiteAccess", async () => {
    savedWithoutPdf();
    mockHasSiteAccess.mockResolvedValue(false);
    const reply = await answerCaptureWrite(log, mutations, { type: "capture.save", tabId: 3, ifNoPdf: "author" });
    expect(reply).toMatchObject({ status: "saved", id: "p1", hasPdf: false, needsSiteAccess: true });
  });

  it("gaps.d opens no tab and navigates none for the request email", async () => {
    savedWithoutPdf();
    mockHasSiteAccess.mockResolvedValue(false);
    await answerCaptureWrite(log, mutations, { type: "capture.save", tabId: 3, ifNoPdf: "author" });
    expect(mockCreateTab).not.toHaveBeenCalled();
    expect(mockUpdateTab).not.toHaveBeenCalled();
  });

  it("gaps.d a searchHit.save of a paper already in the library says it too", async () => {
    mockReadHitDraft.mockResolvedValue({
      isPaper: true, pdfAttempts: [], metadata: { title: "Deep" }, existing: { id: "p1", path: "papers/p1", title: "Deep" },
    });
    mockHasSiteAccess.mockResolvedValue(false);
    const reply = await answerSearchHitWrite(log, mutations, { ...hitMessage, ifNoPdf: "author" }, 7);
    expect(reply).toMatchObject({ status: "saved", alreadyInLibrary: true, needsSiteAccess: true });
    expect(mockCreateTab).not.toHaveBeenCalled();
  });

  it("gaps.d a save with ifNoPdf save carries no needsSiteAccess", async () => {
    savedWithoutPdf();
    mockHasSiteAccess.mockResolvedValue(false);
    const reply = await answerCaptureWrite(log, mutations, { type: "capture.save", tabId: 3, ifNoPdf: "save" });
    expect(reply).toMatchObject({ status: "saved" });
    expect(reply).not.toHaveProperty("needsSiteAccess");
  });
});
