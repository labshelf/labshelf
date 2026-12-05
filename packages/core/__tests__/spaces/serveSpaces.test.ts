// Tests that serveSpaces answers the page from the Space store and host port, re-posts on changes and reports failures.
import { createLoopbackTransport } from "../../src/libraryUi/protocol/index";
import type { ILogger } from "../../src/ports/index";
import { serveSpaces, type HostToSpaces, type SpacesHostPort, type SpacesToHost } from "../../src/spaces/index";
import { seededFixture } from "./store/spaceStoreFixture";
import { library } from "./viewModel/viewFixture";
import { type CellRequest, type CellResult } from "../../src/qmd/compute/index";
import type { NoteFileReply, NoteFileRequest } from "../../src/qmd/noteFiles";
import { answerSpaceNoteFile } from "../../src/spaces/serveSpaces";
import type { PaperObjectsPort } from "../../src/paperObjects/index";

const base = { version: 1, name: "Thesis", folders: [], papers: [{ id: "p1" }], projects: ["proj"], dates: [] };
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function setup(overrides: Partial<SpacesHostPort> = {}, author?: string | (() => string), extra: { paperObjects?: PaperObjectsPort } = {}) {
  const f = await seededFixture({ thesis: base });
  await f.store.reload();
  let libraryChanged: () => void = () => undefined;
  const port: SpacesHostPort = {
    library: () => library({ id: "p1", title: "Attention", status: "done" }),
    onLibraryChange: (listener) => { libraryChanged = listener; return () => undefined; },
    projects: jest.fn(async () => [{ projectId: "proj", title: "Paper draft", deadline: "2026-11-05", available: true }]),
    onProjectsChange: () => () => undefined,
    openPaper: jest.fn(async () => undefined),
    selectPaper: jest.fn(async () => undefined),
    openProject: jest.fn(async () => undefined),
    openSpace: jest.fn(async () => undefined),
    openCatalog: jest.fn(async () => undefined),
    saveFile: jest.fn(async () => undefined),
    ...overrides,
  };
  const { ui, host } = createLoopbackTransport<SpacesToHost, HostToSpaces>();
  const posted: HostToSpaces[] = [];
  ui.subscribe((message) => posted.push(message));
  const logger: ILogger = {
    log: async (level, _module, message, context) => { f.logs.push({ level, message, context }); },
    error: async (_module, error) => { f.logs.push({ level: "ERROR", message: String(error) }); },
  };
  const stop = serveSpaces(host, { store: f.store, port, logger, today: () => "2026-11-01", ...(author ? { author } : {}), ...extra });
  return { f, port, ui, posted, stop, libraryChanged: () => libraryChanged() };
}

