/** Verifies collectLibraryForExport: which papers are exported, folders as collections, item fields, notes from notes.qmd, the PDF attachment and the bundle path. */
import type { Annotation, PaperRecord } from "@labshelf/core";

import { collectLibraryForExport } from "../../../src/migration/export/collectLibrary";
import type { MigrationCollection } from "../../../src/migration/model";
import { buildLibraryExport } from "../../../src/migration/export/buildLibraryExport";
import { unzipSync, strFromU8 } from "fflate";
import { makeHarness, PAPERS, pdfBytes, type MutationHarness } from "../../support/mutationHarness";

type Seed = Partial<PaperRecord> & { id: string; title: string };

/** Creates the paper folder `<PAPERS>/<rel>` with the files asked for and returns its record (path = the folder). */
async function seed(h: MutationHarness, rel: string, record: Seed, options: { notes?: string; pdf?: boolean } = {}): Promise<PaperRecord> {
  const path = `${PAPERS}/${rel}`;
  await h.fs.ensureDir(path);
  if (options.notes !== undefined) { await h.fs.writeText(`${path}/notes.qmd`, options.notes); }
  if (options.pdf === true) { await h.fs.writeFile(`${path}/paper.pdf`, pdfBytes()); }
  return { status: "unread", citeKey: record.id, path, ...record };
}

const NOTES = [
  '::: {#n1 .labshelf-item created="2026-01-02T00:00:00.000Z"}',
  "First note body",
  ":::",
  "",
  '::: {#n2 .labshelf-item anchor="p3 point 0.2 0.3"}',
  "Second note body",
  "",
  ":::",
  "",
  '::: {#n3 .labshelf-item}',
  ":::",
  "",
  '::: {#n4 .labshelf-item anchor="hl:abc"}',
  "On a highlight",
  ":::",
  "",
  "Some loose text",
  "",
].join("\n");

