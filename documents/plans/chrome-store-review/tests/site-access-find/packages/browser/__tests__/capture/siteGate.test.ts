/** Without the all-sites grant the PDF find, the saved-paper and search-hit drafts and ask-the-author touch only the fixed API hosts. */
import type { Doi, ILogger, PaperRecord, ResolvedPdf } from "@labshelf/core";

const FIXED_HOSTS = [
  "api.crossref.org", "api.unpaywall.org", "api.openalex.org", "api.semanticscholar.org", "api.datacite.org", "www.ebi.ac.uk",
  "eutils.ncbi.nlm.nih.gov", "www.ncbi.nlm.nih.gov", "dblp.org", "openlibrary.org", "www.googleapis.com", "export.arxiv.org", "arxiv.org",
  "pmc-oa-opendata.s3.amazonaws.com", "api.cloudflare.com", "dash.cloudflare.com", "labshelf.org",
];

// The grant is read from the browser's permissions; the fixed hosts come from the manifest (the single source of that list).
let mockGranted = false;
const mockTabsCreate = jest.fn(async (..._args: unknown[]) => undefined);
const mockTabsUpdate = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock("webextension-polyfill", () => ({
  storage: { local: { get: async () => ({}), set: async () => undefined } },
  permissions: {
    contains: async () => mockGranted,
    request: async () => mockGranted,
    onAdded: { addListener: () => undefined, removeListener: () => undefined },
    onRemoved: { addListener: () => undefined, removeListener: () => undefined },
  },
  runtime: { getManifest: () => ({ host_permissions: FIXED_HOSTS.map((h) => `https://${h}/*`), content_scripts: [] }) },
  tabs: { create: (...a: unknown[]) => mockTabsCreate(...a), update: (...a: unknown[]) => mockTabsUpdate(...a) },
}));
jest.mock("../../src/storage/records", () => ({ ...jest.requireActual("../../src/storage/records"), listCachedPaperRecords: async () => [], writeCachedPaperRecord: async () => undefined }));
const mockSettings = {
  customResolvers: [] as Array<{ name: string; template: string; enabled: boolean }>,
  proxies: [] as Array<{ name: string; template: string; enabled: boolean }>,
  contactEmail: "me@uni.edu", lastFolder: "papers",
  requesterName: "Ada Requester", requesterAffiliation: "Uni", requestLanguage: "en",
};
jest.mock("../../src/platform/settings", () => ({ readSettings: async () => mockSettings, updateSettings: async () => undefined }));
let mockRecords: PaperRecord[] = [];
jest.mock("../../src/storage", () => ({
  ...jest.requireActual("../../src/storage"),
  listCachedPaperRecords: async () => mockRecords,
}));
jest.mock("../../src/background/broadcast", () => ({ sendLibraryChanged: () => undefined }));

import { restrictToFixedHosts } from "../../src/capture/siteGate";
import {
  createDraftFromPaper, createDraftFromSearchHit, derivePdfMiss, findPdf, refreshPdfSearch, writeOrAsk, type CaptureDraft,
} from "../../src/capture/pdfFinding";
import { answerCopyRequest, sendCopyRequest } from "../../src/background/copyRequest";
import type { LibraryMutations } from "../../src/storage";

const log: ILogger = { log: async () => undefined, error: async () => undefined };
const urlOf = (input: unknown): string => (typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url);
const hostOf = (url: string): string => new URL(url).hostname;

const PDF_BYTES = new Uint8Array([...new TextEncoder().encode("%PDF-1.7\n"), ...new Uint8Array(3000).fill(32), ...new TextEncoder().encode("\n%%EOF\n")]);
const ARXIV_URL = "https://arxiv.org/pdf/2101.00001";

const fetched: Array<{ url: string; init: RequestInit | undefined }> = [];
const fakeFetch = jest.fn(async (input: unknown, init?: RequestInit): Promise<Response> => {
  const url = urlOf(input);
  fetched.push({ url, init });
  if (url === ARXIV_URL) return new Response(PDF_BYTES, { status: 200, headers: { "content-type": "application/pdf" } });
  return new Response("<html><body>not found</body></html>", { status: 404, headers: { "content-type": "text/html" } });
});
const fetchedUrls = (): string[] => fetched.map((f) => f.url);

