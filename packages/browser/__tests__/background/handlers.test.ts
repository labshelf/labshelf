/** "Find Published Version" in the background: replaces a preprint's PDF with a better copy, or reports a miss. */
import type { ILogger, PaperRecord } from "@labshelf/core";

let mockRecords: PaperRecord[] = [];
const mockFindPdf = jest.fn();
const mockDraftFromRecord = jest.fn();
const mockAttach = jest.fn(async () => ({ record: {}, written: true }));
const mockPublishedDoiOf = jest.fn();
const mockBroadcast = jest.fn();
const mockHasSiteAccess = jest.fn();
const mockQueryTabs = jest.fn();
const mockReadTabDraft = jest.fn();
const mockRefreshPdfSearch = jest.fn();

jest.mock("../../src/platform", () => ({
  bx: { tabs: { query: (q: unknown) => mockQueryTabs(q), get: async () => ({ url: "https://x.org/a" }) } },
  readSettings: async () => ({ contactEmail: "me@uni.edu" }),
  hasSiteAccess: () => mockHasSiteAccess(),
}));
jest.mock("../../src/storage", () => ({
  listCachedPaperRecords: async () => mockRecords, buildFolderTree: () => [], pdfDirs: () => new Set(),
}));
jest.mock("../../src/capture/index", () => ({
  attachPdfToPaper: (...a: unknown[]) => (mockAttach as (...x: unknown[]) => unknown)(...a),
  createDraftFromPaper: (...a: unknown[]) => mockDraftFromRecord(...a),
  findPdf: (...a: unknown[]) => mockFindPdf(...a),
  normalizeFolder: (f: string) => f,
  derivePdfMiss: () => ({ reason: "miss-summary" }),
  refreshPdfSearch: (...a: unknown[]) => mockRefreshPdfSearch(...a),
}));
jest.mock("../../src/background/drafts", () => ({
  removePaperDrafts: jest.fn(),
  readTabDraft: (...a: unknown[]) => mockReadTabDraft(...a),
}));
jest.mock("../../src/background/broadcast", () => ({ sendLibraryChanged: (...a: unknown[]) => mockBroadcast(...a) }));
jest.mock("@labshelf/core", () => ({
  ...jest.requireActual("@labshelf/core"),
  findPublishedDoi: (...a: unknown[]) => mockPublishedDoiOf(...a),
}));

import { answerCaptureFindPdf, answerFindBetterPdf, answerListTabs } from "../../src/background/handlers";

const log: ILogger = { log: async () => undefined, error: async () => undefined };
const mutations = {} as never;

const record = (over: Partial<PaperRecord> = {}): PaperRecord =>
  ({ id: "p1", title: "Deep", citeKey: "p1", path: "papers/p1", status: "unread", pdfVersion: "preprint", ...over });
const bytes = new Uint8Array([1, 2, 3]);

function draft() {
  return { ids: { arxivId: "2101.00001" }, metadata: { title: "Deep" }, pdfAttempts: [] as unknown[], betterThan: undefined as unknown };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRecords = [record()];
  mockPublishedDoiOf.mockResolvedValue(undefined);
  mockHasSiteAccess.mockResolvedValue(true);
});

describe("answerListTabs", () => {
  it("lists the current window's web tabs when the all-sites grant is held", async () => {
    mockQueryTabs.mockResolvedValue([
      { id: 1, title: "Paper", url: "https://x.org/a" },
      { id: 2, title: "Settings", url: "chrome://settings" },
    ]);
    await expect(answerListTabs(log)).resolves.toEqual([{ id: 1, title: "Paper", url: "https://x.org/a" }]);
    expect(mockQueryTabs).toHaveBeenCalledWith({ currentWindow: true });
  });

  it("lists nothing, without asking for the tabs, when the grant is missing, saying so once in the log", async () => {
    mockHasSiteAccess.mockResolvedValue(false);
    const logged = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };
    await expect(answerListTabs(logged)).resolves.toEqual([]);
    expect(mockQueryTabs).not.toHaveBeenCalled();
    expect(logged.log).toHaveBeenCalledTimes(1);
    expect(logged.log).toHaveBeenCalledWith("INFO", "background", expect.stringContaining("no site access"));
  });
});

