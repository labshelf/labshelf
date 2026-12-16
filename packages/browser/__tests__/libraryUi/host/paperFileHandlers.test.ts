/** The library page host's answers to the paper file messages: listing, describing, opening and copying a path. */
const mockCreateTab = jest.fn();
jest.mock("../../../src/platform", () => ({
  watchVisibility: () => () => undefined,
  sendRuntime: jest.fn(),
  bx: { tabs: { create: (...a: unknown[]) => mockCreateTab(...a) }, runtime: { sendMessage: jest.fn(), onMessage: { addListener: jest.fn(), removeListener: jest.fn() } } },
}));

// What platform/extensionPort answers to runsOnSite: the extension's bx reports site: false, so the site case switches it on here.
let mockOnSite = false;
jest.mock("../../../src/platform/extensionPort", () => ({
  ...jest.requireActual("../../../src/platform/extensionPort"),
  runsOnSite: () => mockOnSite,
}));

const mockMutations = { listFiles: jest.fn(), describeFile: jest.fn() };
const mockBytes = new Map<string, Uint8Array>();
jest.mock("../../../src/storage", () => ({
  createLibraryMutations: () => mockMutations,
  listCachedPaperRecords: async () => [
    { id: "p1", title: "P1", citeKey: "p1", path: "papers/ml/p1", status: "unread" },
    { id: "w1", title: "W1", citeKey: "w1", path: "papers/w1", status: "unread", kind: "web" },
    { id: "d1", title: "D1", citeKey: "d1", path: "papers/d1", status: "unread", kind: "dataset", source: { kind: "dataset", files: [{ path: "t/a.csv", bytes: 1, sha256: "b".repeat(64), stored: true }] } },
  ],
  scanLibrary: async () => ({ tree: [], pdfDirs: new Set() }),
  createBrowserNoteFileIo: () => ({}),
  createLibraryFileSystem: () => ({
    async stat(path: string) { return mockBytes.has(path) ? { size: mockBytes.get(path)!.length } : undefined; },
    async readFile(path: string) { return mockBytes.get(path); },
  }),
  createSidecarPort: () => ({}),
  createPaperNotesPort: () => ({ read: async () => null, write: async () => {} }),
  onPaperRecordsRebuilt: () => () => undefined,
}));
jest.mock("../../../src/capture", () => ({ attachPdfToPaper: jest.fn() }));
const mockOpenReader = jest.fn();
jest.mock("../../../src/libraryUi/reader/readerTabs", () => ({ openReader: (...a: unknown[]) => mockOpenReader(...a) }));

import { createLoopbackTransport, type HostToUi, type PaperFilesState } from "@labshelf/core";
import { attachLibraryHost } from "../../../src/libraryUi/host";

const READY: PaperFilesState = { status: "ready", files: [{ name: "paper.pdf", kind: "file", size: 10 }] } as unknown as PaperFilesState;
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function setup() {
  const { ui, host } = createLoopbackTransport();
  const received: HostToUi[] = [];
  const logs: Array<[string, string, string]> = [];
  const log = {
    log: async (level: string, scope: string, message: string) => { logs.push([level, scope, message]); },
    error: async (scope: string) => { logs.push(["ERROR", scope, ""]); },
  };
  attachLibraryHost(host, { log: log as never, shareRelay: { requireRelay: async () => undefined, connectedRelay: async () => undefined } });
  ui.subscribe((m) => received.push(m));
  ui.post({ type: "ready" });
  for (let i = 0; i < 5; i++) await tick();
  received.length = 0;
  logs.length = 0;
  return { ui, received, logs, types: () => received.map((m) => m.type) };
}

const clipboard = { writeText: jest.fn(async () => undefined) };

beforeAll(() => {
  (globalThis as { navigator?: unknown }).navigator = { clipboard };
  (globalThis as { document?: unknown }).document = { addEventListener: jest.fn(), removeEventListener: jest.fn(), visibilityState: "visible" };
  (URL as { createObjectURL: unknown }).createObjectURL = jest.fn(() => "blob:file");
});

afterAll(() => {
  delete (globalThis as { document?: unknown }).document;
});

beforeEach(() => {
  mockMutations.listFiles.mockReset();
  mockMutations.describeFile.mockReset();
  mockCreateTab.mockReset();
  mockOpenReader.mockReset();
  clipboard.writeText.mockClear();
  mockBytes.clear();
});

describe("paper.files", () => {
  it("answers with the listing mutations.listFiles returned", async () => {
    mockMutations.listFiles.mockResolvedValue(READY);
    const { ui, received } = await setup();
    ui.post({ type: "paper.files", id: "p1" });
    await tick();
    expect(mockMutations.listFiles).toHaveBeenCalledWith(expect.objectContaining({ id: "p1", path: "papers/ml/p1" }));
    expect(received).toContainEqual({ type: "files", id: "p1", state: READY });
  });

  it("passes a failed listing through as it is", async () => {
    const failed: PaperFilesState = { status: "failed", message: "disk" };
    mockMutations.listFiles.mockResolvedValue(failed);
    const { ui, received } = await setup();
    ui.post({ type: "paper.files", id: "p1" });
    await tick();
    expect(received).toContainEqual({ type: "files", id: "p1", state: failed });
  });

  it("answers failed and logs for an unknown paper", async () => {
    const { ui, received, logs } = await setup();
    ui.post({ type: "paper.files", id: "nope" });
    await tick();
    expect(mockMutations.listFiles).not.toHaveBeenCalled();
    expect(received).toContainEqual({ type: "files", id: "nope", state: expect.objectContaining({ status: "failed" }) });
    expect(logs.length).toBeGreaterThan(0);
  });
});