describe("serveSpaces", () => {
  it("posts the catalog after a catalog ready", async () => {
    const { ui, posted } = await setup();
    ui.post({ type: "ready", view: "catalog" });
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: "catalog", rows: [{ id: "thesis", name: "Thesis", reading: { done: 1, total: 1 } }] });
  });

  it("posts the open Space with its overview, papers tree, glossary and projects", async () => {
    const { ui, posted } = await setup();
    ui.post({ type: "ready", view: "space", id: "thesis" });
    await settle();
    expect(posted.map((m) => m.type).sort()).toEqual(["space", "spaceDiscussions", "spaceNotes"]);
    const message = posted.find((m) => m.type === "space") as Extract<HostToSpaces, { type: "space" }>;
    expect(message.type).toBe("space");
    expect(message.space.name).toBe("Thesis");
    expect(message.overview.timeline).toMatchObject([{ kind: "deadline", fromProject: true, date: "2026-11-05" }]);
    expect(message.papers.papers).toMatchObject([{ id: "p1", title: "Attention" }]);
    expect(message.glossary).toEqual({ terms: [], view: { own: [], suggestions: [] } });
    expect(message.projects).toMatchObject([{ projectId: "proj" }]);
  });

  it("runs a mutation on the store and re-posts the open view once", async () => {
    const { f, ui, posted } = await setup();
    ui.post({ type: "ready", view: "catalog" });
    await settle();
    ui.post({ type: "renameSpace", id: "thesis", name: "Dissertation" });
    await settle();
    expect(await f.store.read("thesis")).toMatchObject({ space: { name: "Dissertation" } });
    expect(posted).toHaveLength(2);
    expect(posted[1]).toMatchObject({ type: "catalog", rows: [{ name: "Dissertation" }] });
  });

  it("archives, trashes and empties the Trash, reposting the catalog with the place of each row", async () => {
    const { f, ui, posted } = await setup();
    ui.post({ type: "ready", view: "catalog" });
    await settle();
    expect(posted[0]).toMatchObject({ type: "catalog", rows: [{ id: "thesis", place: "spaces" }] });
    ui.post({ type: "setArchived", id: "thesis", archived: true });
    await settle();
    expect(posted.at(-1)).toMatchObject({ type: "catalog", rows: [{ id: "thesis", place: "archived" }] });
    ui.post({ type: "setTrashed", id: "thesis", trashed: true });
    await settle();
    expect(posted.at(-1)).toMatchObject({ type: "catalog", rows: [{ id: "thesis", place: "trash" }] });
    ui.post({ type: "emptyTrash" });
    await settle();
    expect(f.fs.trashed).toEqual([expect.stringMatching(/spaces\/thesis$/)]);
    expect(posted.at(-1)).toEqual({ type: "catalog", rows: [] });
    expect(posted.filter((m) => m.type === "error")).toEqual([]);
  });

  it("sets and clears a Space icon, reposting the catalog with it", async () => {
    const { f, ui, posted } = await setup();
    ui.post({ type: "ready", view: "catalog" });
    await settle();
    ui.post({ type: "setIcon", id: "thesis", icon: "atom" });
    await settle();
    expect(posted.at(-1)).toMatchObject({ type: "catalog", rows: [{ id: "thesis", icon: "atom" }] });
    ui.post({ type: "setIcon", id: "thesis" });
    await settle();
    expect(Object.hasOwn(await f.json("thesis"), "icon")).toBe(false);
    expect(posted.at(-1)).toMatchObject({ type: "catalog", rows: [{ id: "thesis" }] });
    expect(posted.filter((m) => m.type === "error")).toEqual([]);
  });

  it("re-posts the open Space once after an outside store change", async () => {
    const { f, ui, posted } = await setup();
    ui.post({ type: "ready", view: "space", id: "thesis" });
    await settle();
    await f.store.setPurpose("thesis", "Write it");
    await settle();
    expect(posted.map((m) => m.type).sort()).toEqual(["space", "space", "spaceDiscussions", "spaceDiscussions", "spaceNotes", "spaceNotes"]);
    const spacePosts = posted.filter((m) => m.type === "space");
    expect(spacePosts[1]).toMatchObject({ type: "space", space: { purpose: "Write it" } });
  });

  it("coalesces a burst of library changes into one re-post", async () => {
    const { ui, posted, libraryChanged } = await setup();
    ui.post({ type: "ready", view: "catalog" });
    await settle();
    libraryChanged();
    libraryChanged();
    libraryChanged();
    await settle();
    expect(posted.map((m) => m.type)).toEqual(["catalog", "catalog"]);
  });

  it("posts nothing on changes before the page is ready", async () => {
    const { f, posted } = await setup();
    await f.store.reload();
    await settle();
    expect(posted).toEqual([]);
  });

  it("posts an error with the action label and logs when the port throws", async () => {
    const { f, ui, posted } = await setup({ openPaper: jest.fn(async () => { throw new Error("no reader"); }) });
    ui.post({ type: "openPaper", paperId: "p1" });
    await settle();
    expect(posted).toEqual([{ type: "error", action: "Open paper", message: "Open paper failed: no reader" }]);
    expect(f.logs).toContainEqual(expect.objectContaining({ level: "ERROR", message: "Open paper failed", context: expect.objectContaining({ paperId: "p1", error: "no reader" }) }));
  });

  it("posts an error when the projects cannot be read for the open Space", async () => {
    const { f, ui, posted } = await setup({ projects: jest.fn(async () => { throw new Error("disk gone"); }) });
    ui.post({ type: "ready", view: "space", id: "thesis" });
    await settle();
    expect(posted).toEqual([{ type: "error", action: "Load Space", message: "Load Space failed: disk gone" }]);
    expect(f.logs.some((l) => l.level === "ERROR" && l.context?.["id"] === "thesis")).toBe(true);
  });

  it("posts an error when a store mutation fails", async () => {
    const { ui, posted } = await setup();
    ui.post({ type: "removeDate", id: "missing", dateId: "d1" });
    await settle();
    expect(posted).toMatchObject([{ type: "error", action: "Remove date" }]);
  });

  it("saves the Space as an .ics file through the port", async () => {
    const { ui, port } = await setup();
    ui.post({ type: "exportIcs", id: "thesis" });
    await settle();
    expect(port.saveFile).toHaveBeenCalledWith("thesis.ics", expect.stringContaining("BEGIN:VCALENDAR"));
  });

  it("answers the pickers with the library papers and the host projects", async () => {
    const { ui, posted } = await setup();
    ui.post({ type: "listPapers" });
    ui.post({ type: "listProjects" });
    await settle();
    expect(posted).toEqual([
      { type: "papers", items: [expect.objectContaining({ id: "p1", title: "Attention", status: "done" })] },
      { type: "projects", items: [expect.objectContaining({ projectId: "proj" })] },
    ]);
  });

  it("routes the open actions to the port", async () => {
    const { ui, port } = await setup();
    ui.post({ type: "selectPaper", paperId: "p1" });
    ui.post({ type: "openProject", projectId: "proj" });
    ui.post({ type: "openSpace", id: "thesis", tab: "papers" });
    ui.post({ type: "openCatalog" });
    await settle();
    expect(port.selectPaper).toHaveBeenCalledWith("p1");
    expect(port.openProject).toHaveBeenCalledWith("proj");
    expect(port.openSpace).toHaveBeenCalledWith("thesis", "papers");
    expect(port.openCatalog).toHaveBeenCalled();
  });
});