describe("answerFindBetterPdf", () => {
  it("replaces the file with the found version and says so", async () => {
    const d = draft();
    mockDraftFromRecord.mockResolvedValue(d);
    mockFindPdf.mockResolvedValue({ bytes, version: "published", source: "unpaywall", url: "https://x/a.pdf" });

    const result = await answerFindBetterPdf(log, mutations, "p1");

    expect(result).toEqual({ id: "p1", attached: true, replaced: true, source: "unpaywall" });
    expect(mockAttach).toHaveBeenCalledWith(mutations, "p1", bytes, { version: "published", replace: true });
    expect(mockBroadcast).toHaveBeenCalledWith("attach", "p1");
  });

  it("searches for versions that outrank the record's and uses the published DOI the preprint names", async () => {
    const d = draft();
    mockDraftFromRecord.mockResolvedValue(d);
    mockPublishedDoiOf.mockResolvedValue("10.9/journal");
    mockFindPdf.mockResolvedValue(undefined);
    mockRecords = [record({ pdfVersion: "accepted" })];

    await answerFindBetterPdf(log, mutations, "p1");

    expect(mockPublishedDoiOf).toHaveBeenCalledWith(expect.objectContaining({ contactEmail: "me@uni.edu" }), { arxivId: "2101.00001", doi: undefined });
    expect(mockFindPdf).toHaveBeenCalledWith(log, expect.objectContaining({ ids: { arxivId: "2101.00001", doi: "10.9/journal" }, betterThan: "accepted" }));
  });

  it("keeps the PDF and returns the miss summary when nothing better turns up", async () => {
    mockDraftFromRecord.mockResolvedValue(draft());
    mockFindPdf.mockResolvedValue(undefined);

    const result = await answerFindBetterPdf(log, mutations, "p1");

    expect(result).toEqual({ id: "p1", attached: false, miss: { reason: "miss-summary" } });
    expect(mockAttach).not.toHaveBeenCalled();
  });

  it("throws for a PDF that is already the published version", async () => {
    mockRecords = [record({ pdfVersion: "published" })];
    await expect(answerFindBetterPdf(log, mutations, "p1")).rejects.toThrow("not a preprint");
    expect(mockFindPdf).not.toHaveBeenCalled();
  });

  it("throws for a paper that left the library", async () => {
    mockRecords = [];
    await expect(answerFindBetterPdf(log, mutations, "p1")).rejects.toThrow("no longer in your library");
  });
});

describe("answerCaptureFindPdf after the site access grant", () => {
  const msg = { type: "capture.findPdf", tabId: 7 } as const;
  const stuckDraft = () => ({ needsSiteAccess: true as boolean | undefined, pdfAttempts: [] as unknown[] });

  beforeEach(() => {
    mockRefreshPdfSearch.mockImplementation((d: { needsSiteAccess?: boolean }) => { delete d.needsSiteAccess; });
  });

  it("runs a new search when the draft needed site access and the grant is now held", async () => {
    const d = stuckDraft();
    mockReadTabDraft.mockResolvedValue(d);
    mockHasSiteAccess.mockResolvedValue(true);
    mockFindPdf.mockResolvedValue({ bytes, version: "published", source: "unpaywall", url: "https://x/a.pdf" });

    const reply = await answerCaptureFindPdf(log, msg);

    expect(mockRefreshPdfSearch).toHaveBeenCalledWith(d);
    expect(reply).toEqual({ found: true, source: "unpaywall" });
    expect(reply).not.toHaveProperty("needsSiteAccess");
  });

  it("keeps the cached search while the grant is still missing", async () => {
    mockReadTabDraft.mockResolvedValue(stuckDraft());
    mockHasSiteAccess.mockResolvedValue(false);
    mockFindPdf.mockResolvedValue(undefined);

    const reply = await answerCaptureFindPdf(log, msg);

    expect(mockRefreshPdfSearch).not.toHaveBeenCalled();
    expect(reply).toMatchObject({ found: false, needsSiteAccess: true });
  });

  it("restarts the search once when two calls arrive together", async () => {
    mockReadTabDraft.mockResolvedValue(stuckDraft());
    mockHasSiteAccess.mockResolvedValue(true);
    mockFindPdf.mockResolvedValue(undefined);

    await Promise.all([answerCaptureFindPdf(log, msg), answerCaptureFindPdf(log, msg)]);

    expect(mockRefreshPdfSearch).toHaveBeenCalledTimes(1);
  });
});