const annotation = (id: string): Annotation => ({ id, paperId: "a", type: "highlight", pageNumber: 1, content: "", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" });

interface Library {
  h: MutationHarness;
  a: PaperRecord; b: PaperRecord; c: PaperRecord; d: PaperRecord; e: PaperRecord; f: PaperRecord;
  papers: PaperRecord[];
  asked: string[];
  options: { libraryRoot: string; folder?: string | undefined; readAnnotations(paperId: string): Promise<Annotation[]> };
}

/** a in Thesis/Chapter 1 (notes, pdf), b in Thesis (book), c at the root, d trashed in Thesis, e in Reading, f in Deep/Down. */
async function library(): Promise<Library> {
  const h = makeHarness();
  const a = await seed(h, "Thesis/Chapter 1/smith-a", {
    id: "a", title: "A study of things", authors: ["John Smith", "Jane Doe"], year: 2020, journal: "Journal of Things", summary: "About things.",
    tags: ["alpha"], keywords: ["delta"], type: "article", citeKey: "smith2020study", publisher: "Pub", volume: "12", issue: "3", pages: "100-110", doi: "10.1000/xyz", url: "https://example.org/a", issn: "1234-5678", isbn: "9783161484100", language: "en",
  }, { notes: NOTES, pdf: true });
  const b = await seed(h, "Thesis/b", { id: "b", title: "The big book", authors: ["Jane Doe"], year: 2019, type: "book", citeKey: "doe2019book" }, { pdf: true });
  const c = await seed(h, "c", { id: "c", title: "Root paper", authors: ["Ana Lee"], year: 2018, citeKey: "lee2018root" });
  const d = await seed(h, "Thesis/d", { id: "d", title: "Trashed paper", authors: ["Zed Zed"], year: 2017, trashedAt: "2026-05-05T00:00:00.000Z", citeKey: "zed2017trashed" }, { pdf: true });
  const e = await seed(h, "Reading/e", { id: "e", title: "Reading paper", authors: ["Eve Poe"], year: 2016, citeKey: "poe2016reading" });
  const f = await seed(h, "Deep/Down/f", { id: "f", title: "Deep paper", authors: ["Fay Roe"], year: 2015, citeKey: "roe2015deep" });
  const asked: string[] = [];
  return {
    h, a, b, c, d, e, f, papers: [a, b, c, d, e, f], asked,
    options: { libraryRoot: PAPERS, readAnnotations: async (paperId) => { asked.push(paperId); return [annotation(`ann-${paperId}`)]; } },
  };
}

const tree = (collections: MigrationCollection[]): unknown[] => collections.map((c) => ({ key: c.key, name: c.name, children: tree(c.children) }));

describe("collectLibraryForExport papers", () => {
  it("5.1a lists the papers of the library in the order given", async () => {
    const { h, papers, options } = await library();
    const result = await collectLibraryForExport(h.ctx, papers, options);
    expect(result.papers.map((p) => p.paperId)).toEqual(["a", "b", "c", "e", "f"]);
    expect(result.library.items.map((i) => i.key)).toEqual(["smith2020study", "doe2019book", "lee2018root", "poe2016reading", "roe2015deep"]);
  });

  it("5.1a leaves a trashed paper out of the library and of the papers", async () => {
    const { h, papers, options } = await library();
    const result = await collectLibraryForExport(h.ctx, papers, options);
    expect(result.papers.map((p) => p.paperId)).not.toContain("d");
    expect(result.library.items.map((i) => i.fields.title)).not.toContain("Trashed paper");
  });

  it("5.1a keeps a paper whose trashedAt is empty or null", async () => {
    const { h, c, options } = await library();
    const emptied = { ...c, id: "c2", citeKey: "c2", trashedAt: "" };
    const restored = { ...c, id: "c3", citeKey: "c3", trashedAt: null };
    const result = await collectLibraryForExport(h.ctx, [emptied, restored], options);
    expect(result.papers.map((p) => p.paperId)).toEqual(["c2", "c3"]);
  });

  it("5.1a leaves out a paper that is not under the export root", async () => {
    const { h, a, options } = await library();
    const outside: PaperRecord = { ...a, id: "x", citeKey: "x", path: "/elsewhere/x" };
    const result = await collectLibraryForExport(h.ctx, [a, outside], options);
    expect(result.papers.map((p) => p.paperId)).toEqual(["a"]);
  });

  it("5.1a gives the neutral library its source and no problems", async () => {
    const { h, papers, options } = await library();
    const { library: lib } = await collectLibraryForExport(h.ctx, papers, options);
    expect(lib.source).toEqual({ kind: "bibtex", name: "LabShelf" });
    expect(lib.problems).toEqual([]);
  });

  it("5.1a exports an empty library as no items and no collections", async () => {
    const { h, options } = await library();
    const result = await collectLibraryForExport(h.ctx, [], options);
    expect(result.library.items).toEqual([]);
    expect(result.library.collections).toEqual([]);
    expect(result.papers).toEqual([]);
  });

  it("5.1a hands every exported ExportPaper the item that is in library.items at the same position", async () => {
    const { h, papers, options } = await library();
    const result = await collectLibraryForExport(h.ctx, papers, options);
    expect(result.papers.map((p) => p.item)).toEqual(result.library.items);
  });

  it("5.1a makes duplicate cite keys unique, item.key equal to item.citeKey", async () => {
    const { h, b, c, options } = await library();
    const first = { ...b, id: "p1", citeKey: "dup" };
    const second = { ...c, id: "p2", citeKey: "dup" };
    const { library: lib } = await collectLibraryForExport(h.ctx, [first, second], options);
    expect(lib.items[0]!.key).toBe("dup");
    expect(lib.items[1]!.key).not.toBe("dup");
    expect(lib.items.every((i) => i.citeKey === i.key)).toBe(true);
  });
});

describe("collectLibraryForExport folders as collections", () => {
  it("5.1a turns the folders that hold papers, and their ancestors, into a sorted collection tree keyed by relative path", async () => {
    const { h, papers, options } = await library();
    const { library: lib } = await collectLibraryForExport(h.ctx, papers, options);
    expect(tree(lib.collections)).toEqual([
      { key: "Deep", name: "Deep", children: [{ key: "Deep/Down", name: "Down", children: [] }] },
      { key: "Reading", name: "Reading", children: [] },
      { key: "Thesis", name: "Thesis", children: [{ key: "Thesis/Chapter 1", name: "Chapter 1", children: [] }] },
    ]);
  });

  it("5.1a does not make a collection of a folder that holds no exported paper (a trashed one)", async () => {
    const { h, d, options } = await library();
    const result = await collectLibraryForExport(h.ctx, [d], options);
    expect(result.library.collections).toEqual([]);
  });

  it("5.1a puts a paper in the collection of its folder and a paper at the root in none", async () => {
    const { h, papers, options } = await library();
    const { library: lib } = await collectLibraryForExport(h.ctx, papers, options);
    expect(lib.items.map((i) => i.collectionKeys)).toEqual([["Thesis/Chapter 1"], ["Thesis"], [], ["Reading"], ["Deep/Down"]]);
  });

  it("5.1a reports each paper's folder relative to the export root with '/' and '' at the root", async () => {
    const { h, papers, options } = await library();
    const result = await collectLibraryForExport(h.ctx, papers, options);
    expect(result.papers.map((p) => p.folder)).toEqual(["Thesis/Chapter 1", "Thesis", "", "Reading", "Deep/Down"]);
  });

  it("5.1a exports the subtree of a folder with collections relative to that folder", async () => {
    const { h, papers, options } = await library();
    const result = await collectLibraryForExport(h.ctx, papers, { ...options, folder: "Thesis" });
    expect(result.papers.map((p) => p.paperId)).toEqual(["a", "b"]);
    expect(tree(result.library.collections)).toEqual([{ key: "Chapter 1", name: "Chapter 1", children: [] }]);
    expect(result.library.items.map((i) => i.collectionKeys)).toEqual([["Chapter 1"], []]);
    expect(result.papers.map((p) => p.folder)).toEqual(["Chapter 1", ""]);
  });

  it("5.1a exports a nested folder, leaving out its siblings and its parent's papers", async () => {
    const { h, papers, options } = await library();
    const result = await collectLibraryForExport(h.ctx, papers, { ...options, folder: "Thesis/Chapter 1" });
    expect(result.papers.map((p) => p.paperId)).toEqual(["a"]);
    expect(result.library.collections).toEqual([]);
    expect(result.library.items[0]!.collectionKeys).toEqual([]);
  });

  it("5.1a leaves trashed papers out of a folder export too", async () => {
    const { h, papers, options } = await library();
    const result = await collectLibraryForExport(h.ctx, papers, { ...options, folder: "Thesis" });
    expect(result.papers.map((p) => p.paperId)).not.toContain("d");
  });
});

describe("collectLibraryForExport items", () => {
  it("5.1a builds the item from the record: type, fields, tags and keywords", async () => {
    const { h, a, options } = await library();
    const { library: lib } = await collectLibraryForExport(h.ctx, [a], options);
    const item = lib.items[0]!;
    expect(item.entryType).toBe("article");
    expect(item.citeKey).toBe("smith2020study");
    expect(item.fields).toMatchObject({
      title: "A study of things", authors: ["John Smith", "Jane Doe"], year: 2020, venue: "Journal of Things", publisher: "Pub", volume: "12", issue: "3", pages: "100-110",
      doi: "10.1000/xyz", url: "https://example.org/a", issn: "1234-5678", isbn: "9783161484100", language: "en", abstract: "About things.",
    });
    expect(item.tags).toEqual(["alpha"]);
    expect(item.keywords).toEqual(["delta"]);
  });

  it("5.1a takes the entry type of the record and article when it has none", async () => {
    const { h, b, c, options } = await library();
    const { library: lib } = await collectLibraryForExport(h.ctx, [b, c], options);
    expect(lib.items.map((i) => i.entryType)).toEqual(["book", "article"]);
  });

  it("5.1a gives a paper without tags, keywords or authors empty lists", async () => {
    const { h, c, options } = await library();
    const bare: PaperRecord = { status: "unread", id: "z", title: "Bare", path: c.path, citeKey: "bare" };
    const { library: lib } = await collectLibraryForExport(h.ctx, [bare], options);
    expect(lib.items[0]!.tags).toEqual([]);
    expect(lib.items[0]!.keywords).toEqual([]);
    expect(lib.items[0]!.fields.authors).toEqual([]);
    expect(lib.items[0]!.annotations).toEqual([]);
  });

  it("5.1a hands each ExportPaper the sidecar annotations read for its paper id", async () => {
    const { h, a, c, options, asked } = await library();
    const result = await collectLibraryForExport(h.ctx, [a, c], options);
    expect(result.papers.map((p) => p.annotations.map((x) => x.id))).toEqual([["ann-a"], ["ann-c"]]);
    expect(asked).toEqual(["a", "c"]);
  });
});

describe("collectLibraryForExport notes", () => {
  it("5.1a reads notes.qmd into ExportPaper.notesQmd as written", async () => {
    const { h, a, options } = await library();
    const result = await collectLibraryForExport(h.ctx, [a], options);
    expect(result.papers[0]!.notesQmd).toBe(NOTES);
  });

  it("5.1a makes one markdown note per non-blank item or loose text in file order, trailing newlines removed", async () => {
    const { h, a, options } = await library();
    const { library: lib } = await collectLibraryForExport(h.ctx, [a], options);
    expect(lib.items[0]!.notes.map((n) => [n.format, n.text])).toEqual([
      ["markdown", "First note body"],
      ["markdown", "Second note body"],
      ["markdown", "On a highlight"],
      ["markdown", "Some loose text"],
    ]);
  });

  it("5.1a keeps the created date of an item and leaves it off an item without one", async () => {
    const { h, a, options } = await library();
    const { library: lib } = await collectLibraryForExport(h.ctx, [a], options);
    expect(lib.items[0]!.notes[0]!.created).toBe("2026-01-02T00:00:00.000Z");
    expect(lib.items[0]!.notes[1]!.created).toBeUndefined();
  });

  it("5.1a turns CRLF line endings of a note into LF", async () => {
    const { h, c, options } = await library();
    const crlf = await seed(h, "crlf", { id: "crlf", title: "Crlf" }, { notes: '::: {#n1 .labshelf-item}\r\nLine one\r\nLine two\r\n:::\r\n' });
    const { library: lib } = await collectLibraryForExport(h.ctx, [crlf, c], options);
    expect(lib.items[0]!.notes.map((n) => n.text)).toEqual(["Line one\nLine two"]);
  });

  it("5.1a gives '' and no notes for a paper without notes.qmd", async () => {
    const { h, c, options } = await library();
    const result = await collectLibraryForExport(h.ctx, [c], options);
    expect(result.papers[0]!.notesQmd).toBe("");
    expect(result.library.items[0]!.notes).toEqual([]);
  });
});

describe("collectLibraryForExport PDF and bundle path", () => {
  it("5.1a sets pdfPath and a Full Text PDF attachment at the bundle path when paper.pdf exists", async () => {
    const { h, a, options } = await library();
    const result = await collectLibraryForExport(h.ctx, [a], options);
    expect(result.papers[0]!.pdfPath).toBe(`${a.path}/paper.pdf`);
    expect(result.papers[0]!.bundlePath).toBe("files/Thesis/Chapter 1/Smith 2020 - A study of things");
    expect(result.library.items[0]!.attachments).toEqual([{ sourcePath: "files/Thesis/Chapter 1/Smith 2020 - A study of things.pdf", mime: "application/pdf", title: "Full Text PDF" }]);
  });

  it("5.1a leaves pdfPath absent and the attachments empty for a paper without paper.pdf", async () => {
    const { h, c, options } = await library();
    const result = await collectLibraryForExport(h.ctx, [c], options);
    expect(result.papers[0]!.pdfPath).toBeUndefined();
    expect(result.library.items[0]!.attachments).toEqual([]);
  });

  it("5.1a does not trust hasPdf: a hasPdf paper without the file has no PDF, one with the file and hasPdf false has", async () => {
    const { h, a, c, options } = await library();
    const claims = { ...c, hasPdf: true };
    const denies = { ...a, hasPdf: false };
    const result = await collectLibraryForExport(h.ctx, [claims, denies], options);
    expect(result.papers.map((p) => p.pdfPath)).toEqual([undefined, `${a.path}/paper.pdf`]);
  });

  it("5.1a puts the bundle path of a paper at the export root directly under files/", async () => {
    const { h, c, options } = await library();
    const withPdf = await seed(h, "rootpdf", { id: "r", title: "Root paper", authors: ["Ana Lee"], year: 2018 }, { pdf: true });
    const result = await collectLibraryForExport(h.ctx, [withPdf, c], options);
    expect(result.papers[0]!.bundlePath).toBe("files/Lee 2018 - Root paper");
  });

  it("5.1a replaces path characters of the title with a space in the bundle path", async () => {
    const { h, options } = await library();
    const odd = await seed(h, "odd", { id: "o", title: "Left/Right", authors: ["Ana Lee"], year: 2018 }, { pdf: true });
    const result = await collectLibraryForExport(h.ctx, [odd], options);
    expect(result.papers[0]!.bundlePath).toBe("files/Lee 2018 - Left Right");
  });

  it("5.1a names a paper without an author Unknown in the bundle path", async () => {
    const { h, options } = await library();
    const anon = await seed(h, "anon", { id: "n", title: "No author here", year: 2018 }, { pdf: true });
    const result = await collectLibraryForExport(h.ctx, [anon], options);
    expect(result.papers[0]!.bundlePath).toBe("files/Unknown 2018 - No author here");
  });

  it("5.1a uses the family name of the first author, particles included", async () => {
    const { h, options } = await library();
    const van = await seed(h, "van", { id: "v", title: "Sonata", authors: ["Ludwig van Beethoven"], year: 1801 }, { pdf: true });
    const result = await collectLibraryForExport(h.ctx, [van], options);
    expect(result.papers[0]!.bundlePath).toBe("files/van Beethoven 1801 - Sonata");
  });
});

describe("items that are not papers", () => {
  const COMMIT = "a".repeat(40);
  const sha256 = "b".repeat(64);

  async function build() {
    const h = makeHarness();
    const web = await seed(h, "page", { id: "page", title: "A page", kind: "web", description: "What the page says", source: { kind: "web", url: "https://example.org/", capturedAt: "2026-01-01T00:00:00.000Z", sha256 } });
    const talk = await seed(h, "log", { id: "log", title: "A log", kind: "transcript", summary: "The abstract", description: "One line", source: { kind: "transcript", sha256 } });
    const repo = await seed(h, "repo", { id: "repo", title: "A repo", kind: "repo", source: { kind: "repo", origin: "https://example.org/a/b", commit: COMMIT, tag: "v1" } });
    const file = (path: string, stored: boolean) => ({ path, bytes: 3, sha256, stored });
    const data = await seed(h, "data", { id: "data", title: "Some data", kind: "dataset", source: { kind: "dataset", files: [file("data/sub/a.csv", true), file("data/big.bin", false), file("data/gone.csv", true)] } });
    for (const [path, text] of [["page/page.md", "# Page"], ["page/page.html", "<p>"], ["page/metadata.yaml", "x"], ["log/transcript.jsonl", "{}"], ["data/data/sub/a.csv", "a,b"]] as const) {
      const target = `${PAPERS}/${path}`;
      await h.fs.ensureDir(target.slice(0, target.lastIndexOf("/")));
      await h.fs.writeText(target, text);
    }
    const built = await buildLibraryExport(h.ctx, [web, talk, repo, data], { embed: false, date: new Date(2026, 0, 2), readAnnotations: async () => [] });
    return Object.fromEntries(Object.entries(unzipSync(built.bytes)).map(([name, bytes]) => [name, strFromU8(bytes)]));
  }

  it("export their stored files as attachments and name the ones the library does not hold", async () => {
    const entries = await build();
    const root = "files/Unknown - ";
    expect(Object.keys(entries).filter((name) => name.startsWith("files/")).sort()).toEqual([`${root}A log/transcript.jsonl`, `${root}A page/page.html`, `${root}A page/page.md`, `${root}Some data/data/sub/a.csv`]);
    expect(entries[`${root}Some data/data/sub/a.csv`]).toBe("a,b");
    for (const file of ["library.bib", "library.ris", "library.rdf"]) { expect(entries[file]).toContain(`${root}A page/page.md`); }
    expect(entries["README.txt"]).toContain("data/big.bin");
    expect(entries["README.txt"]).toContain("data/gone.csv");
    expect(entries["README.txt"]).not.toContain("a.csv\n    - data/sub");
  });

  it("export the description, and the origin and commit of a repo", async () => {
    const entries = await build();
    const items = new Map((JSON.parse(entries["library.json"]!) as { id: string; abstract?: string; note?: string }[]).map((item) => [item.id, item]));
    expect(items.get("page")).toMatchObject({ abstract: "What the page says" });
    expect(items.get("log")).toMatchObject({ abstract: "The abstract", note: "One line" });
    expect(items.get("repo")!.note).toBe(`Repository: https://example.org/a/b\nCommit: ${COMMIT}\nTag: v1`);
    for (const file of ["library.bib", "library.ris"]) { expect(entries[file]).toContain(`Commit: ${COMMIT}`); }
  });
});
