// Tests the All projects library: where each project is listed, its build, share facts and detail, what its mutations write, and the papers it adds to a bibliography.
import { libraryHarness, readyEntry } from "../../../support/projectLibraryHarness";

const readProjectPaneContent = jest.fn(async (_context: unknown, request: { id: string }) => ({ id: request.id, bibEntries: [] }));
const readers = { paneContent: readProjectPaneContent as never };

const A = "/lib/projects/a";

function setup() {
  const entries = [
    readyEntry(A, { settings: { id: "a", format: "latex", target: { venue: "NeurIPS", deadline: "2027-05-01" } } }),
    readyEntry("/lib/projects/b", { settings: { id: "b", format: "typst", archived: true, title: "Bee" } }),
    readyEntry("/lib/projects/c", { settings: { id: "c", format: "latex", trashed: "2026-01-01T00:00:00.000Z" } }),
    { kind: "broken" as const, folder: "/lib/projects/d", location: "library" as const, reason: "no labshelf.yaml" },
  ];
  const harness = libraryHarness(entries, { readers });
  harness.outcomes.last.mockImplementation((folder) => (folder === A ? { ok: true, at: new Date(7000) } : undefined));
  return harness;
}

describe("createProjectLibrary", () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it("lists each project in its place with its title, build and target", async () => {
    const rows = await setup().library.list();
    expect(rows.map((row) => [row.title, row.place, row.build?.state])).toEqual([
      ["a", "projects", "ok"], ["Bee", "archived", "never"], ["c", "trash", "never"], ["d", "projects", undefined],
    ]);
    expect(rows[0]).toMatchObject({ build: { state: "ok", at: 7000 }, target: { venue: "NeurIPS", deadline: "2027-05-01" } });
    expect(rows[1]).not.toHaveProperty("target");
    expect(rows[3]).toMatchObject({ broken: "no labshelf.yaml" });
  });

  it("dates a project without an outcome by its built PDF", async () => {
    const { library, locate, fs } = setup();
    locate.pdf.mockImplementation(async (project) => (project.folder === "/lib/projects/b" ? "/cache/b/main.pdf" : undefined));
    fs.files.set("/cache/b/main.pdf", new Uint8Array());
    fs.mtimes.set("/cache/b/main.pdf", 900);
    const rows = await library.list();
    expect(rows[1]?.build).toMatchObject({ state: "earlier", at: 900 });
  });

  it("fills the owner and the last editor of a shared project from its share, and nothing for an unshared one", async () => {
    const facts = jest.fn(async (shareId: string) => (shareId === "s1" ? { owner: "Grace", modifiedBy: { name: "Grace", self: false } } : undefined));
    const entries = [
      readyEntry("/lib/projects/s", { settings: { id: "s", format: "latex", shared: "s1" } }),
      readyEntry("/lib/projects/u", { settings: { id: "u", format: "latex" } }),
    ];
    const rows = await libraryHarness(entries, { readers, shares: { facts } }).library.list();
    expect(rows[0]).toMatchObject({ shared: true, owner: "Grace", modifiedBy: { name: "Grace", self: false } });
    expect(rows[1]).not.toHaveProperty("owner");
    expect(rows[1]).not.toHaveProperty("modifiedBy");
    expect(facts).toHaveBeenCalledTimes(1);
  });

  it("still lists a shared project whose share cannot be read", async () => {
    const facts = jest.fn(async () => { throw new Error("closed"); });
    const entries = [readyEntry("/lib/projects/s", { settings: { id: "s", format: "latex", shared: "s1" } })];
    const rows = await libraryHarness(entries, { readers, shares: { facts } }).library.list();
    expect(rows[0]).toMatchObject({ id: "/lib/projects/s", shared: true });
    expect(rows[0]).not.toHaveProperty("owner");
  });

  it("serves the detail of a project from the core reader with the library papers and the build summary", async () => {
    const { library, papers } = setup();
    const detail = await library.detail(A);
    expect(detail.id).toBe(A);
    expect(readProjectPaneContent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: A, folder: A, papers, build: expect.objectContaining({ state: "ok", at: 7000 }), settings: expect.objectContaining({ main: "main.tex" }) }),
    );
  });

  it("returns the host's unsubscribe function from onDidChange", () => {
    const { library, unsubscribe } = setup();
    library.onDidChange(() => {})();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("writes the trash time to the project's yaml and reloads the list", async () => {
    const { library, projects } = setup();
    await library.setTrashed(A, true);
    expect(projects.update).toHaveBeenCalledWith(A, { trashed: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
    expect(projects.reload).toHaveBeenCalled();
  });

  it("clears the title when it renames back to the id", async () => {
    const { library, projects } = setup();
    await library.rename(A, "a");
    expect(projects.update).toHaveBeenCalledWith(A, { title: undefined });
  });

  it("rejects an id that is not in the library", async () => {
    await expect(setup().library.setTrashed("/nope", true)).rejects.toThrow("project /nope is not in the library");
  });

  it("rejects a mutation on a project that cannot be read", async () => {
    await expect(setup().library.setArchived("/lib/projects/d", true)).rejects.toThrow("cannot be read: no labshelf.yaml");
  });

  describe("deleteForever", () => {
    it("deletes the folder through the data port, logs it and reloads", async () => {
      const { library, data, projects, logger } = setup();
      await library.deleteForever("/lib/projects/b");
      expect(data.deleteProjectForever).toHaveBeenCalledWith("/lib", "/lib/projects/b");
      expect(logger.logs.map((log) => log.message)).toContain("project deleted forever");
      expect(projects.reload).toHaveBeenCalled();
    });

    it("refuses the project open in the host", async () => {
      const { library, data, host } = setup();
      host.isOpen.mockReturnValue(true);
      await expect(library.deleteForever(A)).rejects.toThrow("close the project before deleting it");
      expect(data.deleteProjectForever).not.toHaveBeenCalled();
    });

    it("refuses when no library is open", async () => {
      const { library, data } = libraryHarness([readyEntry(A)], { session: () => undefined });
      await expect(library.deleteForever(A)).rejects.toThrow("open a library");
      expect(data.deleteProjectForever).not.toHaveBeenCalled();
    });
  });

  describe("openFile", () => {
    it("opens the project first when another one is open", async () => {
      const { library, host } = setup();
      await library.openFile(A, "main.tex");
      expect(host.openProject).toHaveBeenCalledTimes(1);
      expect(host.openFile).toHaveBeenCalledWith(expect.objectContaining({ folder: A }), "main.tex");
    });

    it("skips opening the project when it is the open one", async () => {
      const { library, host } = setup();
      host.isOpen.mockReturnValue(true);
      await library.openFile(A, "main.tex");
      expect(host.openProject).not.toHaveBeenCalled();
    });
  });
});

describe("bibliography papers", () => {
  const paper = (citeKey: string, title: string, doi?: string) => ({ id: citeKey, citeKey, title, path: `/lib/${citeKey}`, status: "done", authors: ["Ada Lovelace"], year: 1843, ...(doi ? { doi } : {}) });
  const library = [paper("zeta", "Zeta"), paper("alpha", "Alpha", "10.1/a"), paper("", "No key"), paper("pinned", "Pinned"), paper("synced", "Synced")];
  const listed = readyEntry(A, { settings: { id: "a", format: "latex", papers: [{ key: "pinned" }, { key: "synced", cited: true }] } });

  it("lists the papers with a cite key the bibliography does not hold, synced ones included, by title", async () => {
    const { library: port } = libraryHarness([listed], { listPapers: async () => library as never });
    expect(await port.libraryPapers(A)).toEqual([
      { key: "alpha", title: "Alpha", authors: "Lovelace", year: "1843" },
      { key: "synced", title: "Synced", authors: "Lovelace", year: "1843" },
      { key: "zeta", title: "Zeta", authors: "Lovelace", year: "1843" },
    ]);
  });

  it("adds a paper to the papers list, reloads and regenerates the bibliography", async () => {
    const { library: port, projects, host } = libraryHarness([listed], { listPapers: async () => library as never });
    await port.addPaper(A, "alpha");
    const papers = [{ key: "pinned" }, { key: "synced", cited: true }, { key: "alpha", doi: "10.1/a" }];
    expect(projects.update).toHaveBeenCalledWith(A, { papers });
    expect(projects.reload).toHaveBeenCalled();
    expect(host.updateBibliography).toHaveBeenCalledWith(expect.objectContaining({ folder: A, settings: expect.objectContaining({ papers }) }));
  });

  it("writes nothing for a paper the user already listed and rejects an unknown key", async () => {
    const { library: port, projects, host } = libraryHarness([listed], { listPapers: async () => library as never });
    await port.addPaper(A, "pinned");
    expect(projects.update).not.toHaveBeenCalled();
    expect(host.updateBibliography).not.toHaveBeenCalled();
    await expect(port.addPaper(A, "gone")).rejects.toThrow("No library paper has the cite key gone");
  });

  it("opens a file at a line", async () => {
    const { library: port, host } = libraryHarness([readyEntry(A)]);
    await port.openFile(A, "main.tex", 4);
    expect(host.openFile).toHaveBeenCalledWith(expect.objectContaining({ folder: A }), "main.tex", 4);
  });
});
