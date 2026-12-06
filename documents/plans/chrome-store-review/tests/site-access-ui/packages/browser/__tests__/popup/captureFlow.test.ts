/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Spec site-access-ui, popup half: when the PDF find reports needsSiteAccess the popup shows the "needs access" line with an
// Allow button instead of the No PDF found dialog, Allow asks for the grant first thing in the click, and the PDF search runs
// again only once the grant is given. The popup is driven through its real entry module over the real index.html, with the
// WebExtension API faked: runtime.sendMessage (the background), tabs.query and permissions.request.
import * as fs from "node:fs";
import * as path from "node:path";

type Msg = { type: string; [key: string]: unknown };

const mockBx: {
  sent: Msg[];
  requests: unknown[];
  requestAnswer: Promise<boolean>;
  replies: Record<string, (msg: Msg, nth: number) => unknown>;
} = { sent: [], requests: [], requestAnswer: Promise.resolve(true), replies: {} };

jest.mock("webextension-polyfill", () => ({
  runtime: {
    sendMessage: async (msg: Msg) => {
      mockBx.sent.push(msg);
      const nth = mockBx.sent.filter((m) => m.type === msg.type).length;
      const reply = mockBx.replies[msg.type];
      return { ok: true, data: reply ? reply(msg, nth) : null };
    },
    openOptionsPage: async () => undefined,
    onMessage: { addListener: () => undefined, removeListener: () => undefined },
    lastError: undefined,
  },
  tabs: { query: async () => [{ id: 7, url: "https://publisher.example/article/1", title: "A paper" }] },
  permissions: {
    request: (req: unknown) => { mockBx.requests.push(req); return mockBx.requestAnswer; },
    contains: async () => false,
    onAdded: { addListener: () => undefined, removeListener: () => undefined },
    onRemoved: { addListener: () => undefined, removeListener: () => undefined },
  },
  storage: {
    local: { get: async () => ({}), set: async () => undefined, remove: async () => undefined },
    sync: { get: async () => ({}), set: async () => undefined },
    onChanged: { addListener: () => undefined, removeListener: () => undefined },
  },
}));

// The source banner reads the picked library folder; it is not part of this behaviour.
jest.mock("../../src/storage/library", () => ({ mountSourceBanner: () => undefined }));

const INDEX_HTML = fs.readFileSync(path.join(__dirname, "../../src/popup/index.html"), "utf8");
const MISS = { tried: 0, sources: [], blocked: false, needsLogin: false };
const NEEDS_LINE = "Finding the PDF needs access to publisher sites.";

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (cond()) return;
    await flush();
  }
  throw new Error(`timed out waiting for ${what}`);
}
const bodyText = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
const allowButton = (): HTMLButtonElement | undefined =>
  [...document.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === "Allow" && !b.hidden && !b.closest("[hidden]"));
const sentOf = (type: string): Msg[] => mockBx.sent.filter((m) => m.type === type);
/** Messages that start another PDF search: a second capture.findPdf, or a capture.save that retries the search. */
const searchesStarted = (): number =>
  sentOf("capture.findPdf").length - 1 + mockBx.sent.filter((m) => m.type === "capture.save" && m["retryPdf"] === true).length;

/** Opens the popup on a paper page whose first PDF search replies `firstFind`. */
async function openPopup(firstFind: unknown, secondFind: unknown = { found: true, source: "publisher" }): Promise<void> {
  mockBx.sent = [];
  mockBx.requests = [];
  mockBx.requestAnswer = Promise.resolve(true);
  mockBx.replies = {
    "pdfOffer.get": () => null,
    "library.folders": () => ({ folders: [{ path: "papers", depth: 0 }], lastFolder: "papers" }),
    "capture.inspect": () => ({ isPaper: true, title: "A paper", authors: ["Ada Lovelace"] }),
    "capture.findPdf": (_msg, nth) => (nth === 1 ? firstFind : secondFind),
    "capture.save": (_msg) => ({ status: "saved", id: "p1", folder: "papers", title: "A paper", pdfSource: null, hasPdf: false }),
  };
  document.documentElement.innerHTML = INDEX_HTML;
  (window as unknown as { matchMedia: unknown }).matchMedia ??= () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined });
  window.close = () => undefined;
  // Loading the entry module runs init(); resetModules in beforeEach makes each test load it afresh.
  jest.requireActual("../../src/popup/entry");
  await until(() => sentOf("capture.findPdf").length >= 1, "the first PDF search");
  await until(() => !document.querySelector("#pdf")?.textContent?.includes("Looking for the PDF"), "the PDF line to leave the searching state");
}

beforeEach(() => { jest.resetModules(); });

