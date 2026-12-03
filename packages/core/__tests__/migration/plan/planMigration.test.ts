/** Verifies planMigration: matching against the library, PDF attaching, the 'From …' folder tree, the one-folder-per-paper rule with collection tags, and the preview counts. */
import type { MigrationCollection, MigrationItem, MigrationLibrary, MigrationSourceKind } from "../../../src/migration/model";
import type { PaperRecord } from "../../../src/model/paper";
import { planMigration } from "../../../src/migration/plan/planMigration";

function item(key: string, over: Partial<Omit<MigrationItem, "fields">> & { fields?: Partial<MigrationItem["fields"]> } = {}): MigrationItem {
  const { fields, ...rest } = over;
  return {
    key,
    entryType: "article",
    fields: { title: `Unrelated study number ${key} of things`, authors: ["Nobody, Nemo"], year: 1999, ...fields },
    tags: [],
    keywords: [],
    collectionKeys: [],
    notes: [],
    attachments: [],
    annotations: [],
    ...rest,
  };
}

function col(key: string, name: string, children: MigrationCollection[] = []): MigrationCollection {
  return { key, name, children };
}

function library(items: MigrationItem[], over: Partial<MigrationLibrary> = {}, kind: MigrationSourceKind = "zotero"): MigrationLibrary {
  return { source: { kind, name: "Exported Items" }, collections: [], items, problems: [], ...over };
}

function paper(id: string, over: Partial<PaperRecord> = {}): PaperRecord {
  return { id, title: `Library paper ${id} about other matters`, path: `papers/${id}`, citeKey: id, status: "unread", ...over };
}

const pdf = { sourcePath: "files/1/a.pdf", mime: "application/pdf", title: "PDF" };
const TAKEN: string[] = [];

function plan(lib: MigrationLibrary, papers: PaperRecord[] = [], taken: Iterable<string> = TAKEN) {
  return planMigration(lib, papers, { takenRootNames: taken });
}

