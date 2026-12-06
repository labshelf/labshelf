// Spec site-access-gaps, gaps.a2, gaps.a3, gaps.d and gaps.e: the background routes settings.openSiteAccess from search pages only, searches
// again a cached hit whose miss was for want of site access once the grant exists, says so when the "author" choice sent nothing, and
// registers the Google results script on the live list of Google domains.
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
  normalizeFolder: (folder: string) => folder,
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
jest.mock("../../src/background/searchScripts", () => ({ syncSearchScripts: async () => undefined }));

import "../../src/background/entry";
import { answerCaptureWrite, answerSearchHitWrite } from "../../src/background/handlers";

const log: ILogger = { log: async () => undefined, error: async () => undefined };
const mutations = {} as never;
const OPTIONS_PAPERS = "chrome-extension://labshelf-id/options/index.html#papers";

beforeEach(() => {
  mockCreateTab.mockClear();
  mockUpdateTab.mockClear();
  mockRefreshPdfSearch.mockReset();
  mockHasSiteAccess.mockReset();
  mockReadHitDraft.mockReset();
  mockReadTabDraft.mockReset();
  mockWriteOrAsk.mockReset();
});

describe("settings.openSiteAccess", () => {
  const send = (url: string | undefined) => mockListeners[0]!({ type: "settings.openSiteAccess" }, { ...(url ? { url } : {}), tab: { id: 7 } });

  it("gaps.a2 is allowed from a Scholar results page and replies opened", async () => {
    await expect(send("https://scholar.google.com/scholar?q=x")).resolves.toEqual({ ok: true, data: { opened: true } });
  });

  it("gaps.a2 creates one tab at the options page, category papers", async () => {
    await send("https://scholar.google.com/scholar?q=x");
    expect(mockCreateTab).toHaveBeenCalledTimes(1);
    expect(mockCreateTab).toHaveBeenCalledWith({ url: OPTIONS_PAPERS });
  });

  it("gaps.a2 is allowed from a Google results page", async () => {
    await expect(send("https://www.google.com/search?q=x")).resolves.toEqual({ ok: true, data: { opened: true } });
    expect(mockCreateTab).toHaveBeenCalledWith({ url: OPTIONS_PAPERS });
  });

  it("gaps.a2 is refused from another web page, opening no tab", async () => {
    const reply = (await send("https://example.org/page")) as { ok: boolean; error?: string };
    expect(reply.ok).toBe(false);
    expect(reply.error).toEqual(expect.any(String));
    expect(mockCreateTab).not.toHaveBeenCalled();
  });

  it("gaps.a2 is refused from a sender with no address, opening no tab", async () => {
    expect(((await send(undefined)) as { ok: boolean }).ok).toBe(false);
    expect(mockCreateTab).not.toHaveBeenCalled();
  });
});

describe("answerOpenSiteAccessSettings", () => {
  it("gaps.a2 opens the options page at #papers and replies opened", async () => {
    const handlers = jest.requireActual("../../src/background/handlers") as { answerOpenSiteAccessSettings(): Promise<{ opened: true }> };
    await expect(handlers.answerOpenSiteAccessSettings()).resolves.toEqual({ opened: true });
    expect(mockCreateTab).toHaveBeenCalledWith({ url: OPTIONS_PAPERS });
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

describe("googleResultsMatches", () => {
  const matches = (): string[] => (jest.requireActual("../../src/background/searchScripts") as { googleResultsMatches(): string[] }).googleResultsMatches();

  it("gaps.e has no pattern for google.vg, which Google no longer lists", () => {
    expect(matches().filter((m) => /\.google\.vg\//.test(m))).toEqual([]);
  });

  it("gaps.e has no pattern for google.com, which the static manifest entry covers", () => {
    expect(matches().filter((m) => /\.google\.com\//.test(m))).toEqual([]);
  });

  it("gaps.e has the Scholar and Search patterns of Brazil and the United Kingdom", () => {
    expect(matches()).toEqual(expect.arrayContaining([
      "https://scholar.google.com.br/scholar*",
      "https://www.google.co.uk/search*",
    ]));
  });

  it("gaps.e has 2 patterns per domain of the live list checked on 2026-12-06 (372)", () => {
    expect(matches()).toHaveLength(372);
  });
});