// Tests that serveSpaces' end space.cellState carries the duration and warnings of the run result, and only that one.
describe("1.2 Space cell runs post the run info", () => {
  const base = { version: 1, name: "Thesis", folders: [], papers: [{ id: "p1" }], projects: [], dates: [] };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const NOTE = "```{python}\n#| label: calc\nprint(1)\n```\n";

  async function setup(runCell: (request: CellRequest, signal: AbortSignal) => Promise<CellResult>) {
    const f = await seededFixture({ thesis: base });
    await f.store.reload();
    const path = await f.store.notes.create("thesis", "Calc");
    const itemId = await f.store.notes.addItem("thesis", path, NOTE);
    const port: SpacesHostPort = {
      library: () => library({ id: "p1", title: "Attention", status: "done" }),
      onLibraryChange: () => () => undefined,
      projects: async () => [],
      onProjectsChange: () => () => undefined,
      openPaper: async () => undefined, selectPaper: async () => undefined, openProject: async () => undefined,
      openSpace: async () => undefined, openCatalog: async () => undefined, saveFile: async () => undefined,
    };
    const { ui, host } = createLoopbackTransport<SpacesToHost, HostToSpaces>();
    const posted: HostToSpaces[] = [];
    ui.subscribe((message) => posted.push(message));
    const logger: ILogger = { log: async () => undefined, error: async () => undefined };
    serveSpaces(host, { store: f.store, port, logger, today: () => "2026-11-01", runCell });
    ui.post({ type: "ready", view: "space", id: "thesis" });
    await settle();
    posted.length = 0;
    return { ui, posted, path, itemId };
  }

  const result = (patch: Record<string, unknown>): CellResult => ({ status: "ok", language: "python", text: "1", durationMs: 11, ...patch }) as unknown as CellResult;
  const cellStates = (posted: HostToSpaces[]) => posted.filter((m) => m.type === "space.cellState");

  async function run(runCell: (request: CellRequest, signal: AbortSignal) => Promise<CellResult>) {
    const { ui, posted, path, itemId } = await setup(runCell);
    ui.post({ type: "space.runCell", path, itemId, label: "calc", code: "print(1)", language: "python", requestId: "r1" });
    await settle();
    return posted;
  }

  describe("space.cellState run info", () => {
    it("1.2c posts the end space.cellState with durationMs and warnings after a run whose result has warnings", async () => {
      const posted = await run(async () => result({ warnings: ["w1", "w2"] }));
      expect(cellStates(posted).at(-1)).toEqual({ type: "space.cellState", requestId: "r1", state: "done", durationMs: 11, warnings: ["w1", "w2"] });
    });

    it("1.2c posts the running space.cellState without run info", async () => {
      const posted = await run(async () => result({ warnings: ["w1"] }));
      expect(cellStates(posted)[0]).toEqual({ type: "space.cellState", requestId: "r1", state: "running" });
    });

    it("1.2c posts the duration but no warnings property when the result has no warnings", async () => {
      const posted = await run(async () => result({}));
      const last = cellStates(posted).at(-1)!;
      expect(last).toEqual({ type: "space.cellState", requestId: "r1", state: "done", durationMs: 11 });
      expect(last).not.toHaveProperty("warnings");
    });

    it("1.2c posts the error end state with the duration for an error result", async () => {
      const posted = await run(async () => result({ status: "error", error: "boom", text: undefined, durationMs: 4 }));
      expect(cellStates(posted).at(-1)).toEqual({ type: "space.cellState", requestId: "r1", state: "error", durationMs: 4 });
    });
  });
});

