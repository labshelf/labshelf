/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Spec site-access-allow, popup half: on a paper already saved without its PDF the popup's PDF search may end needing access to
// publisher sites. The PDF line then keeps its Allow button (the library copy's notice stays under it), Allow asks for the grant
// first thing in the click, and once it is given the search runs again and a found PDF shows Attach PDF. The popup is driven
// through its real entry module over the real index.html, with the WebExtension API faked.
import * as fs from "node:fs";
import * as path from "node:path";

type Msg = { type: string; [key: string]: unknown };

const mockBx: {
  sent: Msg[];
  created: string[];
  optionsPageOpened: boolean;
  requests: unknown[];
  requestAnswer: Promise<boolean>;
  replies: Record<string, (msg: Msg, nth: number) => unknown>;
} = { sent: [], created: [], optionsPageOpened: false, requests: [], requestAnswer: Promise.resolve(true), replies: {} };

jest.mock("webextension-polyfill", () => ({
  runtime: {
    sendMessage: async (msg: Msg) => {
      mockBx.sent.push(msg);
      const nth = mockBx.sent.filter((m) => m.type === msg.type).length;
      const reply = mockBx.replies[msg.type];
      return { ok: true, data: reply ? reply(msg, nth) : null };
    },
    openOptionsPage: async () => { mockBx.optionsPageOpened = true; },
    onMessage: { addListener: () => undefined, removeListener: () => undefined },
    lastError: undefined,
  },
  tabs: {
    query: async () => [{ id: 7, url: "https://publisher.example/article/1", title: "A paper" }],
    create: async (props: { url: string }) => { mockBx.created.push(props.url); return { id: 99 }; },
  },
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
const NEEDS = { found: false, needsSiteAccess: true, miss: { ...MISS, needsSiteAccess: true } };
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
const pdfLine = (): HTMLElement => document.querySelector<HTMLElement>("#pdf")!;
const attachButton = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>("#attachPdf")!;
const openButton = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>("#open")!;
/** The PDF line has left the searching state: shown with an answer, or hidden. */
const searched = (): boolean => pdfLine().hidden || !pdfLine().textContent?.includes("Looking for the PDF");
const detail = (): string => document.querySelector("#statusDetail")?.textContent ?? "";

/** Opens the popup on a paper page whose library copy has no PDF; the first PDF search replies `firstFind`, later ones `secondFind`. */
async function openOnLibraryCopy(firstFind: unknown, secondFind: unknown = { found: true, source: "publisher" }): Promise<void> {
  mockBx.sent = [];
  mockBx.requests = [];
  mockBx.requestAnswer = Promise.resolve(true);
  mockBx.replies = {
    "pdfOffer.get": () => null,
    "library.folders": () => ({ folders: [{ path: "papers/ml", depth: 1 }], lastFolder: "papers/ml" }),
    "capture.inspect": () => ({
      isPaper: true, title: "A paper", authors: ["Ada Lovelace"],
      existing: { id: "p1", folder: "papers/ml", hasPdf: false },
    }),
    "capture.findPdf": (_msg, nth) => (nth === 1 ? firstFind : secondFind),
  };
  document.documentElement.innerHTML = INDEX_HTML;
  (window as unknown as { matchMedia: unknown }).matchMedia ??= () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined });
  window.close = () => undefined;
  // Loading the entry module runs init(); resetModules in beforeEach makes each test load it afresh.
  jest.requireActual("../../src/popup/entry");
  await until(() => sentOf("capture.findPdf").length >= 1, "the first PDF search");
  await until(searched, "the PDF line to leave the searching state");
  await flush();
}

beforeEach(() => { jest.resetModules(); });

describe("popup Settings button", () => {
  it("8.4 opens the site's options page in a tab and never the extension's options page", async () => {
    await openOnLibraryCopy({ found: true, source: "publisher" });
    mockBx.created = [];
    document.querySelector<HTMLButtonElement>("#settings")!.click();
    await flush();
    expect(mockBx.created).toEqual(["https://labshelf.org/app/options/"]);
    expect(mockBx.optionsPageOpened).toBe(false);
  });
});

describe("popup on a library copy without its PDF, when the PDF search needs site access", () => {
  it("allow.b shows the PDF line with the needs-access text and an Allow button", async () => {
    await openOnLibraryCopy(NEEDS);
    expect(pdfLine().hidden).toBe(false);
    expect(pdfLine().textContent).toContain(NEEDS_LINE);
    expect(allowButton()).toBeDefined();
    expect(pdfLine().contains(allowButton()!)).toBe(true);
  });

  it("allow.b shows the Allow state when only the miss of the find reply carries needsSiteAccess", async () => {
    await openOnLibraryCopy({ found: false, miss: { ...MISS, needsSiteAccess: true } });
    expect(pdfLine().hidden).toBe(false);
    expect(allowButton()).toBeDefined();
  });

  it("allow.b does not say there is no PDF on this page", async () => {
    await openOnLibraryCopy(NEEDS);
    expect(bodyText()).not.toContain("No PDF on this page either");
  });

  it("allow.b keeps the library copy's folder detail and Open in library, with no Attach PDF yet", async () => {
    await openOnLibraryCopy(NEEDS);
    expect(document.querySelector("#statusTitle")?.textContent).toBe("In your library — without its PDF");
    expect(detail()).toMatch(/ml/i);
    expect(openButton().hidden).toBe(false);
    expect(openButton().textContent).toContain("Open in library");
    expect(openButton().dataset["paper"]).toBe("p1");
    expect(openButton().dataset["folder"]).toBe("papers/ml");
    expect(attachButton().hidden).toBe(true);
  });

  it("allow.b calls requestSiteAccess synchronously inside the Allow click, before any microtask runs", async () => {
    await openOnLibraryCopy(NEEDS);
    expect(mockBx.requests).toHaveLength(0);

    allowButton()!.click();
    // Nothing has been awaited since the click: the browser call must already be recorded.
    expect(mockBx.requests).toHaveLength(1);
    const origins = (mockBx.requests[0] as { origins: string[] }).origins;
    expect(origins).toEqual(expect.arrayContaining(["https://*/*", "http://*/*"]));
  });

  it("allow.b sends capture.findPdf again for the same tab after requestSiteAccess resolves true", async () => {
    await openOnLibraryCopy(NEEDS);
    expect(sentOf("capture.findPdf")).toHaveLength(1);

    allowButton()!.click();
    await until(() => sentOf("capture.findPdf").length >= 2, "the second PDF search");
    expect(sentOf("capture.findPdf")).toHaveLength(2);
    expect(sentOf("capture.findPdf")[1]).toMatchObject({ type: "capture.findPdf", tabId: 7 });
  });

  it("allow.b shows Attach PDF when the search after Allow finds a PDF", async () => {
    await openOnLibraryCopy(NEEDS);
    allowButton()!.click();
    await until(() => !attachButton().hidden, "the Attach PDF button");
    expect(attachButton().textContent).toContain("Attach PDF");
    expect(document.querySelector("#statusTitle")?.textContent).toBe("In your library — without its PDF");
    expect(openButton().hidden).toBe(false);
    expect(bodyText()).not.toContain(NEEDS_LINE);
    expect(bodyText()).not.toContain("No PDF on this page either");
  });

  it("allow.b shows the found PDF line after Allow, with no Allow button left", async () => {
    await openOnLibraryCopy(NEEDS);
    allowButton()!.click();
    await until(() => (pdfLine().textContent ?? "").includes("PDF found"), "the found line");
    expect(allowButton()).toBeUndefined();
  });

  it("allow.b attaches through capture.attachPdf when Attach PDF is pressed after Allow", async () => {
    await openOnLibraryCopy(NEEDS);
    mockBx.replies["capture.attachPdf"] = () => ({ id: "p1", attached: true, source: "publisher" });
    allowButton()!.click();
    await until(() => !attachButton().hidden, "the Attach PDF button");
    attachButton().click();
    await until(() => sentOf("capture.attachPdf").length >= 1, "capture.attachPdf");
    expect(sentOf("capture.attachPdf")[0]).toMatchObject({ type: "capture.attachPdf", tabId: 7 });
  });

  it("allow.b does not search again after requestSiteAccess resolves false, and the Allow line stays", async () => {
    await openOnLibraryCopy(NEEDS);
    mockBx.requestAnswer = Promise.resolve(false);

    allowButton()!.click();
    await until(() => mockBx.requests.length === 1, "the access request");
    for (let i = 0; i < 20; i++) await flush();
    expect(sentOf("capture.findPdf")).toHaveLength(1);
    expect(pdfLine().textContent).toContain(NEEDS_LINE);
    expect(allowButton()).toBeDefined();
    expect(attachButton().hidden).toBe(true);
  });

  it("allow.b shows the library copy again with the no-PDF detail when the search after Allow finds none", async () => {
    await openOnLibraryCopy(NEEDS, { found: false, miss: MISS });
    allowButton()!.click();
    await until(() => sentOf("capture.findPdf").length >= 2, "the second PDF search");
    await until(searched, "the PDF line to leave the searching state");
    await flush();
    expect(attachButton().hidden).toBe(true);
    expect(openButton().hidden).toBe(false);
    expect(allowButton()).toBeUndefined();
  });
});

describe("popup on a library copy without its PDF, when the PDF search needs no site access", () => {
  it("allow.b still shows Attach PDF at once for a PDF found on the page", async () => {
    await openOnLibraryCopy({ found: true, source: "publisher" });
    expect(attachButton().hidden).toBe(false);
    expect(attachButton().textContent).toContain("Attach PDF");
    expect(allowButton()).toBeUndefined();
    expect(detail()).toMatch(/ml/i);
  });

  it("allow.b still says there is no PDF on this page for a plain miss, with no Allow", async () => {
    await openOnLibraryCopy({ found: false, miss: MISS });
    expect(bodyText()).toContain("No PDF on this page either");
    expect(allowButton()).toBeUndefined();
    expect(attachButton().hidden).toBe(true);
    expect(mockBx.requests).toHaveLength(0);
  });
});
