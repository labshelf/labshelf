/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Tests startReader in a build preview whose PDF does not exist yet: a document-free empty state that follows buildStatus and previewRoots,
// the first readable reloadDocument that starts the full reader in place, and the plain reader that keeps its error card.
import { startReader } from "../../../src/reader/dom/reader";
import { PerfMarks, type ReaderTransport } from "../../../src/reader/dom/readerSession";
import { READER_SHELL_BODY } from "../../../src/reader/protocol/readerPrefs";
import { DEFAULT_READER_PREFS, type HostToWebview, type ReaderStartupParams, type WebviewToHost } from "../../../src/reader/protocol/index";
import type { PreviewBuildRoots } from "../../../src/reader/protocol/previewProtocol";

// pdf.js is replaced by virtual modules the boot imports by "URL"; the PDF bytes still come from the (faked) fetch.
const mockGetDocument = jest.fn();
jest.mock("lsfake-pdfjs", () => ({ GlobalWorkerOptions: {}, getDocument: (...args: unknown[]) => mockGetDocument(...args) }), { virtual: true });
jest.mock("lsfake-viewer", () => ({}), { virtual: true });

// The viewer parts need a real pdf.js; the document-bound wiring that would drive them is replaced by recorders.
const mockCreateParts = jest.fn();
const mockBuildUi = jest.fn();
jest.mock("../../../src/reader/dom/readerSession", () => ({
  ...jest.requireActual("../../../src/reader/dom/readerSession"),
  createPdfjsReader: (...args: unknown[]) => mockCreateParts(...args),
}));
jest.mock("../../../src/reader/dom/readerUi", () => ({
  ...jest.requireActual("../../../src/reader/dom/readerUi"),
  buildReaderUi: (...args: unknown[]) => mockBuildUi(...args),
  DeferredHover: class { close(): void { /* stub */ } },
}));
jest.mock("../../../src/reader/dom/startup", () => ({
  ...jest.requireActual("../../../src/reader/dom/startup"),
  createActionRunner: () => () => undefined,
  attachExternalUrls: () => undefined,
  reportFirstRender: () => undefined,
}));
jest.mock("../../../src/reader/dom/citations", () => ({ attachCitationClicks: () => undefined, PreviewCitations: class { /* stub */ } }));
jest.mock("../../../src/reader/dom/findMarks", () => ({ ChangeMarks: class { show(): void { /* stub */ } } }));
jest.mock("../../../src/reader/dom/navigation", () => ({ Keyboard: class { /* stub */ }, SourceSync: class { /* stub */ } }));

const PDF_URL = "https://host.test/files/draft-thesis.pdf";
const OTHER_URL = "https://host.test/files/other.pdf";
const flush = async (): Promise<void> => { for (let i = 0; i < 12; i++) { await new Promise((resolve) => setTimeout(resolve, 0)); } };

let pdfReadable = false;
let fetchMock: jest.Mock;
let parts: { pdfViewer: { setDocument: jest.Mock } };
let chrome: { applyBuild: jest.Mock; applyRoots: jest.Mock };

beforeEach(() => {
  document.body.innerHTML = READER_SHELL_BODY;
  document.documentElement.className = "";
  pdfReadable = false;
  fetchMock = jest.fn(async () => (pdfReadable
    ? { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) }
    : { ok: false, status: 404 }));
  global.fetch = fetchMock as unknown as typeof fetch;
  mockGetDocument.mockReset().mockImplementation(() => ({
    promise: Promise.resolve({ numPages: 3, loadingTask: { destroy: async () => undefined }, getPage: async () => ({}) }),
  }));
  const eventBus = { on: jest.fn(), dispatch: jest.fn() };
  parts = {
    pdfViewer: { currentPageNumber: 1, currentScaleValue: "auto", scrollPageIntoView: jest.fn(), setDocument: jest.fn(), eventBus } as never,
  };
  mockCreateParts.mockReset().mockImplementation(() => ({
    eventBus, linkService: { setDocument: jest.fn() }, findController: {}, markFindOrigin: jest.fn(), pdfViewer: parts.pdfViewer,
  }));
  chrome = { applyBuild: jest.fn(), applyRoots: jest.fn() };
  mockBuildUi.mockReset().mockImplementation(() => ({ previewChrome: chrome, buildBanner: { showReloadError: jest.fn(), clear: jest.fn() } }));
});