// Spec 4.1b: answerSpaceNoteFile calls the optional options.noteFiles hook and posts its reply, and posts the error reply without it.
const NOTE_FILE_READ: NoteFileRequest = { type: "noteFile.read", requestId: "q1", path: "assets/c.csv" };

type SpaceNoteFileOptions = Parameters<typeof answerSpaceNoteFile>[0];

describe("answerSpaceNoteFile", () => {
  it("4.1b calls options.noteFiles with the spaceId, the note path and the request, and posts the reply", async () => {
    const hook = jest.fn(async (_spaceId: string, _notePath: string, request: NoteFileRequest): Promise<NoteFileReply> => ({ type: "noteFile.reply", requestId: request.requestId, base64: "dCx2" }));
    const post = jest.fn();
    await answerSpaceNoteFile({ noteFiles: hook } as SpaceNoteFileOptions, { spaceId: "thesis", path: "notes/lab.qmd", request: NOTE_FILE_READ }, post);
    expect(hook).toHaveBeenCalledTimes(1);
    expect(hook).toHaveBeenCalledWith("thesis", "notes/lab.qmd", NOTE_FILE_READ);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({ type: "noteFile.reply", requestId: "q1", base64: "dCx2" });
  });

  it("4.1b posts the hook's error reply as it is", async () => {
    const hook = async (_s: string, _p: string, request: NoteFileRequest): Promise<NoteFileReply> => ({ type: "noteFile.reply", requestId: request.requestId, error: "disk full" });
    const post = jest.fn();
    const request: NoteFileRequest = { type: "noteFile.write", requestId: "q2", path: "assets/c.csv", base64: "YQ==" };
    await answerSpaceNoteFile({ noteFiles: hook } as SpaceNoteFileOptions, { spaceId: "thesis", path: "discussions/risks.qmd", request }, post);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({ type: "noteFile.reply", requestId: "q2", error: "disk full" });
  });

  it("4.1b without the hook it posts the error reply 'Note files are not supported here yet' with the requestId", async () => {
    const post = jest.fn();
    await answerSpaceNoteFile({} as SpaceNoteFileOptions, { spaceId: "thesis", path: "notes/lab.qmd", request: NOTE_FILE_READ }, post);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({ type: "noteFile.reply", requestId: "q1", error: "Note files are not supported here yet" });
  });
});

describe("serveSpaces discussions edits and author", () => {
  it("stamps edited on a discussions edit, not on a cell output write, and keeps a renamed topic's status", async () => {
    const { f, ui } = await setup();
    ui.post({ type: "ready", view: "space", id: "thesis" });
    await settle();
    const path = await f.store.discussions.create("thesis", "Loss", "Which one?", "Ana");
    await f.store.discussions.setStatus("thesis", path, "resolved");
    const id = await f.store.discussions.addMessage("thesis", path, "first", "Ana");
    await f.store.discussions.editMessage("thesis", path, id, "cell output write");
    expect((await f.store.discussions.read("thesis", path))[1]!.edited).toBeUndefined();
    ui.post({ type: "editSpaceItem", spaceId: "thesis", path, id, body: "changed" });
    await settle();
    const edited = (await f.store.discussions.read("thesis", path))[1]!;
    expect(edited.body).toContain("changed");
    expect(Number.isNaN(Date.parse(edited.edited ?? ""))).toBe(false);
    const topic = (await f.store.discussions.read("thesis", path))[0]!;
    ui.post({ type: "editSpaceItem", spaceId: "thesis", path, id: topic.id, body: "# New title\n\nWhich one?" });
    await settle();
    const [entry] = await f.store.discussions.list("thesis");
    expect(entry).toMatchObject({ title: "New title", status: "resolved" });
  });

  it("reads an author getter on every use", async () => {
    let name = "Ana";
    const { f, ui } = await setup({}, () => name);
    ui.post({ type: "ready", view: "space", id: "thesis" });
    await settle();
    ui.post({ type: "createSpaceThread", spaceId: "thesis", title: "First", body: "" });
    await settle();
    name = "Bo";
    ui.post({ type: "createSpaceThread", spaceId: "thesis", title: "Second", body: "" });
    await settle();
    const threads = await f.store.discussions.list("thesis");
    const second = threads.find((t) => t.title === "Second")!;
    expect((await f.store.discussions.read("thesis", second.path))[0]!.author).toBe("Bo");
    ui.post({ type: "addSpaceItem", spaceId: "thesis", path: second.path, body: "hi" });
    await settle();
    expect((await f.store.discussions.read("thesis", second.path)).at(-1)!.author).toBe("Bo");
    const first = threads.find((t) => t.title === "First")!;
    expect((await f.store.discussions.read("thesis", first.path))[0]!.author).toBe("Ana");
  });
});