describe("planMigration matching", () => {
  it("2.2a holds an item whose DOI is a library paper's DOI, with the paper id", () => {
    const result = plan(library([item("A", { fields: { doi: "10.1000/abc" } })]), [paper("p1", { doi: "10.1000/abc" })]);
    expect(result.items[0]).toMatchObject({ itemKey: "A", state: "held", heldPaperId: "p1" });
    expect(result.items[0]!.problem).toBeUndefined();
  });

  it("2.2a compares DOIs ignoring case and a doi.org prefix", () => {
    const result = plan(library([item("A", { fields: { doi: "https://doi.org/10.1000/ABC" } })]), [paper("p1", { doi: "10.1000/abc" })]);
    expect(result.items[0]).toMatchObject({ state: "held", heldPaperId: "p1" });
  });

  it("2.2a holds an item whose arXiv id (any version) is a library paper's arXiv id", () => {
    const result = plan(
      library([item("A", { fields: { arxiv: "2101.00001v2" } })]),
      [paper("p1", { url: "https://arxiv.org/abs/2101.00001" })],
    );
    expect(result.items[0]).toMatchObject({ state: "held", heldPaperId: "p1" });
  });

  it("2.2a holds an item with the same normalised title, year and first author surname", () => {
    const result = plan(
      library([item("A", { fields: { title: "Deep Learning for Retinal Cells", authors: ["Müller, Anna", "Smith, John"], year: 2020 } })]),
      [paper("p1", { title: "Deep learning for retinal cells.", authors: ["Anna Müller"], year: 2020 })],
    );
    expect(result.items[0]).toMatchObject({ state: "held", heldPaperId: "p1" });
  });

  it("2.2a keeps an item new when the year differs", () => {
    const result = plan(
      library([item("A", { fields: { title: "Deep Learning for Retinal Cells", authors: ["Smith, John"], year: 2020 } })]),
      [paper("p1", { title: "Deep Learning for Retinal Cells", authors: ["John Smith"], year: 2018 })],
    );
    expect(result.items[0]).toMatchObject({ state: "new" });
    expect(result.items[0]!.heldPaperId).toBeUndefined();
  });

  it("2.2a keeps an item new when the first author surname differs", () => {
    const result = plan(
      library([item("A", { fields: { title: "Deep Learning for Retinal Cells", authors: ["Jones, Mary"], year: 2020 } })]),
      [paper("p1", { title: "Deep Learning for Retinal Cells", authors: ["John Smith"], year: 2020 })],
    );
    expect(result.items[0]!.state).toBe("new");
  });

  it("2.2a does not match a trashed paper by DOI or by title", () => {
    const result = plan(
      library([
        item("A", { fields: { doi: "10.1000/abc" } }),
        item("B", { fields: { title: "Deep Learning for Retinal Cells", authors: ["Smith, John"], year: 2020 } }),
      ]),
      [
        paper("p1", { doi: "10.1000/abc", trashedAt: "2026-01-01T00:00:00.000Z" }),
        paper("p2", { title: "Deep Learning for Retinal Cells", authors: ["John Smith"], year: 2020, trashedAt: "2026-01-01T00:00:00.000Z" }),
      ],
    );
    expect(result.items.map((i) => i.state)).toEqual(["new", "new"]);
  });

  it("2.2a matches a live paper even when a trashed one has the same DOI", () => {
    const result = plan(
      library([item("A", { fields: { doi: "10.1000/abc" } })]),
      [paper("gone", { doi: "10.1000/abc", trashedAt: "2026-01-01T00:00:00.000Z" }), paper("live", { doi: "10.1000/abc" })],
    );
    expect(result.items[0]).toMatchObject({ state: "held", heldPaperId: "live" });
  });

  it("2.2a holds a repeat of an earlier item of the same import, without a held paper id", () => {
    const result = plan(library([
      item("A", { fields: { doi: "10.1000/same" } }),
      item("B", { fields: { doi: "10.1000/SAME" } }),
    ]));
    expect(result.items[0]!.state).toBe("new");
    expect(result.items[1]!.state).toBe("held");
    expect(result.items[1]!.heldPaperId).toBeUndefined();
    expect(result.items[1]!.problem).toBeUndefined();
    expect(result.counts).toMatchObject({ new: 1, held: 1 });
  });

  it("2.2a holds a same-import repeat matched by title, year and first author", () => {
    const fields = { title: "Deep Learning for Retinal Cells", authors: ["Smith, John"], year: 2020 };
    const result = plan(library([item("A", { fields }), item("B", { fields: { ...fields, title: "deep learning for retinal cells" } })]));
    expect(result.items.map((i) => i.state)).toEqual(["new", "held"]);
  });
});