function boot(preview: boolean, pdfUrl = PDF_URL): ReaderStartupParams {
  return {
    protocolVersion: 1,
    assets: { pdfjsUrl: "lsfake-pdfjs", viewerUrl: "lsfake-viewer", workerUrl: "", pdfUrl, cMapUrl: "", stdFontUrl: "", wasmUrl: "", iccUrl: "" },
    paperId: "p1", paperTitle: "Draft", preview, themePreference: "light", effectiveTheme: "light", prefs: DEFAULT_READER_PREFS, isMac: false,
  };
}

async function start(preview = true, pdfUrl = PDF_URL) {
  let sink: ((msg: unknown) => void) | undefined;
  const posted: WebviewToHost[] = [];
  const transport: ReaderTransport = { post: (msg) => { posted.push(msg); }, listen: (fn) => { sink = fn; } };
  const started = startReader({ boot: boot(preview, pdfUrl), transport, perf: new PerfMarks() });
  started.catch(() => undefined);
  await flush();
  const send = async (msg: HostToWebview): Promise<void> => { sink!(msg); await flush(); };
  return { posted, send, started };
}

const empty = (): HTMLElement | null => document.getElementById("preview-empty");
const isShown = (el: Element | null): boolean => el !== null && el.isConnected && el.closest("[hidden]") === null;
const emptyShown = (): boolean => isShown(empty());
const emptyText = (): string => empty()?.textContent ?? "";
const button = (root: ParentNode, label: string): HTMLButtonElement | undefined =>
  [...root.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label);
const logsPane = (): HTMLElement | null => document.querySelector<HTMLElement>(".rd-logs");
const logsOpen = (): boolean => isShown(logsPane());

const problem = (message: string) => ({ severity: "error" as const, message });
const roots = (shown: string, paths: string[]): PreviewBuildRoots => ({
  main: paths[0]!, focused: paths[0]!, shown,
  roots: paths.map((path) => ({ path, failed: true, rawLog: true, sourceLinks: true, problems: [problem(`Broken in ${path}`)] })),
});

describe("preview boot without a PDF", () => {
  it("re-a the reader shell has a #preview-empty element for the empty state", () => {
    expect(READER_SHELL_BODY).toContain('id="preview-empty"');
  });

  it("re-a shows #preview-empty with 'Not compiled yet' when the PDF fetch returns 404", async () => {
    await start();
    expect(emptyShown()).toBe(true);
    expect(emptyText()).toContain("Not compiled yet");
    expect(emptyText()).toContain("This document has no PDF yet. Compile it to see the preview.");
  });

  it("re-a offers a Compile button in the empty state", async () => {
    await start();
    expect(button(empty()!, "Compile")).toBeDefined();
  });

  it("re-a shows no 'Failed to initialize' text and no error card for a missing PDF", async () => {
    await start();
    expect(document.body.textContent).not.toContain("Failed to initialize");
    expect(isShown(document.getElementById("error-msg")) && (document.getElementById("error-msg")!.textContent ?? "") !== "").toBe(false);
  });

  it("re-a Compile posts the recompile message the preview header's Recompile posts", async () => {
    const { posted } = await start();
    button(empty()!, "Compile")!.click();
    expect(posted).toContainEqual({ command: "recompile" });
  });

  it("re-a does not build the document UI while there is no document", async () => {
    await start();
    expect(mockBuildUi).not.toHaveBeenCalled();
    expect(mockCreateParts).not.toHaveBeenCalled();
  });

  it("re-a keeps the error card for a PDF that exists but cannot be opened", async () => {
    pdfReadable = true;
    mockGetDocument.mockImplementation(() => ({ promise: Promise.reject(new Error("Invalid PDF structure.")) }));
    await start();
    const card = document.getElementById("error-msg")!;
    expect(isShown(card)).toBe(true);
    expect(card.textContent).toContain("Failed to initialize PDF viewer");
    expect(emptyShown()).toBe(false);
  });
});

