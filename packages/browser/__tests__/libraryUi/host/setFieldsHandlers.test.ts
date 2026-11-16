/** The library page host's answer to paper.setFields: disk first through the mutations, then a refresh. */
const mockCreateTab = jest.fn();
jest.mock("../../../src/platform", () => ({
  watchVisibility: () => () => undefined,
  sendRuntime: jest.fn(),
  bx: { tabs: { create: (...a: unknown[]) => mockCreateTab(...a) }, runtime: { sendMessage: jest.fn(), onMessage: { addListener: jest.fn(), removeListener: jest.fn() } } },
}));

const mockMutations = { setFields: jest.fn() };
const mockBytes = new Map<string, Uint8Array>();
jest.mock("../../../src/storage", () => ({
  createLibraryMutations: () => mockMutations,
  listCachedPaperRecords: async () => [{ id: "p1", title: "P1", citeKey: "p1", path: "papers/ml/p1", status: "unread" }],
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

import { createLoopbackTransport, type HostToUi } from "@labshelf/core";
import { attachLibraryHost } from "../../../src/libraryUi/host";

const tick = () => new Promise((resolve) => setImmediate(resolve));

async function setup(usedIn?: unknown) {
  const { ui, host } = createLoopbackTransport();
  const received: HostToUi[] = [];
  const logs: Array<[string, string, string]> = [];
  const log = {
    log: async (level: string, scope: string, message: string) => { logs.push([level, scope, message]); },
    error: async (scope: string) => { logs.push(["ERROR", scope, ""]); },
  };
  attachLibraryHost(host, { log: log as never, ...(usedIn ? { usedIn: usedIn as never } : {}), shareRelay: { requireRelay: async () => undefined, connectedRelay: async () => undefined } });
  ui.subscribe((m) => received.push(m));
  ui.post({ type: "ready" });
  for (let i = 0; i < 5; i++) await tick();
  received.length = 0;
  logs.length = 0;
  return { ui, received, logs, types: () => received.map((m) => m.type) };
}


beforeAll(() => {
  (globalThis as { document?: unknown }).document = { addEventListener: jest.fn(), removeEventListener: jest.fn(), visibilityState: "visible" };
});

afterAll(() => {
  delete (globalThis as { document?: unknown }).document;
});

beforeEach(() => { mockMutations.setFields.mockReset(); });

describe("paper.setFields", () => {
  it("writes the patch to the paper's folder, then pushes the library and the details again", async () => {
    mockMutations.setFields.mockResolvedValue({ id: "p1" });
    const { ui, types } = await setup();
    ui.post({ type: "paper.setFields", id: "p1", fields: { year: 2001, journal: null } });
    for (let i = 0; i < 10; i++) await tick();
    expect(mockMutations.setFields).toHaveBeenCalledWith(expect.objectContaining({ id: "p1", path: "papers/ml/p1" }), { year: 2001, journal: null });
    expect(types()).toContain("snapshot");
    expect(types()).not.toContain("notice");
  });

  it("tells the user when the folder holds no paper", async () => {
    mockMutations.setFields.mockResolvedValue(undefined);
    const { ui, received } = await setup();
    ui.post({ type: "paper.setFields", id: "p1", fields: { title: "New" } });
    for (let i = 0; i < 10; i++) await tick();
    expect(received).toContainEqual(expect.objectContaining({ type: "notice", kind: "error" }));
  });
});

// A Space note linking to the paper, through the rename IO the page gives (only Space notes here: no projects, no paper notes).
function spaceRename(body: string) {
  const edits: string[] = [];
  const spaceNotes = {
    list: async () => [{ path: "n.qmd" }],
    read: async () => [{ id: "i1", body }],
    editItem: async (_s: string, path: string, item: string, text: string) => { edits.push(`${path}/${item}:${text}`); },
  };
  const notes = {
    papers: async () => [], paperIdsWithNotes: async () => [], paperNotesText: async () => null,
    projects: async () => [], projectNotes: async () => [], readProjectFile: async () => "",
    spaces: () => [{ state: "ready", space: { id: "s1", name: "S" } }], spaceNotes, warn: () => {},
  };
  const io = { project: { fs: {}, paths: {}, logger: { log: async () => {} } }, open: {}, notes, spaceNotes, writeProjectFile: jest.fn() };
  return { usedIn: { citeKeyRename: () => io }, edits };
}

describe("cite key rename", () => {
  it("answers paper.citeKeyUses with zeros where the page gives no rename IO", async () => {
    const { ui, received } = await setup();
    ui.post({ type: "paper.citeKeyUses", id: "p1" });
    for (let i = 0; i < 10; i++) await tick();
    expect(received).toContainEqual({ type: "citeKeyUses", id: "p1", citations: 0, files: 0, notes: 0 });
  });

  it("counts the notes linking to the key", async () => {
    const { usedIn } = spaceRename("see labshelf:p1#p3");
    const { ui, received } = await setup(usedIn);
    ui.post({ type: "paper.citeKeyUses", id: "p1" });
    for (let i = 0; i < 10; i++) await tick();
    expect(received).toContainEqual({ type: "citeKeyUses", id: "p1", citations: 0, files: 0, notes: 1 });
  });

  it("rewrites the links after saving a new key with updateReferences", async () => {
    mockMutations.setFields.mockResolvedValue({ id: "p1" });
    const { usedIn, edits } = spaceRename("see labshelf:p1#p3");
    const { ui, received } = await setup(usedIn);
    ui.post({ type: "paper.setFields", id: "p1", fields: { citeKey: "new2020" }, updateReferences: true });
    for (let i = 0; i < 20; i++) await tick();
    expect(edits).toEqual(["n.qmd/i1:see labshelf:new2020#p3"]);
    expect(received).toContainEqual(expect.objectContaining({ type: "notice", kind: "ok", text: "Updated 1 note." }));
  });

  it("leaves the links when updateReferences is not set", async () => {
    mockMutations.setFields.mockResolvedValue({ id: "p1" });
    const { usedIn, edits } = spaceRename("see labshelf:p1");
    const { ui } = await setup(usedIn);
    ui.post({ type: "paper.setFields", id: "p1", fields: { citeKey: "new2020" } });
    for (let i = 0; i < 20; i++) await tick();
    expect(edits).toEqual([]);
  });
});
