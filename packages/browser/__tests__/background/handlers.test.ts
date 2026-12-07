/** "Find Published Version" in the background: replaces a preprint's PDF with a better copy, or reports a miss. */
import type { ILogger, PaperRecord } from "@labshelf/core";

let mockRecords: PaperRecord[] = [];
const mockFindPdf = jest.fn();
const mockDraftFromRecord = jest.fn();
const mockAttach = jest.fn(async () => ({ record: {}, written: true }));
const mockPublishedDoiOf = jest.fn();
const mockBroadcast = jest.fn();
const mockHasSiteAccess = jest.fn();
const mockCreateTab = jest.fn(async (_props: unknown) => ({ id: 9 }));
const mockReadTabDraft = jest.fn();
const mockRefreshPdfSearch = jest.fn();

jest.mock("../../src/platform", () => ({
  bx: { tabs: { create: (props: unknown) => mockCreateTab(props), get: async () => ({ url: "https://x.org/a" }) } },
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
  normalizeFolder: (folder?: string) => folder ?? "papers",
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

import { answerCaptureFindPdf, answerFetch, answerFindBetterPdf, answerLibraryOpen } from "../../src/background/handlers";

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

describe("answerFetch", () => {
  const okResponse = (url: string, body = "hello") =>
    Object.assign(new Response(body, { status: 200, headers: { "content-type": "text/xml" } }), {}) as Response & { url: string };
  const fetchFn = jest.fn(async (input: string) => {
    const res = okResponse(input);
    Object.defineProperty(res, "url", { value: input });
    return res;
  });

  beforeEach(() => fetchFn.mockClear());

  it.each([
    "https://export.arxiv.org/api/query?id_list=2101.00001",
    "https://dblp.org/search/publ/api?q=x",
    "https://pmc.ncbi.nlm.nih.gov/articles/PMC1/",
    "https://pmc-oa-opendata.s3.amazonaws.com/oa_comm/x.pdf",
  ])("8.1c answers a GET to the listed host %s with its status, type and base64 body", async (url) => {
    const reply = await answerFetch({ type: "fetch", url }, fetchFn as unknown as typeof fetch);
    expect(reply).toEqual({ ok: true, status: 200, url, contentType: "text/xml", body: btoa("hello") });
    expect(fetchFn).toHaveBeenCalledWith(url, expect.objectContaining({ method: "GET", credentials: "omit" }));
  });

  it("8.1c answers an explicit GET", async () => {
    await expect(answerFetch({ type: "fetch", url: "https://dblp.org/x", method: "GET" }, fetchFn as unknown as typeof fetch)).resolves.toMatchObject({ ok: true });
  });

  it.each([
    ["another host", "https://example.org/x"],
    ["a subdomain of a listed host", "https://evil.dblp.org/x"],
    ["a host that ends like a listed one", "https://notdblp.org/x"],
    ["plain http", "http://dblp.org/x"],
    ["a port", "https://dblp.org:8443/x"],
    ["credentials in the URL", "https://user:pw@dblp.org/x"],
    ["not a URL", "dblp.org/x"],
  ])("8.1c refuses %s without fetching", async (_what, url) => {
    await expect(answerFetch({ type: "fetch", url }, fetchFn as unknown as typeof fetch)).rejects.toThrow(/not allowed/i);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each(["POST", "PUT", "DELETE", "HEAD", "get"])("8.1c refuses method %s without fetching", async (method) => {
    await expect(answerFetch({ type: "fetch", url: "https://dblp.org/x", method }, fetchFn as unknown as typeof fetch)).rejects.toThrow(/not allowed/i);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("8.1c refuses a response that was redirected off the list", async () => {
    const redirected = jest.fn(async () => {
      const res = okResponse("https://example.org/landing");
      Object.defineProperty(res, "url", { value: "https://example.org/landing" });
      return res;
    });
    await expect(answerFetch({ type: "fetch", url: "https://dblp.org/x" }, redirected as unknown as typeof fetch)).rejects.toThrow(/not allowed/i);
  });
});

describe("answerLibraryOpen", () => {
  it("8.1c opens the app on the site, not an extension page", async () => {
    await expect(answerLibraryOpen({ type: "library.open" })).resolves.toEqual({ opened: true });
    expect(mockCreateTab).toHaveBeenCalledWith({ url: "https://labshelf.org/app/#/papers" });
  });

  it("8.1c names the paper and the folder in the app URL", async () => {
    await answerLibraryOpen({ type: "library.open", folder: "papers/ml", paperId: "p 1" });
    const { url } = mockCreateTab.mock.calls[0]![0] as { url: string };
    expect(url.startsWith("https://labshelf.org/app/?paper=p%201#/papers/ml")).toBe(true);
  });
});

describe("removed app-page handlers", () => {
  it("8.1c are no longer exported", async () => {
    const handlers = (await import("../../src/background/handlers")) as Record<string, unknown>;
    for (const name of ["answerListTabs", "answerCaptureTab", "answerOpenForPdf", "answerOpenSiteAccessSettings"]) {
      expect(handlers[name]).toBeUndefined();
    }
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