describe("empty state follows the build", () => {
  it("re-b buildStatus building shows 'Compiling…'", async () => {
    const { send } = await start();
    await send({ type: "buildStatus", state: "building", errors: 0 });
    expect(emptyShown()).toBe(true);
    expect(emptyText()).toContain("Compiling…");
    expect(emptyText()).not.toContain("Not compiled yet");
  });

  it("re-b buildStatus failed with 3 errors shows 'The build failed' and '3 errors'", async () => {
    const { send } = await start();
    await send({ type: "buildStatus", state: "failed", errors: 3 });
    expect(emptyText()).toContain("The build failed");
    expect(emptyText()).toContain("3 errors");
  });

  it("re-b a single error reads '1 error', not '1 errors'", async () => {
    const { send } = await start();
    await send({ type: "buildStatus", state: "failed", errors: 1 });
    expect(emptyText()).toContain("1 error");
    expect(emptyText()).not.toContain("1 errors");
  });

  it("re-b a failed build offers Show problems and Compile", async () => {
    const { send } = await start();
    await send({ type: "buildStatus", state: "failed", errors: 3 });
    expect(button(empty()!, "Show problems")).toBeDefined();
    expect(button(empty()!, "Compile")).toBeDefined();
  });

  it("re-b a failed build with a detail shows the detail instead of the error count", async () => {
    const { send } = await start();
    await send({ type: "buildStatus", state: "failed", errors: 3, detail: "latexmk is not installed." });
    expect(emptyText()).toContain("The build failed");
    expect(emptyText()).toContain("latexmk is not installed.");
    expect(emptyText()).not.toContain("3 errors");
  });

  it("re-b the state returns to 'Compiling…' when a new build starts after a failure", async () => {
    const { send } = await start();
    await send({ type: "buildStatus", state: "failed", errors: 3 });
    await send({ type: "buildStatus", state: "building", errors: 0 });
    expect(emptyText()).toContain("Compiling…");
    expect(emptyText()).not.toContain("The build failed");
  });

  it("re-b Compile on a failed build posts recompile", async () => {
    const { send, posted } = await start();
    await send({ type: "buildStatus", state: "failed", errors: 2 });
    button(empty()!, "Compile")!.click();
    expect(posted).toContainEqual({ command: "recompile" });
  });

  it("re-b a buildStatus that arrives while the load is still pending shows the empty state", async () => {
    // The browser host's readBytes waits for the first reloadDocument, so the load has neither failed nor succeeded yet.
    const pending = new Promise<ArrayBuffer>(() => undefined);
    let sink: ((msg: unknown) => void) | undefined;
    const transport: ReaderTransport = { post: () => undefined, listen: (fn) => { sink = fn; } };
    startReader({ boot: boot(true), transport, perf: new PerfMarks(), pdf: { readBytes: () => pending } }).catch(() => undefined);
    await flush();
    sink!({ type: "buildStatus", state: "building", errors: 0 });
    await flush();
    expect(emptyShown()).toBe(true);
    expect(emptyText()).toContain("Compiling…");
  });

  it("re-b Show problems opens the logs view for the shown root", async () => {
    const { send } = await start();
    await send({ type: "previewRoots", roots: roots("/p/b.tex", ["/p/a.tex", "/p/b.tex"]) });
    await send({ type: "buildStatus", state: "failed", errors: 1 });
    // A failed status may open the logs on its own; close them so the button is what opens them.
    if (logsOpen()) { document.querySelector<HTMLButtonElement>('.rd-logs button[aria-label="Back to PDF"]')!.click(); }
    expect(logsOpen()).toBe(false);
    button(empty()!, "Show problems")!.click();
    expect(logsOpen()).toBe(true);
    expect(logsPane()!.querySelector(".rd-logs-title")!.textContent).toBe("b.tex");
  });

  it("re-b a failed status opens the logs view on its own once the roots are known", async () => {
    const { send } = await start();
    await send({ type: "previewRoots", roots: roots("/p/main.tex", ["/p/main.tex"]) });
    await send({ type: "buildStatus", state: "failed", errors: 1 });
    expect(logsOpen()).toBe(true);
  });

  it("re-b showLogs opens the logs view for the named root while there is no document", async () => {
    const { send } = await start();
    await send({ type: "previewRoots", roots: roots("/p/a.tex", ["/p/a.tex", "/p/b.tex"]) });
    await send({ type: "showLogs", root: "/p/b.tex" });
    expect(logsOpen()).toBe(true);
    expect(logsPane()!.querySelector(".rd-logs-title")!.textContent).toBe("b.tex");
  });
});