describe("paper.describeFile", () => {
  it("describes the file, then posts a snapshot and the fresh files, in that order", async () => {
    mockMutations.describeFile.mockResolvedValue({ id: "p1" });
    mockMutations.listFiles.mockResolvedValue(READY);
    const { ui, types } = await setup();
    ui.post({ type: "paper.describeFile", id: "p1", name: "data.csv", description: "raw data" });
    await tick();
    expect(mockMutations.describeFile).toHaveBeenCalledWith({ id: "p1", path: "papers/ml/p1" }, "data.csv", "raw data");
    const t = types().filter((x) => x === "snapshot" || x === "files");
    expect(t).toEqual(["snapshot", "files"]);
  });

  it("reports an error notice, logs, and posts no files when describing fails", async () => {
    mockMutations.describeFile.mockRejectedValue(new Error("disk full"));
    const { ui, received, logs, types } = await setup();
    ui.post({ type: "paper.describeFile", id: "p1", name: "data.csv", description: "x" });
    await tick();
    expect(received).toContainEqual({ type: "notice", kind: "error", text: expect.stringContaining("disk full") });
    expect(logs.some((l) => l[0] === "ERROR")).toBe(true);
    expect(types()).not.toContain("files");
  });
});

describe("paper.copyFilePath", () => {
  it("copies the library-relative path and posts a notice", async () => {
    const { ui, received } = await setup();
    ui.post({ type: "paper.copyFilePath", id: "p1", name: "data.csv" });
    await tick();
    expect(clipboard.writeText).toHaveBeenCalledWith("papers/ml/p1/data.csv");
    expect(received.some((m) => m.type === "notice")).toBe(true);
  });
});

describe("paper.openFile", () => {
  it("opens paper.pdf in the reader", async () => {
    mockBytes.set("papers/ml/p1/paper.pdf", new TextEncoder().encode("%PDF-1.7 body"));
    const { ui } = await setup();
    ui.post({ type: "paper.openFile", id: "p1", name: "paper.pdf" });
    await tick();
    expect(mockOpenReader).toHaveBeenCalledWith("p1");
    expect(mockCreateTab).not.toHaveBeenCalled();
  });

  it("opens any other file's bytes in a new tab through a blob URL", async () => {
    mockBytes.set("papers/ml/p1/notes.txt", new TextEncoder().encode("hello"));
    const { ui } = await setup();
    ui.post({ type: "paper.openFile", id: "p1", name: "notes.txt" });
    await tick();
    expect(URL.createObjectURL).toHaveBeenCalled();
    expect(mockCreateTab).toHaveBeenCalledWith({ url: "blob:file" });
    expect(mockOpenReader).not.toHaveBeenCalled();
  });
});

describe("6.4b paper.openFile on the site", () => {
  afterEach(() => { mockOnSite = false; });

  it("6.4b opens another file's blob URL with window.open and never calls bx.tabs", async () => {
    mockOnSite = true;
    // This file runs in node, which has no window.
    const openSpy = jest.fn();
    (globalThis as { window?: unknown }).window = { open: openSpy };
    try {
      mockBytes.set("papers/ml/p1/notes.txt", new TextEncoder().encode("hello"));
      const { ui } = await setup();
      ui.post({ type: "paper.openFile", id: "p1", name: "notes.txt" });
      await tick();
      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(openSpy.mock.calls[0]![0]).toBe("blob:file");
      expect(mockCreateTab).not.toHaveBeenCalled();
    } finally { delete (globalThis as { window?: unknown }).window; }
  });
});

describe("paper.selected", () => {
  it("is handled silently", async () => {
    const { ui, received, logs } = await setup();
    ui.post({ type: "paper.selected", ids: ["p1"] });
    ui.post({ type: "paper.selected", ids: [] });
    await tick();
    expect(logs.filter((l) => l[2] === "Unhandled library UI message")).toEqual([]);
    expect(received).toEqual([]);
  });
});

describe("sources of other kinds", () => {
  const opened = (): string[] => (URL.createObjectURL as jest.Mock).mock.calls.map(([blob]) => (blob as Blob).type);
  beforeEach(() => { (URL.createObjectURL as jest.Mock).mockClear(); mockBytes.clear(); });

  it("never opens a stored page as HTML or SVG, whose scripts would run with this page's rights", async () => {
    const { ui } = await setup();
    const html = new TextEncoder().encode("<script>alert(1)</script>");
    for (const name of ["page.html", "figure.svg", "page.xhtml", "noextension"]) {
      mockBytes.set(`papers/w1/${name}`, html);
      ui.post({ type: "paper.openFile", id: "w1", name });
      await tick();
    }
    expect(opened()).toEqual(Array(4).fill("text/plain;charset=utf-8"));
  });

  it("opens a page's stored text and the files a dataset declares, and says when there is none", async () => {
    const { ui, received } = await setup();
    mockBytes.set("papers/w1/page.md", new TextEncoder().encode("# Page"));
    mockBytes.set("papers/d1/t/a.csv", new TextEncoder().encode("x"));
    ui.post({ type: "source.open", id: "w1" });
    ui.post({ type: "source.open", id: "d1", file: "t/a.csv" });
    await tick();
    expect(opened()).toHaveLength(2);
    ui.post({ type: "source.open", id: "d1", file: "metadata.yaml" });
    await tick();
    expect(opened()).toHaveLength(2);
    expect(received).toContainEqual({ type: "notice", kind: "info", text: "The library has no stored text of this source." });
  });
});