describe("planMigration PDFs", () => {
  const held = (over: Partial<MigrationItem> = {}) => item("A", { fields: { doi: "10.1000/abc" }, attachments: [pdf], ...over });

  it("2.2b makes a held item attach-pdf with its pdfPath when the paper has no PDF", () => {
    const result = plan(library([held()]), [paper("p1", { doi: "10.1000/abc", hasPdf: false })]);
    expect(result.items[0]).toMatchObject({ state: "attach-pdf", heldPaperId: "p1", pdfPath: "files/1/a.pdf" });
  });

  it("2.2b recognises a PDF by its .pdf path when the mime says otherwise", () => {
    const result = plan(
      library([held({ attachments: [{ sourcePath: "files/2/b.PDF", mime: "application/octet-stream", title: "b" }] })]),
      [paper("p1", { doi: "10.1000/abc", hasPdf: false })],
    );
    expect(result.items[0]).toMatchObject({ state: "attach-pdf", pdfPath: "files/2/b.PDF" });
  });

  it("2.2b uses the PDF attachment, not another file before it", () => {
    const result = plan(
      library([held({ attachments: [{ sourcePath: "files/3/s.html", mime: "text/html", title: "Snapshot" }, pdf] })]),
      [paper("p1", { doi: "10.1000/abc", hasPdf: false })],
    );
    expect(result.items[0]).toMatchObject({ state: "attach-pdf", pdfPath: "files/1/a.pdf" });
  });

  it("2.2b keeps the item held when the library paper already has its PDF", () => {
    const result = plan(library([held()]), [paper("p1", { doi: "10.1000/abc", hasPdf: true })]);
    expect(result.items[0]!.state).toBe("held");
  });

  it("2.2b keeps the item held when hasPdf is unknown", () => {
    const result = plan(library([held()]), [paper("p1", { doi: "10.1000/abc" })]);
    expect(result.items[0]!.state).toBe("held");
  });

  it("2.2b keeps the item held when the import has no PDF for it", () => {
    const result = plan(
      library([held({ attachments: [{ sourcePath: "files/3/s.html", mime: "text/html", title: "Snapshot" }] })]),
      [paper("p1", { doi: "10.1000/abc", hasPdf: false })],
    );
    expect(result.items[0]!.state).toBe("held");
  });
});

describe("planMigration folders", () => {
  it("2.2c puts items without a collection at the root folder 'From Zotero'", () => {
    const result = plan(library([item("A")]));
    expect(result.rootFolder).toBe("From Zotero");
    expect(result.folders).toEqual(["From Zotero"]);
    expect(result.items[0]!.folder).toBe("From Zotero");
  });

  it("2.2c names the root after the file for a file source", () => {
    const result = plan(library([item("A")], { source: { kind: "bibtex", name: "my library.bib" } }));
    expect(result.rootFolder).toBe("From my library");
    expect(result.items[0]!.folder).toBe("From my library");
  });

  it("2.2c numbers the root folder when its name is taken", () => {
    const result = plan(library([item("A")]), [], ["From Zotero", "from zotero 2"]);
    expect(result.rootFolder).toBe("From Zotero 3");
    expect(result.folders[0]).toBe("From Zotero 3");
    expect(result.items[0]!.folder).toBe("From Zotero 3");
  });

  it("2.2c lists the root then every collection path depth-first in source order", () => {
    const result = plan(library([], { collections: [col("a", "A", [col("a1", "A1", [col("a1x", "Deep")]), col("a2", "A2")]), col("b", "B")] }));
    expect(result.folders).toEqual([
      "From Zotero",
      "From Zotero/A",
      "From Zotero/A/A1",
      "From Zotero/A/A1/Deep",
      "From Zotero/A/A2",
      "From Zotero/B",
    ]);
  });

  it("2.2c puts an item at the folder of its collection", () => {
    const result = plan(library([item("X", { collectionKeys: ["a1"] })], { collections: [col("a", "A", [col("a1", "A1")])] }));
    expect(result.items[0]!.folder).toBe("From Zotero/A/A1");
    expect(result.items[0]!.tags).toEqual([]);
  });

  it("2.2c makes collection names safe folder names", () => {
    const result = plan(library([item("X", { collectionKeys: ["s"] })], { collections: [col("s", "R/D: 2020\\21"), col("d", ".hidden"), col("e", "")] }));
    expect(result.folders).toEqual(["From Zotero", "From Zotero/R-D: 2020-21", "From Zotero/hidden", "From Zotero/Untitled collection"]);
    expect(result.items[0]!.folder).toBe("From Zotero/R-D: 2020-21");
  });

  it("2.2c numbers sibling collections whose safe names collide ignoring case", () => {
    const result = plan(library([], { collections: [col("1", "Notes"), col("2", "notes"), col("3", "NOTES"), col("4", "a/b"), col("5", "a-b")] }));
    expect(result.folders).toEqual([
      "From Zotero",
      "From Zotero/Notes",
      "From Zotero/notes 2",
      "From Zotero/NOTES 3",
      "From Zotero/a-b",
      "From Zotero/a-b 2",
    ]);
  });

  it("2.2c does not renumber equal names under different parents", () => {
    const result = plan(library([], { collections: [col("a", "A", [col("x", "Results")]), col("b", "B", [col("y", "Results")])] }));
    expect(result.folders).toEqual(["From Zotero", "From Zotero/A", "From Zotero/A/Results", "From Zotero/B", "From Zotero/B/Results"]);
  });

  it("2.2c sends an item to the root when its collection keys are unknown", () => {
    const result = plan(library([item("X", { collectionKeys: ["nope"] })], { collections: [col("a", "A")] }));
    expect(result.items[0]!.folder).toBe("From Zotero");
    expect(result.items[0]!.tags).toEqual([]);
  });
});

