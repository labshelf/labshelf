/** The library page host's Used in section: the lists in the details, the rebuild after a change and the three open messages. */
import type { HostToUi, NoteSource, PaperRecord, SpaceReadResult, UiToHost } from "@labshelf/core";
import { clearFakeDb, putFile } from "../../support/fakeIdb";

jest.mock("idb", () => ({ openDB: async () => require("../../support/fakeIdb").fakeDb }));

const mockApi = {
  runtime: { sendMessage: jest.fn(async () => undefined), onMessage: { addListener: jest.fn(), removeListener: jest.fn() } },
  downloads: { download: jest.fn(async () => 1) },
};
jest.mock("../../../src/platform", () => ({
  bx: mockApi,
  watchVisibility: () => () => undefined,
  sendRuntime: async (message: never) => (mockApi.runtime.sendMessage as jest.Mock)(message),
  downloadTextFile: jest.fn(async () => undefined),
  createBrowserLogger: () => ({ log: async () => undefined, error: async () => undefined }),
}));
jest.mock("../../../src/capture", () => ({ attachPdfToPaper: jest.fn() }));
jest.mock("../../../src/libraryUi/reader/readerTabs", () => ({ openReader: jest.fn() }));

import { createLoopbackTransport } from "@labshelf/core";
import { attachLibraryHost } from "../../../src/libraryUi/host";
import { createUsedIn, openNote, type UsedInSource } from "../../../src/libraryUi/host/usedIn";
import { writeCachedPaperRecord } from "../../../src/storage/records";

const PAPER: PaperRecord = { id: "smith2020", title: "A Paper", citeKey: "smith2020", path: "papers/smith2020", status: "unread", authors: ["Smith, Jane"], year: 2020 };
const log = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };
const relay = { requireRelay: async () => undefined, connectedRelay: async () => undefined };
const flush = async (): Promise<void> => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };

const readySpace = { state: "ready", space: { id: "ml", name: "ML", papers: [{ id: "smith2020" }], folders: [], dates: [], archived: false } } as unknown as SpaceReadResult<unknown>;

/** A source whose one project note links to the paper; `spaces` and the backlinks are what the test sets. */
function makeSource(over: Partial<UsedInSource> = {}): UsedInSource & { listener: () => void; openProjectFile: jest.Mock } {
  const holder = { listener: (): void => undefined };
  const notes: NoteSource = {
    papers: async () => [PAPER],
    paperIdsWithNotes: async () => [],
    paperNotesText: async () => null,
    projects: async () => [{ kind: "ready", folder: "projects/p", settings: { id: "p", title: "Thesis" } }] as never,
    projectNotes: async () => ["notes/plan.qmd"],
    readProjectFile: async () => "# Plan\n\n[Smith](labshelf:smith2020)\n",
    spaces: () => [readySpace],
    spaceNotes: { list: async () => [], read: async () => [] },
    warn: jest.fn(),
  };
  const source = {
    get listener() { return holder.listener; },
    notes,
    backlinks: async () => new Map([["smith2020", [{ project: "p", file: "main.qmd", line: 4, section: "Intro" }]]]),
    spaces: () => [readySpace],
    available: () => true,
    watch: (listener: () => void) => { holder.listener = listener; return () => undefined; },
    openProjectFile: jest.fn(),
    ...over,
  };
  return source as never;
}

function start(options: Partial<Parameters<typeof attachLibraryHost>[1]>) {
  const { ui, host } = createLoopbackTransport();
  const received: HostToUi[] = [];
  ui.subscribe((m) => received.push(m));
  attachLibraryHost(host, { log, shareRelay: relay, ...options });
  const send = async (m: UiToHost): Promise<void> => { ui.post(m); await flush(); };
  const last = <T extends HostToUi["type"]>(type: T) => received.filter((m): m is Extract<HostToUi, { type: T }> => m.type === type).at(-1);
  return { send, last, received };
}

async function seedLibrary(): Promise<void> {
  putFile("papers/smith2020/metadata.yaml", "title: A Paper\nstatus: unread\ncitekey: smith2020\nyear: 2020\nauthors:\n  - Smith, Jane\n");
  putFile(".research/papers/smith2020/data.json", JSON.stringify({ annotations: [], theme: "auto" }));
  await writeCachedPaperRecord({ ...PAPER, hasPdf: false }, PAPER.path);
}

beforeAll(() => {
  (globalThis as { document?: unknown }).document = { addEventListener: jest.fn(), removeEventListener: jest.fn(), visibilityState: "visible" };
});
afterAll(() => { delete (globalThis as { document?: unknown }).document; });
beforeEach(() => {
  clearFakeDb();
  jest.clearAllMocks();
});

