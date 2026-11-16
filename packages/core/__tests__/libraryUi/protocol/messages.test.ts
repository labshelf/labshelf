import { isLibraryPath } from "../../../src/path";
import { parseUiMessage, parseDetailsMessage } from "../../../src/libraryUi/protocol";

describe("isLibraryPath", () => {
  it("accepts papers and the folders below it", () => {
    expect(isLibraryPath("papers")).toBe(true);
    expect(isLibraryPath("papers/Reading group/2024")).toBe(true);
  });

  it("rejects anything that could leave papers", () => {
    for (const bad of ["", "/etc", "papers/../secrets", "papers/./A", "papers//A", "papers/A/", "other/A", "papers\\A", 7, null]) {
      expect(isLibraryPath(bad)).toBe(false);
    }
  });
});

describe("parseUiMessage", () => {
  it("passes every well-formed message through", () => {
    const messages = [
      { type: "ready" },
      { type: "navigate", folder: "papers/A" },
      { type: "folder.open", folder: "papers/A/B" },
      { type: "paper.open", id: "p1" },
      { type: "paper.open", id: "p1", page: 3 },
      { type: "paper.setStatus", ids: ["p1", "p2"], status: "done" },
      { type: "paper.setTags", ids: ["p1"], add: ["nlp"], remove: [] },
      { type: "paper.addNote", id: "p1", body: "" },
      { type: "paper.editNote", id: "p1", itemId: "n1", body: "line one\nline two" },
      { type: "paper.removeNote", id: "p1", itemId: "n1" },
      { type: "paper.move", ids: ["p1"], target: "papers/B" },
      { type: "paper.makeSearchable", ids: ["p1"] },
      { type: "clipboard.write", text: "key", label: "cite key" },
      { type: "folder.create", parent: "papers", name: "New" },
      { type: "project.openSource", project: "thesis", file: "ch/one.tex", line: 0 },
      { type: "note.open", ref: { kind: "project", id: "thesis", file: "notes/ideas.qmd" } },
      { type: "note.open", ref: { kind: "paper", id: "p1" } },
      { type: "space.open", id: "geo" },
      { type: "paper.openForPdf", id: "p1", access: { kind: "bot", url: "https://pmc.ncbi.nlm.nih.gov/x.pdf" } },
      { type: "paper.addFrom", folder: "papers", sourceId: "t1", ifNoPdf: "open", retryPdf: false },
      { type: "paper.addFrom", folder: "papers", sourceId: "t1", ifNoPdf: "author", retryPdf: false },
      { type: "paper.askAuthor", id: "p1" },
    ];
    for (const m of messages) expect(parseUiMessage(m)).toEqual(m);
  });

  it("refuses unknown types, missing or mistyped fields and paths outside papers", () => {
    const bad = [
      null, "ready", [], { type: "toString" }, { type: "nope" },
      { type: "navigate", folder: "/etc" },
      { type: "folder.open", folder: "papers/../x" },
      { type: "paper.move", ids: ["p1"], target: "papers/../.." },
      { type: "paper.move", ids: ["p1", 7], target: "papers/A" },
      { type: "paper.setStatus", ids: ["p1"], status: "archived" },
      { type: "paper.open", id: "p1", page: 0 },
      { type: "paper.open", id: "" },
      { type: "paper.addNote", id: "p1" },
      { type: "paper.editNote", id: "p1", itemId: "", body: "x" },
      { type: "paper.removeNote", id: "p1", itemId: 3 },
      { type: "clipboard.write", text: 3 },
      { type: "project.openSource", project: "thesis", file: "../x.tex", line: 0 },
      { type: "project.openSource", project: "thesis", file: "/etc/x.tex", line: 0 },
      { type: "project.openSource", project: "thesis", file: "a\\b.tex", line: 0 },
      { type: "project.openSource", project: "thesis", file: "a.tex", line: -1 },
      { type: "note.open", ref: { kind: "space", id: "s", file: "../secret.qmd" } },
      { type: "note.open", ref: { kind: "project", id: "thesis", file: "main.tex" } },
      { type: "note.open", ref: { kind: "other", id: "x", file: "a.qmd" } },
      { type: "space.open", id: "" },
      { type: "paper.openForPdf", id: "p1", access: { kind: "login", url: "javascript:alert(1)" } },
      { type: "paper.openForPdf", id: "p1", access: { kind: "admin", url: "https://a.example/" } },
      { type: "paper.openForPdf", id: "p1" },
      { type: "paper.askAuthor", id: "" },
      { type: "paper.askAuthor" },
      { type: "paper.addFrom", folder: "papers", sourceId: "t1", ifNoPdf: "email", retryPdf: false },
    ];
    for (const m of bad) expect(parseUiMessage(m)).toBeNull();
  });
});