describe("planMigration collections as tags", () => {
  const tree = [col("t", "Thesis", [col("c1", "Chapter 1"), col("c2", "Chapter 2")]), col("o", "Other")];

  it("2.2d sends an item in two collections to the first in tree order and tags the other path", () => {
    const result = plan(library([item("X", { collectionKeys: ["o", "c2"] })], { collections: tree }));
    expect(result.items[0]!.folder).toBe("From Zotero/Thesis/Chapter 2");
    expect(result.items[0]!.tags).toEqual(["Other"]);
  });

  it("2.2d names a nested collection tag by its path joined with ' / '", () => {
    const result = plan(library([item("X", { collectionKeys: ["c2", "o"] })], { collections: tree }));
    expect(result.items[0]!.folder).toBe("From Zotero/Thesis/Chapter 2");
    expect(result.items[0]!.tags).toEqual(["Other"]);
    const reversed = plan(library([item("Y", { collectionKeys: ["o", "c1"] })], { collections: [col("o", "Other"), tree[0]!] }));
    expect(reversed.items[0]!.folder).toBe("From Zotero/Other");
    expect(reversed.items[0]!.tags).toEqual(["Thesis / Chapter 1"]);
  });

  it("2.2d takes tree order, with a parent before its children, not the order of the item's list", () => {
    const result = plan(library([item("X", { collectionKeys: ["c2", "t"] })], { collections: tree }));
    expect(result.items[0]!.folder).toBe("From Zotero/Thesis");
    expect(result.items[0]!.tags).toEqual(["Thesis / Chapter 2"]);
  });

  it("2.2d tags every collection after the first", () => {
    const result = plan(library([item("X", { collectionKeys: ["o", "c2", "c1"] })], { collections: tree }));
    expect(result.items[0]!.folder).toBe("From Zotero/Thesis/Chapter 1");
    expect([...result.items[0]!.tags].sort()).toEqual(["Other", "Thesis / Chapter 2"]);
  });

  it("2.2d appends collection tags to the item's tags and normalises them", () => {
    const result = plan(library([item("X", { tags: ["  deep   learning ", "Deep Learning", "other"], collectionKeys: ["c1", "o"] })], { collections: tree }));
    expect(result.items[0]!.tags).toEqual(["deep learning", "other"]);
    const more = plan(library([item("Y", { tags: ["b", "a"], collectionKeys: ["c1", "o"] })], { collections: tree }));
    expect(more.items[0]!.tags).toEqual(["b", "a", "Other"]);
  });

  it("2.2d ignores unknown collection keys and does not turn keywords into tags", () => {
    const result = plan(library([item("X", { keywords: ["subject term"], collectionKeys: ["nope", "o"] })], { collections: tree }));
    expect(result.items[0]!.folder).toBe("From Zotero/Other");
    expect(result.items[0]!.tags).toEqual([]);
  });
});