describe("paper.details Used in", () => {
  it("lists the projects, notes and Spaces that use the paper when the page has Spaces and Projects", async () => {
    await seedLibrary();
    const openSpace = jest.fn();
    const app = start({ spaces: { store: {} as never, port: { openSpace } }, usedIn: makeSource() });
    await app.send({ type: "ready" });
    await app.send({ type: "paper.details", id: "smith2020" });
    const used = app.last("details")?.details.usedIn;
    expect(used?.projects).toEqual([{ project: "p", file: "main.qmd", line: 4, section: "Intro" }]);
    expect(used?.notes).toEqual([{ ref: { kind: "project", id: "p", file: "notes/plan.qmd" }, title: "Plan", place: "Thesis", links: 1 }]);
    expect(used?.spaces.map((s) => s.id)).toEqual(["ml"]);
  });

  it("leaves usedIn out when the page has no Spaces", async () => {
    await seedLibrary();
    const app = start({ usedIn: makeSource() });
    await app.send({ type: "ready" });
    await app.send({ type: "paper.details", id: "smith2020" });
    expect(app.last("details")?.details).not.toHaveProperty("usedIn");
  });

  it("leaves usedIn out while the page cannot open projects", async () => {
    await seedLibrary();
    const app = start({ spaces: { store: {} as never, port: { openSpace: jest.fn() } }, usedIn: makeSource({ available: () => false }) });
    await app.send({ type: "ready" });
    await app.send({ type: "paper.details", id: "smith2020" });
    expect(app.last("details")?.details).not.toHaveProperty("usedIn");
  });
});

describe("the open messages", () => {
  it("opens a project source at its line, a project note at its file, a Space at its papers and a paper's notes", async () => {
    const openSpace = jest.fn(async () => undefined);
    const openPaperNotes = jest.fn();
    const usedIn = makeSource();
    const app = start({ spaces: { store: {} as never, port: { openSpace } }, usedIn, openPaperNotes });
    await app.send({ type: "project.openSource", project: "p", file: "main.qmd", line: 7 });
    expect(usedIn.openProjectFile).toHaveBeenCalledWith("p", "main.qmd", 7);
    await app.send({ type: "note.open", ref: { kind: "project", id: "p", file: "notes/plan.qmd" } });
    expect(usedIn.openProjectFile).toHaveBeenLastCalledWith("p", "notes/plan.qmd");
    await app.send({ type: "note.open", ref: { kind: "space", id: "ml", file: "notes/a.qmd" } });
    expect(openSpace).toHaveBeenLastCalledWith("ml", "notes");
    await app.send({ type: "note.open", ref: { kind: "paper", id: "smith2020" } });
    expect(openPaperNotes).toHaveBeenCalledWith("smith2020");
    await app.send({ type: "space.open", id: "ml" });
    expect(openSpace).toHaveBeenLastCalledWith("ml", "papers");
  });

  it("opens nothing on a page without Spaces", async () => {
    const usedIn = makeSource();
    const app = start({ usedIn });
    await app.send({ type: "note.open", ref: { kind: "project", id: "p", file: "notes/plan.qmd" } });
    expect(usedIn.openProjectFile).not.toHaveBeenCalled();
  });
});

describe("createUsedIn", () => {
  it("scans the notes once for many papers and posts again only when a rebuild differs", async () => {
    const source = makeSource();
    const reads = jest.spyOn(source.notes, "readProjectFile");
    const changed = jest.fn();
    const usedIn = createUsedIn(source, log, changed, 0);
    await usedIn.of(PAPER);
    await usedIn.of({ ...PAPER, id: "other", citeKey: "other" });
    expect(reads).toHaveBeenCalledTimes(1);
    source.listener();
    await flush();
    expect(changed).not.toHaveBeenCalled();
    reads.mockResolvedValue("# Plan\n\n[Smith](labshelf:smith2020) and [again](labshelf:smith2020)\n");
    source.listener();
    await flush();
    expect(changed).toHaveBeenCalledTimes(1);
    expect((await usedIn.of(PAPER))?.notes[0]?.links).toBe(2);
  });

  it("builds nothing for a change before the first request", async () => {
    const source = makeSource();
    const reads = jest.spyOn(source.notes, "readProjectFile");
    createUsedIn(source, log, jest.fn(), 0);
    source.listener();
    await flush();
    expect(reads).not.toHaveBeenCalled();
  });
});

describe("openNote", () => {
  it("ignores a paper's notes when the page cannot open them", () => {
    expect(() => openNote({ kind: "paper", id: "x" }, { openProjectFile: jest.fn(), openSpace: jest.fn() })).not.toThrow();
  });
});