describe("serveSpaces paperObjects", () => {
  const request = { type: "paperObjects.request" as const, requestId: "r1", call: { op: "papers" as const, query: "att" } };
  const papers = [{ id: "p1", citeKey: null, title: "Attention", authors: "", year: null }];

  it("announces hasPaperObjects only with the port and answers space.paperObjects through it", async () => {
    const port = { papers: jest.fn(async () => papers) } as unknown as PaperObjectsPort;
    const { ui, posted } = await setup({}, undefined, { paperObjects: port });
    ui.post({ type: "ready", view: "space", id: "thesis" });
    await settle();
    expect(posted.find((m) => m.type === "space")).toMatchObject({ hasPaperObjects: true });
    ui.post({ type: "space.paperObjects", request });
    await settle();
    expect(port.papers).toHaveBeenCalledWith("att");
    expect(posted.at(-1)).toEqual({ type: "paperObjects.reply", requestId: "r1", value: papers });
  });

  it("without the port, does not announce it and answers that From paper is not available", async () => {
    const { ui, posted } = await setup();
    ui.post({ type: "ready", view: "space", id: "thesis" });
    await settle();
    expect(posted.find((m) => m.type === "space")).not.toHaveProperty("hasPaperObjects");
    ui.post({ type: "space.paperObjects", request });
    await settle();
    expect(posted.at(-1)).toEqual({ type: "paperObjects.reply", requestId: "r1", error: "From paper is not available here." });
  });
});