const realFetch = global.fetch;
beforeEach(() => {
  mockGranted = false;
  mockRecords = [];
  mockSettings.customResolvers = [];
  mockSettings.proxies = [];
  fetched.length = 0;
  fakeFetch.mockClear();
  mockTabsCreate.mockClear();
  mockTabsUpdate.mockClear();
  global.fetch = fakeFetch as unknown as typeof fetch;
  // The gate is the one new module every case below relies on, directly or through the flows that use it.
  expect(typeof restrictToFixedHosts(fakeFetch as unknown as typeof fetch)).toBe("function");
  jest.spyOn(console, "info").mockImplementation(() => undefined);
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => { global.fetch = realFetch; });

const PUBLISHER_PDF = "https://www.nature.com/articles/x.pdf";
const publisherDraft = (over: Partial<CaptureDraft> = {}): CaptureDraft => ({
  pageUrl: "https://www.nature.com/articles/x",
  ids: { doi: "10.1038/x" as Doi },
  metadata: { title: "A study of things", authors: ["Ann Lee"], year: 2020 },
  origin: "registry",
  isPaper: true,
  pdfCandidates: [{ url: PUBLISHER_PDF, source: "page" }],
  fetchOpts: {},
  pdfAttempts: [],
  ...over,
});
const arxivDraft = (): CaptureDraft => ({
  pageUrl: "", ids: { arxivId: "2101.00001" }, metadata: { title: "A preprint", authors: ["Ann Lee"], year: 2021 },
  origin: "registry", isPaper: true, pdfCandidates: [], fetchOpts: {}, pdfAttempts: [],
});

describe("restrictToFixedHosts", () => {
  it("find.c rejects a publisher URL with a TypeError naming the origin, without calling the wrapped fetch", async () => {
    const inner = jest.fn(async () => new Response("x"));
    const gated = restrictToFixedHosts(inner as unknown as typeof fetch);

    const err = await gated("https://www.nature.com/x.pdf").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(TypeError);
    expect((err as TypeError).message).toBe("needs site access: https://www.nature.com");
    expect(inner).not.toHaveBeenCalled();
  });

  it("find.c rejects a URL object on a publisher host without calling the wrapped fetch", async () => {
    const inner = jest.fn(async () => new Response("x"));
    const gated = restrictToFixedHosts(inner as unknown as typeof fetch);

    await expect(gated(new URL("https://doi.org/10.1/x"))).rejects.toThrow(TypeError);
    expect(inner).not.toHaveBeenCalled();
  });

  it("find.c passes https://api.crossref.org/works/10.1/x through with the same init and returns the wrapped answer", async () => {
    const answer = new Response("{}");
    const inner = jest.fn(async (_input: unknown, _init?: RequestInit) => answer);
    const gated = restrictToFixedHosts(inner as unknown as typeof fetch);
    const init = { credentials: "omit", headers: { Accept: "application/json" } } as RequestInit;

    const got = await gated("https://api.crossref.org/works/10.1/x", init);

    expect(got).toBe(answer);
    expect(inner).toHaveBeenCalledTimes(1);
    expect(inner).toHaveBeenCalledWith("https://api.crossref.org/works/10.1/x", init);
  });

  it("find.c passes every fixed host through", async () => {
    const inner = jest.fn(async () => new Response("{}"));
    const gated = restrictToFixedHosts(inner as unknown as typeof fetch);

    for (const host of FIXED_HOSTS) await gated(`https://${host}/x`);

    expect(inner).toHaveBeenCalledTimes(FIXED_HOSTS.length);
  });
});

describe("findPdf without the all-sites grant", () => {
  it("A4 resolves undefined and marks the draft needsSiteAccess when only a publisher could have the PDF", async () => {
    const draft = publisherDraft();

    const pdf = await findPdf(log, draft);

    expect(pdf).toBeUndefined();
    expect(draft.needsSiteAccess).toBe(true);
  });

  it("A4 reaches only fixed-host URLs through the fetch, never the publisher page or its PDF", async () => {
    await findPdf(log, publisherDraft());

    expect(fetched.length).toBeGreaterThan(0);
    for (const url of fetchedUrls()) expect(FIXED_HOSTS).toContain(hostOf(url));
    expect(fetchedUrls()).not.toContain(PUBLISHER_PDF);
  });

  it("A4 ignores the user's proxies and custom resolvers, which would reach arbitrary hosts", async () => {
    mockSettings.proxies = [{ name: "Uni library", template: ".ezproxy.uni.edu", enabled: true }];
    mockSettings.customResolvers = [{ name: "Mirror", template: "https://mirror.example/find/{doi}", enabled: true }];

    await findPdf(log, publisherDraft());

    for (const url of fetchedUrls()) expect(FIXED_HOSTS).toContain(hostOf(url));
  });

  it("A4 sends no cookies with the fixed-host requests", async () => {
    await findPdf(log, publisherDraft());

    expect(fetched.length).toBeGreaterThan(0);
    for (const { init } of fetched) expect(init?.credentials).not.toBe("include");
  });

  it("A4 derivePdfMiss(draft.pdfAttempts, true) carries needsSiteAccess", async () => {
    const draft = publisherDraft();
    await findPdf(log, draft);

    expect(derivePdfMiss(draft.pdfAttempts, true).needsSiteAccess).toBe(true);
  });

  it("A4 derivePdfMiss without the flag leaves needsSiteAccess unset", () => {
    expect(derivePdfMiss([]).needsSiteAccess).toBeUndefined();
    expect(derivePdfMiss([], false).needsSiteAccess).toBeUndefined();
  });

  it("A4 still resolves an arXiv PDF, and leaves needsSiteAccess unset", async () => {
    const draft = arxivDraft();

    const pdf = await findPdf(log, draft) as ResolvedPdf;

    expect(pdf).toBeDefined();
    expect(pdf.source).toBe("arxiv");
    expect(pdf.url).toBe(ARXIV_URL);
    expect(draft.needsSiteAccess).toBeUndefined();
  });

  it("A4 writeOrAsk with ask returns a no-pdf decision whose miss says needsSiteAccess", async () => {
    const importPaper = jest.fn(async () => ({}) as PaperRecord);
    const mutations = { importPaper } as unknown as LibraryMutations;

    const decision = await writeOrAsk(log, mutations, publisherDraft(), {}, "ask");

    expect(decision.kind).toBe("no-pdf");
    if (decision.kind === "no-pdf") expect(decision.miss.needsSiteAccess).toBe(true);
    expect(importPaper).not.toHaveBeenCalled();
  });

  it("A4 writeOrAsk with save still saves the metadata", async () => {
    const importPaper = jest.fn(async (targetDir: string): Promise<PaperRecord> =>
      ({ id: "lee2020a", citeKey: "lee2020a", path: `${targetDir}/lee2020a`, status: "unread", title: "A study of things" }));
    const mutations = { importPaper } as unknown as LibraryMutations;

    const decision = await writeOrAsk(log, mutations, publisherDraft(), {}, "save");

    expect(decision).toMatchObject({ kind: "saved", saved: { pdfSource: null } });
    expect(importPaper).toHaveBeenCalledTimes(1);
  });

  it("A4 refreshPdfSearch clears needsSiteAccess so the search after Allow runs the full chain", async () => {
    const draft = publisherDraft();
    await findPdf(log, draft);
    expect(draft.needsSiteAccess).toBe(true);

    refreshPdfSearch(draft);

    expect(draft.needsSiteAccess).toBeUndefined();
    expect(draft.pdf).toBeUndefined();
    mockGranted = true;
    fetched.length = 0;
    await findPdf(log, draft);
    expect(fetchedUrls()).toContain(PUBLISHER_PDF);
    expect(draft.needsSiteAccess).toBeUndefined();
  });
});

describe("findPdf with the all-sites grant", () => {
  it("find.a fetches the publisher URL and leaves needsSiteAccess unset", async () => {
    mockGranted = true;
    const draft = publisherDraft();

    const pdf = await findPdf(log, draft);

    expect(pdf).toBeUndefined();
    expect(fetchedUrls()).toContain(PUBLISHER_PDF);
    expect(draft.needsSiteAccess).toBeUndefined();
  });

  it("find.a sends the user's cookies, as before", async () => {
    mockGranted = true;

    await findPdf(log, publisherDraft());

    const publisherCall = fetched.find((f) => f.url === PUBLISHER_PDF);
    expect(publisherCall?.init?.credentials).toBe("include");
  });

  it("find.a a miss from derivePdfMiss(draft.pdfAttempts) does not need site access", async () => {
    mockGranted = true;
    const draft = publisherDraft();
    await findPdf(log, draft);

    expect(derivePdfMiss(draft.pdfAttempts).needsSiteAccess).toBeUndefined();
  });
});

describe("drafts without the all-sites grant", () => {
  const LANDING = "https://www.nature.com/articles/landing-1";
  const record = (over: Partial<PaperRecord> = {}): PaperRecord =>
    ({ id: "p1", title: "A study of things", citeKey: "p1", path: "papers/p1", status: "unread", url: LANDING, ...over });
  const hit = { key: "k1", title: "A study of things", url: "https://www.nature.com/articles/hit-1", authors: ["A Lee"], year: 2020 };

  it("find.b createDraftFromPaper makes no fetch to the record's landing URL", async () => {
    const draft = await createDraftFromPaper(log, record());

    expect(fetchedUrls()).not.toContain(LANDING);
    expect(fetchedUrls().filter((u) => hostOf(u) === "www.nature.com")).toEqual([]);
    expect(draft.pageUrl).toBe(LANDING);
    expect(draft.existing?.id).toBe("p1");
  });

  it("find.b createDraftFromPaper keeps the record's own identifiers", async () => {
    const draft = await createDraftFromPaper(log, record({ doi: "10.1038/x" as Doi }));

    expect(draft.ids).toEqual({ doi: "10.1038/x" });
  });

  it("find.b createDraftFromSearchHit makes no fetch to the hit's landing URL", async () => {
    const draft = await createDraftFromSearchHit(log, hit);

    expect(fetchedUrls().filter((u) => hostOf(u) === "www.nature.com")).toEqual([]);
    expect(draft.metadata.title).toBe("A study of things");
  });

  it("find.b createDraftFromSearchHit only reaches fixed hosts, if any", async () => {
    await createDraftFromSearchHit(log, hit);

    for (const url of fetchedUrls()) expect(FIXED_HOSTS).toContain(hostOf(url));
  });

  it("find.b with the grant createDraftFromPaper still fetches the landing URL", async () => {
    mockGranted = true;

    await createDraftFromPaper(log, record());

    expect(fetchedUrls()).toContain(LANDING);
  });

  it("find.b with the grant createDraftFromSearchHit still fetches the landing URL", async () => {
    mockGranted = true;

    await createDraftFromSearchHit(log, hit);

    expect(fetchedUrls()).toContain(hit.url);
  });
});

describe("ask the author", () => {
  const deps = { log, mutations: { setPdfRequestedAt: jest.fn(async () => undefined) } as never };
  const paper = (over: Partial<PaperRecord> = {}): PaperRecord =>
    ({ id: "p1", title: "Deep Learning", citeKey: "p1", path: "papers/p1", status: "unread", authors: ["Ann Lee"], year: 2020,
      url: "https://journal.example/a", doi: "10.1000/xyz" as Doi, ...over });

  it("find.d sendCopyRequest without the grant makes no fetch and replies needsSiteAccess true", async () => {
    const reply = await sendCopyRequest(deps, paper(), {});

    expect(fakeFetch).not.toHaveBeenCalled();
    expect(reply.id).toBe("p1");
    expect(reply.needsSiteAccess).toBe(true);
  });

  it("find.d sendCopyRequest without the grant makes no doi.org fetch for a paper that has only a DOI", async () => {
    const reply = await sendCopyRequest(deps, paper({ url: undefined }), {});

    expect(fakeFetch).not.toHaveBeenCalled();
    expect(reply.needsSiteAccess).toBe(true);
  });

  it("find.d answerCopyRequest without the grant makes no fetch and replies needsSiteAccess true", async () => {
    mockRecords = [paper()];

    const reply = await answerCopyRequest(deps, "p1", undefined);

    expect(fakeFetch).not.toHaveBeenCalled();
    expect(reply.needsSiteAccess).toBe(true);
  });

  it("find.d with the grant the article page is fetched and needsSiteAccess is not set", async () => {
    mockGranted = true;

    const reply = await sendCopyRequest(deps, paper(), {});

    expect(fetchedUrls()).toContain("https://journal.example/a");
    expect(reply.needsSiteAccess).toBeUndefined();
  });
});