describe("first readable PDF starts the reader", () => {
  it("re-c a reloadDocument whose PDF is readable removes the empty state and shows the document", async () => {
    const { send } = await start();
    pdfReadable = true;
    await send({ type: "reloadDocument" });
    expect(emptyShown()).toBe(false);
    expect(mockGetDocument).toHaveBeenCalledTimes(1);
    expect(mockCreateParts).toHaveBeenCalledTimes(1);
    expect(mockBuildUi).toHaveBeenCalledTimes(1);
  });

  it("re-c a reloadDocument with a pdfUrl reads that file", async () => {
    const { send } = await start();
    pdfReadable = true;
    fetchMock.mockClear();
    await send({ type: "reloadDocument", pdfUrl: OTHER_URL });
    expect(fetchMock.mock.calls.map(([url]) => url)).toContain(OTHER_URL);
    expect(emptyShown()).toBe(false);
    expect(mockBuildUi).toHaveBeenCalledTimes(1);
  });

  it("re-c a reloadDocument whose PDF is still missing keeps the empty state", async () => {
    const { send } = await start();
    await send({ type: "buildStatus", state: "failed", errors: 2 });
    await send({ type: "reloadDocument" });
    expect(emptyShown()).toBe(true);
    expect(emptyText()).toContain("The build failed");
    expect(mockBuildUi).not.toHaveBeenCalled();
  });

  it("re-c a later reloadDocument retries after an earlier one found no PDF", async () => {
    const { send } = await start();
    await send({ type: "reloadDocument" });
    pdfReadable = true;
    await send({ type: "reloadDocument" });
    expect(emptyShown()).toBe(false);
    expect(mockBuildUi).toHaveBeenCalledTimes(1);
  });

  it("re-c a later buildStatus goes to the preview chrome and no longer to the empty state", async () => {
    const { send } = await start();
    pdfReadable = true;
    await send({ type: "reloadDocument" });
    await send({ type: "buildStatus", state: "building", errors: 0 });
    expect(chrome.applyBuild).toHaveBeenCalledWith(expect.objectContaining({ state: "building" }));
    expect(emptyShown()).toBe(false);
  });

  it("re-c a later previewRoots goes to the preview chrome", async () => {
    const { send } = await start();
    pdfReadable = true;
    await send({ type: "reloadDocument" });
    const value = roots("/p/main.tex", ["/p/main.tex"]);
    await send({ type: "previewRoots", roots: value });
    expect(chrome.applyRoots).toHaveBeenCalledWith(value);
  });

  it("re-c a later reloadDocument swaps the open document in place instead of starting the reader again", async () => {
    const { send } = await start();
    pdfReadable = true;
    await send({ type: "reloadDocument" });
    expect(parts.pdfViewer.setDocument).not.toHaveBeenCalled();
    fetchMock.mockClear();
    await send({ type: "reloadDocument" });
    expect(fetchMock).toHaveBeenCalled();
    expect(parts.pdfViewer.setDocument).toHaveBeenCalledTimes(1);
    expect(mockBuildUi).toHaveBeenCalledTimes(1);
    expect(mockCreateParts).toHaveBeenCalledTimes(1);
  });

  it("re-c two reloadDocument messages in a row start the reader once", async () => {
    const { send } = await start();
    pdfReadable = true;
    await send({ type: "reloadDocument" });
    await send({ type: "reloadDocument" });
    expect(mockBuildUi).toHaveBeenCalledTimes(1);
  });
});

describe("ready from the empty state", () => {
  it("re-d posts ready with totalPages 0 once", async () => {
    const { posted } = await start();
    expect(posted.filter((m) => m.command === "ready")).toEqual([{ command: "ready", totalPages: 0 }]);
  });

  it("re-d does not post ready again for a later status or a failed reload", async () => {
    const { posted, send } = await start();
    await send({ type: "buildStatus", state: "failed", errors: 1 });
    await send({ type: "reloadDocument" });
    expect(posted.filter((m) => m.command === "ready")).toHaveLength(1);
  });
});

describe("plain reader without a PDF", () => {
  it("re-e shows the error card naming the real file, not paper.pdf", async () => {
    await start(false, "https://host.test/files/Final%20thesis.pdf?token=abc");
    const card = document.getElementById("error-msg")!;
    expect(isShown(card)).toBe(true);
    expect(card.textContent).toContain("Final thesis.pdf");
    expect(card.textContent).not.toContain("paper.pdf");
  });

  it("re-e leaves the URL's query out of the error card", async () => {
    await start(false, "https://host.test/files/Final%20thesis.pdf?token=abc");
    expect(document.getElementById("error-msg")!.textContent).not.toContain("token");
  });

  it("re-e shows no empty state in the plain reader", async () => {
    await start(false);
    expect(emptyShown()).toBe(false);
  });

  it("re-e posts no ready with totalPages 0 from the plain reader", async () => {
    const { posted } = await start(false);
    expect(posted.filter((m) => m.command === "ready")).toEqual([]);
  });
});