describe("planMigration counts", () => {
  const mixed = () => {
    const lib = library(
      [
        item("new-pdf", { attachments: [pdf] }),
        item("new-nopdf"),
        item("new-html", { attachments: [{ sourcePath: "files/9/s.html", mime: "text/html", title: "Snapshot" }] }),
        item("held", { fields: { doi: "10.1/held" } }),
        item("attach", { fields: { doi: "10.1/attach" }, attachments: [pdf] }),
        item("notitle", { fields: { title: "   ", authors: [] } }),
        item("bad"),
        item("dup", { fields: { doi: "10.1/held" } }),
      ],
      { problems: [{ itemKey: "bad", message: "Broken record" }, { message: "General warning" }] },
    );
    const papers = [paper("p-held", { doi: "10.1/held", hasPdf: true }), paper("p-attach", { doi: "10.1/attach", hasPdf: false })];
    return { lib, papers };
  };

  it("2.2e counts new, held, attach-pdf, without-PDF and problem items of a mixed library", () => {
    const { lib, papers } = mixed();
    expect(plan(lib, papers).counts).toEqual({ new: 3, held: 2, attachPdf: 1, withoutPdf: 2, problems: 2 });
  });

  it("2.2e keeps the items in source order with their states", () => {
    const { lib, papers } = mixed();
    const result = plan(lib, papers);
    expect(result.items.map((i) => [i.itemKey, i.state])).toEqual([
      ["new-pdf", "new"],
      ["new-nopdf", "new"],
      ["new-html", "new"],
      ["held", "held"],
      ["attach", "attach-pdf"],
      ["notitle", "problem"],
      ["bad", "problem"],
      ["dup", "held"],
    ]);
  });

  it("2.2e marks an item without title text as problem 'No title'", () => {
    const { lib, papers } = mixed();
    const result = plan(lib, papers);
    expect(result.items.find((i) => i.itemKey === "notitle")!.problem).toBe("No title");
  });

  it("2.2e marks an item named by a library problem as problem with a message", () => {
    const { lib, papers } = mixed();
    const bad = plan(lib, papers).items.find((i) => i.itemKey === "bad")!;
    expect(bad.state).toBe("problem");
    expect(bad.problem).toBeTruthy();
  });

  it("2.2e counts an empty library as all zero", () => {
    expect(plan(library([])).counts).toEqual({ new: 0, held: 0, attachPdf: 0, withoutPdf: 0, problems: 0 });
  });
});

describe("planMigration preview data", () => {
  it("A5 returns counts, target folder and item states from the inputs alone", () => {
    const lib = library(
      [item("A", { fields: { title: "First paper title here" }, collectionKeys: ["c"], attachments: [pdf] }), item("B", { fields: { doi: "10.1/x" } })],
      { collections: [col("c", "Reading list")] },
    );
    const result = plan(lib, [paper("p1", { doi: "10.1/x", hasPdf: true })]);
    expect(result.rootFolder).toBe("From Zotero");
    expect(result.folders).toEqual(["From Zotero", "From Zotero/Reading list"]);
    expect(result.items[0]).toMatchObject({ itemKey: "A", title: "First paper title here", state: "new", folder: "From Zotero/Reading list" });
    expect(result.items[1]).toMatchObject({ itemKey: "B", state: "held", heldPaperId: "p1" });
    expect(result.counts).toEqual({ new: 1, held: 1, attachPdf: 0, withoutPdf: 0, problems: 0 });
  });

  it("A5 leaves the library and the papers unchanged and gives the same plan twice", () => {
    const lib = library([item("A", { fields: { doi: "10.1/x" }, attachments: [pdf], collectionKeys: ["c"] })], { collections: [col("c", "C")] });
    const papers = [paper("p1", { doi: "10.1/x", hasPdf: false })];
    const libBefore = JSON.parse(JSON.stringify(lib));
    const papersBefore = JSON.parse(JSON.stringify(papers));
    const first = plan(lib, papers);
    const second = plan(lib, papers);
    expect(lib).toEqual(libBefore);
    expect(papers).toEqual(papersBefore);
    expect(second).toEqual(first);
  });
});