describe("paper.findPdf replace flag", () => {
  it("accepts true, false and absent", () => {
    for (const m of [{ type: "paper.findPdf", id: "p1" }, { type: "paper.findPdf", id: "p1", replace: true }, { type: "paper.findPdf", id: "p1", replace: false }]) {
      expect(parseUiMessage(m)).toEqual(m);
    }
  });

  it("rejects a non-boolean", () => {
    expect(parseUiMessage({ type: "paper.findPdf", id: "p1", replace: "yes" })).toBeNull();
  });
});

describe("citation map messages", () => {
  it("accepts a refresh and an import of an OpenAlex work with a DOI", () => {
    for (const m of [{ type: "citationMap.refresh" }, { type: "citationMap.import", workId: "W2626778328", doi: "10.1038/nature14539" }]) {
      expect(parseUiMessage(m)).toEqual(m);
    }
  });

  it("rejects an import without a well-formed work id or DOI", () => {
    const bad = [
      { type: "citationMap.import", workId: "W1" },
      { type: "citationMap.import", doi: "10.1038/nature14539" },
      { type: "citationMap.import", workId: "", doi: "10.1038/nature14539" },
      { type: "citationMap.import", workId: "https://openalex.org/W1", doi: "10.1038/nature14539" },
      { type: "citationMap.import", workId: "W1", doi: "" },
      { type: "citationMap.import", workId: "W1", doi: "javascript:alert(1)" },
      { type: "citationMap.import", workId: "W1", doi: 10.1 },
    ];
    for (const m of bad) expect(parseUiMessage(m)).toBeNull();
  });
});

describe("file tray messages", () => {
  const accepted = [
    { type: "paper.selected", ids: ["p1"] },
    { type: "paper.selected", ids: ["p1", "p2"] },
    { type: "paper.selected", ids: [] },
    { type: "paper.files", id: "p1" },
    { type: "paper.describeFile", id: "p1", name: "notes.md", description: "My notes" },
    { type: "paper.describeFile", id: "p1", name: "notes.md", description: "" },
    { type: "paper.openFile", id: "p1", name: "data" },
    { type: "paper.revealFile", id: "p1", name: "paper.pdf" },
    { type: "paper.copyFilePath", id: "p1", name: "a b.txt" },
  ];

  it("passes well-formed messages through", () => {
    for (const m of accepted) expect(parseUiMessage(m)).toEqual(m);
  });

  it("refuses missing fields and wrong types", () => {
    const bad = [
      { type: "paper.selected" },
      { type: "paper.selected", id: "p1" },
      { type: "paper.selected", ids: "p1" },
      { type: "paper.selected", ids: ["p1", ""] },
      { type: "paper.selected", ids: [3] },
      { type: "paper.files" },
      { type: "paper.files", id: "" },
      { type: "paper.files", id: 7 },
      { type: "paper.describeFile", id: "p1", name: "a.txt" },
      { type: "paper.describeFile", id: "p1", description: "x" },
      { type: "paper.describeFile", id: "p1", name: "a.txt", description: 5 },
      { type: "paper.describeFile", name: "a.txt", description: "x" },
      { type: "paper.openFile", id: "p1" },
      { type: "paper.openFile", id: "p1", name: 4 },
      { type: "paper.revealFile", name: "a.txt" },
      { type: "paper.revealFile", id: "p1", name: null },
      { type: "paper.copyFilePath", id: "p1" },
      { type: "paper.copyFilePath", id: 1, name: "a.txt" },
    ];
    for (const m of bad) expect(parseUiMessage(m)).toBeNull();
  });

  it.each(["a/b", "..", ".", "", "a\\b", "/etc", "../x"])("refuses the file name %p that is not one path segment", (name) => {
    for (const type of ["paper.openFile", "paper.revealFile", "paper.copyFilePath"]) {
      expect(parseUiMessage({ type, id: "p1", name })).toBeNull();
    }
    expect(parseUiMessage({ type: "paper.describeFile", id: "p1", name, description: "x" })).toBeNull();
  });
});