describe("popup Allow site access", () => {
  it("A3 calls requestSiteAccess synchronously inside the Allow click, before any microtask runs", async () => {
    await openPopup({ found: false, needsSiteAccess: true, miss: { ...MISS, needsSiteAccess: true } });
    const allow = allowButton();
    expect(allow).toBeDefined();
    expect(mockBx.requests).toHaveLength(0);

    allow!.click();
    // Nothing has been awaited since the click: the browser call must already be recorded.
    expect(mockBx.requests).toHaveLength(1);
    const origins = (mockBx.requests[0] as { origins: string[] }).origins;
    expect(origins).toEqual(expect.arrayContaining(["https://*/*", "http://*/*"]));
  });

  it("ui.a shows the needs-site-access line with Allow, and not the No PDF found dialog, for a find reply with needsSiteAccess", async () => {
    await openPopup({ found: false, needsSiteAccess: true, miss: { ...MISS, needsSiteAccess: true } });
    expect(bodyText()).toContain(NEEDS_LINE);
    expect(allowButton()).toBeDefined();
    expect(bodyText()).not.toContain("No PDF found");
    expect(document.body.classList.contains("modal-open")).toBe(false);
  });

  it("ui.a shows the Allow state when only the miss of the find reply carries needsSiteAccess", async () => {
    await openPopup({ found: false, miss: { ...MISS, needsSiteAccess: true } });
    expect(bodyText()).toContain(NEEDS_LINE);
    expect(allowButton()).toBeDefined();
    expect(bodyText()).not.toContain("No PDF found");
  });

  it("ui.a shows the Allow state when a save answers no-pdf with a miss that needs site access", async () => {
    await openPopup({ found: false });
    mockBx.replies["capture.save"] = () => ({ status: "no-pdf", title: "A paper", miss: { ...MISS, needsSiteAccess: true } });
    document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    await until(() => allowButton() !== undefined, "the Allow button");
    expect(bodyText()).toContain(NEEDS_LINE);
    expect(document.body.classList.contains("modal-open")).toBe(false);
  });

  it("ui.a leaves Save enabled in the Allow state and Save writes the metadata without asking", async () => {
    await openPopup({ found: false, needsSiteAccess: true, miss: { ...MISS, needsSiteAccess: true } });
    const save = document.querySelector<HTMLButtonElement>("#save")!;
    expect(save.disabled).toBe(false);

    document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    await until(() => sentOf("capture.save").length >= 1, "capture.save");
    expect(sentOf("capture.save")[0]).toMatchObject({ type: "capture.save", ifNoPdf: "save" });
  });

  it("ui.a sends the PDF search again after requestSiteAccess resolves true, and shows the searching state meanwhile", async () => {
    let release!: (value: unknown) => void;
    await openPopup({ found: false, needsSiteAccess: true, miss: { ...MISS, needsSiteAccess: true } });
    mockBx.replies["capture.findPdf"] = () => new Promise((resolve) => { release = resolve; });
    expect(searchesStarted()).toBe(0);

    allowButton()!.click();
    await until(() => searchesStarted() >= 1, "the second PDF search");
    expect(searchesStarted()).toBe(1);
    expect(document.querySelector("#pdf")!.textContent).toContain("Looking for the PDF");
    release({ found: true, source: "publisher" });
  });

  it("ui.a shows the found PDF once the search after Allow finds it", async () => {
    await openPopup({ found: false, needsSiteAccess: true, miss: { ...MISS, needsSiteAccess: true } });
    allowButton()!.click();
    await until(() => (document.querySelector("#pdf")?.textContent ?? "").includes("PDF found"), "the found line");
    expect(bodyText()).not.toContain(NEEDS_LINE);
  });

  it("ui.a does not search again after requestSiteAccess resolves false, and the Allow state stays", async () => {
    await openPopup({ found: false, needsSiteAccess: true, miss: { ...MISS, needsSiteAccess: true } });
    mockBx.requestAnswer = Promise.resolve(false);

    allowButton()!.click();
    await until(() => mockBx.requests.length === 1, "the access request");
    for (let i = 0; i < 20; i++) await flush();
    expect(searchesStarted()).toBe(0);
    expect(bodyText()).toContain(NEEDS_LINE);
    expect(allowButton()).toBeDefined();
  });

  it("ui.a does not search again when the access request rejects", async () => {
    await openPopup({ found: false, needsSiteAccess: true, miss: { ...MISS, needsSiteAccess: true } });
    mockBx.requestAnswer = Promise.reject(new Error("no gesture"));
    mockBx.requestAnswer.catch(() => undefined);

    allowButton()!.click();
    await until(() => mockBx.requests.length === 1, "the access request");
    for (let i = 0; i < 20; i++) await flush();
    expect(searchesStarted()).toBe(0);
    expect(allowButton()).toBeDefined();
  });

  it.todo("A6 manual: unpacked Chrome build on a fresh profile shows no all-websites install warning; the popup on a paper page saves metadata and shows Allow; after Allow the PDF find runs; Scholar on scholar.google.com.br shows Save buttons after the grant");
});