describe("serveSpaces glossary inheritance", () => {
  const entry = (id: string, term: string, extra: Record<string, unknown> = {}) => ({ id, term, definition: `${term} def`, extra: {}, ...extra });
  const glossary = (...terms: ReturnType<typeof entry>[]) => ({ terms, invalidTerms: [], extra: {} });
  const ports: Partial<SpacesHostPort> = {
    paperGlossary: async (paperId) => paperId === "p1" ? glossary(entry("a", "learning rate", { symbol: "\\eta", kind: "symbol", anchor: { page: 4 } })) : null,
    projectGlossary: async (projectId) => projectId === "proj" ? glossary(entry("c", "Learning rate"), entry("d", "dropout")) : null,
  };
  const own = async (f: Awaited<ReturnType<typeof setup>>["f"]) => (await f.store.readGlossary("thesis")).glossary.terms;
  const errors = (posted: HostToSpaces[]) => posted.filter((m) => m.type === "error");

  it("carries the terms and the composed view, with suggestions from the papers and linked projects", async () => {
    const { ui, posted } = await setup(ports);
    ui.post({ type: "ready", view: "space", id: "thesis" });
    await settle();
    const message = posted.find((m) => m.type === "space") as Extract<HostToSpaces, { type: "space" }>;
    expect(message.glossary.terms).toEqual([]);
    expect(message.glossary.view?.suggestions.map((g) => g.sources.map((s) => [s.sourceId, s.label]))).toEqual([
      [["p1", "Attention"], ["proj", "Paper draft"]], [["proj", "Paper draft"]],
    ]);
  });

  it("adoptTerm writes an own entry whose source is the paper and its term", async () => {
    const { f, ui, posted } = await setup(ports);
    ui.post({ type: "adoptTerm", id: "thesis", sourceId: "p1", termId: "a" });
    await settle();
    expect(errors(posted)).toEqual([]);
    expect(await own(f)).toEqual([expect.objectContaining({ term: "learning rate", symbol: "\\eta", source: expect.objectContaining({ paperId: "p1", termId: "a", page: 4 }) })]);
  });

  it("refuses to adopt an entry that is not in the composed sources", async () => {
    const { f, ui, posted } = await setup(ports);
    ui.post({ type: "adoptTerm", id: "thesis", sourceId: "p1", termId: "zz" });
    ui.post({ type: "adoptTerm", id: "thesis", sourceId: "p9", termId: "a" });
    await settle();
    expect(errors(posted)).toMatchObject([{ action: "Adopt term" }, { action: "Adopt term" }]);
    expect(await own(f)).toEqual([]);
  });

  it("refuses to adopt without the ports", async () => {
    const { f, ui, posted } = await setup();
    ui.post({ type: "adoptTerm", id: "thesis", sourceId: "p1", termId: "a" });
    await settle();
    expect(errors(posted)).toMatchObject([{ action: "Adopt term" }]);
    expect(await own(f)).toEqual([]);
  });

  it("hideSuggestion writes a hidden stub, and the suggestion stops showing", async () => {
    const { f, ui, posted } = await setup(ports);
    ui.post({ type: "ready", view: "space", id: "thesis" });
    await settle();
    ui.post({ type: "hideSuggestion", id: "thesis", key: "dropout", label: "dropout" });
    await settle();
    expect(errors(posted)).toEqual([]);
    expect(await own(f)).toEqual([expect.objectContaining({ term: "dropout", hidden: true, definition: "" })]);
    const last = posted.filter((m) => m.type === "space").at(-1) as Extract<HostToSpaces, { type: "space" }>;
    expect(last.glossary.view?.suggestions.map((g) => g.label)).toEqual(["learning rate"]);
  });

  it("overrideTerm marks the patched field of an adopted entry overridden", async () => {
    const { f, ui, posted } = await setup(ports);
    ui.post({ type: "adoptTerm", id: "thesis", sourceId: "p1", termId: "a" });
    await settle();
    const [adopted] = await own(f);
    ui.post({ type: "overrideTerm", id: "thesis", termId: adopted!.id, patch: { definition: "Mine" } });
    await settle();
    expect(errors(posted)).toEqual([]);
    expect(await own(f)).toEqual([expect.objectContaining({ definition: "Mine", overridden: ["definition"] })]);
  });

  it("refuses to override a term that is not in the glossary", async () => {
    const { f, ui, posted } = await setup(ports);
    ui.post({ type: "overrideTerm", id: "thesis", termId: "nope", patch: { definition: "Mine" } });
    await settle();
    expect(errors(posted)).toMatchObject([{ action: "Override term" }]);
    expect(await own(f)).toEqual([]);
  });

  it("refuses adoptTerm, hideSuggestion and overrideTerm while the glossary is read-only", async () => {
    const { f, ui, posted } = await setup(ports);
    const path = "/lib/spaces/thesis/glossary.json";
    await f.fs.writeText(path, "[1]");
    ui.post({ type: "adoptTerm", id: "thesis", sourceId: "p1", termId: "a" });
    ui.post({ type: "hideSuggestion", id: "thesis", key: "dropout", label: "dropout" });
    ui.post({ type: "overrideTerm", id: "thesis", termId: "t1", patch: { definition: "Mine" } });
    await settle();
    expect(errors(posted).map((m) => (m as { action: string }).action).sort()).toEqual(["Adopt term", "Hide suggestion", "Override term"]);
    expect(await f.fs.readText(path)).toBe("[1]");
  });

  it("updateTerm keeps the entry fields a term draft does not carry", async () => {
    const { f, ui, posted } = await setup(ports);
    await f.putGlossary("thesis", { version: 1, terms: [{
      id: "t1", term: "lr", definition: "old", kind: "symbol", aliases: ["LR"], origin: "auto", confidence: 0.5,
      anchor: { page: 2 }, source: { paperId: "p1", termId: "a", page: 2 }, overridden: ["definition"], edited: true,
    }] });
    ui.post({ type: "updateTerm", id: "thesis", termId: "t1", term: { term: "lr", definition: "new", source: { paperId: "p1", page: 2 } } });
    await settle();
    expect(errors(posted)).toEqual([]);
    expect(await own(f)).toEqual([expect.objectContaining({
      definition: "new", kind: "symbol", aliases: ["LR"], origin: "auto", confidence: 0.5,
      anchor: expect.objectContaining({ page: 2 }), source: expect.objectContaining({ paperId: "p1", termId: "a", page: 2 }),
      overridden: ["definition"], edited: true,
    })]);
  });
});