describe("paper.addToSpace", () => {
  it.each([["p1"], ["p1", "p2"]])("accepts selected paper ids %j", (...ids: string[]) => {
    const message = { type: "paper.addToSpace", ids };
    expect(parseUiMessage(message)).toEqual(message);
  });

  it.each([undefined, null, "p1", [], [""], ["p1", 7], [null]].map((ids) => [ids]))("rejects invalid ids %j", (ids) => {
    expect(parseUiMessage({ type: "paper.addToSpace", ids })).toBeNull();
  });
});

describe("parseDetailsMessage", () => {
  it("passes a valid envelope on each channel through", () => {
    expect(parseDetailsMessage({ channel: "library", msg: { type: "paper.details", id: "p1" } }))
      .toEqual({ channel: "library", msg: { type: "paper.details", id: "p1" } });
    expect(parseDetailsMessage({ channel: "library", msg: { type: "folder.open", folder: "papers/A" } }))
      .toEqual({ channel: "library", msg: { type: "folder.open", folder: "papers/A" } });
    expect(parseDetailsMessage({ channel: "projects", msg: { type: "detail", id: "x" } }))
      .toEqual({ channel: "projects", msg: { type: "detail", id: "x" } });
  });

  it("returns the inner message as its guard normalises it", () => {
    expect(parseDetailsMessage({ channel: "projects", msg: { type: "rename", id: "x", title: "  T  " } }))
      .toEqual({ channel: "projects", msg: { type: "rename", id: "x", title: "T" } });
  });

  it("rejects a malformed envelope", () => {
    const bad = [
      null, undefined, 3, "library", [], {},
      { channel: "library" },
      { msg: { type: "ready" } },
      { channel: "reader", msg: { type: "ready" } },
      { channel: 1, msg: { type: "ready" } },
      { type: "details.show", target: null },
    ];
    for (const raw of bad) expect(parseDetailsMessage(raw)).toBeNull();
  });

  it("rejects an inner message that the wrapped guard rejects", () => {
    expect(parseDetailsMessage({ channel: "library", msg: { type: "paper.details", id: "" } })).toBeNull();
    expect(parseDetailsMessage({ channel: "library", msg: { type: "folder.open", folder: "papers/../etc" } })).toBeNull();
    expect(parseDetailsMessage({ channel: "projects", msg: { type: "openFile", id: "x", path: "../x" } })).toBeNull();
    // A message is valid only on its own channel.
    expect(parseDetailsMessage({ channel: "projects", msg: { type: "paper.details", id: "p1" } })).toBeNull();
    expect(parseDetailsMessage({ channel: "library", msg: { type: "detail", id: "x" } })).toBeNull();
  });
});

describe("parseUiMessage paper.noteFile (plan charts 3.3)", () => {
  it("accepts read, write and pick requests for a paper", () => {
    for (const request of [
      { type: "noteFile.read", requestId: "r1", path: "assets/ab12cd34.csv" },
      { type: "noteFile.write", requestId: "r2", path: "assets/ab12cd34.csv", base64: "YQ==" },
      { type: "noteFile.pick", requestId: "r3", accept: [".csv"] },
    ]) {
      const message = { type: "paper.noteFile", id: "p1", request };
      expect(parseUiMessage(message)).toEqual(message);
    }
  });

  it("rejects a missing paper id or a malformed or unsafe request", () => {
    const request = { type: "noteFile.read", requestId: "r1", path: "assets/a.csv" };
    expect(parseUiMessage({ type: "paper.noteFile", request })).toBeNull();
    expect(parseUiMessage({ type: "paper.noteFile", id: "p1" })).toBeNull();
    expect(parseUiMessage({ type: "paper.noteFile", id: "p1", request: { ...request, path: "/x.csv" } })).toBeNull();
  });
});
