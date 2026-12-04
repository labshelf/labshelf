/** Verifies writeBibtexLibrary: real entry types, keywords from tags, notes, escaped relative file fields, the JabRef groupstree comment, and the round trip through readBibtexLibrary. */
import { readBibtexLibrary } from "../../../src/migration/bibtex/bibtexReader";
import { writeBibtexLibrary } from "../../../src/migration/export/bibtexWriter";
import type { MigrationCollection, MigrationFields, MigrationItem, MigrationLibrary } from "../../../src/migration/model";

function item(key: string, entryType: string, fields: Partial<MigrationFields>, extra: Partial<MigrationItem> = {}): MigrationItem {
  return {
    key, citeKey: key, entryType, fields: { title: key, authors: ["John Smith"], year: 2020, ...fields },
    tags: [], keywords: [], collectionKeys: [], notes: [], attachments: [], annotations: [], ...extra,
  };
}

const pdf = (sourcePath: string) => ({ sourcePath, mime: "application/pdf", title: "Full Text PDF" });

const collections: MigrationCollection[] = [
  { key: "Reading", name: "Reading", children: [] },
  { key: "Thesis", name: "Thesis", children: [{ key: "Thesis/Chapter 1", name: "Chapter 1", children: [] }] },
];

function libraryOf(items: MigrationItem[], withCollections: MigrationCollection[] = []): MigrationLibrary {
  return { source: { kind: "bibtex", name: "LabShelf" }, collections: withCollections, items, problems: [] };
}

/** One item of every type, with collections, tags, keywords, notes and attachments on some. */
function fixture(): MigrationLibrary {
  return libraryOf([
    item("smith2020study", "article", {
      title: "A study of things", authors: ["John Smith", "Jane Doe"], venue: "Journal of Things", volume: "12", issue: "3", pages: "100-110",
      doi: "10.1000/xyz", url: "https://example.org/things", issn: "1234-5678", abstract: "An abstract about things.",
    }, {
      tags: ["alpha", "beta gamma"], keywords: ["delta"], collectionKeys: ["Thesis/Chapter 1"],
      notes: [{ format: "markdown", text: "First paragraph.\n\nSecond paragraph." }, { format: "markdown", text: "Another note" }],
      attachments: [pdf("files/Thesis/Chapter 1/Smith 2020 - A study of things.pdf")],
    }),
    item("doe2019book", "book", { title: "The big book", authors: ["Jane Doe"], year: 2019, publisher: "Press House", isbn: "9783161484100", editors: ["Bea Boss"] }, { collectionKeys: ["Reading"] }),
    item("lee2021talk", "inproceedings", { title: "Talk about things", authors: ["Ana Lee"], year: 2021, venue: "Conference on Things", pages: "1-9" }, { tags: ["alpha"], collectionKeys: ["Thesis/Chapter 1", "Reading"] }),
    item("kim2014draft", "unpublished", { title: "A draft", authors: ["Kim Park"], year: 2014 }, { collectionKeys: ["Thesis"] }),
    item("chen2018chapter", "incollection", { title: "A chapter", authors: ["Wei Chen"], year: 2018, venue: "Handbook of Things", publisher: "Springer" }),
    item("wu2017inbook", "inbook", { title: "An inbook part", authors: ["Li Wu"], year: 2017, venue: "Book of Parts" }),
    item("ng2016thesis", "phdthesis", { title: "A thesis", authors: ["Tan Ng"], year: 2016, venue: "University of Things" }),
    item("ray2015report", "techreport", { title: "A report", authors: ["Ray Ray"], year: 2015, venue: "Institute of Things" }),
    item("mia2013misc", "misc", { title: "A misc thing", authors: ["Mia Moe"], year: 2013, venue: "Somewhere" }),
  ], collections);
}

const byKey = (library: MigrationLibrary, key: string): MigrationItem => {
  const found = library.items.find((i) => i.key === key);
  if (!found) { throw new Error(`no item ${key}`); }
  return found;
};

const tree = (list: MigrationCollection[]): unknown[] => list.map((c) => ({ key: c.key, name: c.name, children: tree(c.children) }));

describe("writeBibtexLibrary entries", () => {
  it("5.1c writes the real entry type and cite key of each item", () => {
    const text = writeBibtexLibrary(fixture());
    for (const [type, key] of [["article", "smith2020study"], ["book", "doe2019book"], ["inproceedings", "lee2021talk"], ["unpublished", "kim2014draft"], ["incollection", "chen2018chapter"], ["inbook", "wu2017inbook"], ["phdthesis", "ng2016thesis"], ["techreport", "ray2015report"], ["misc", "mia2013misc"]]) {
      expect(text).toContain(`@${type}{${key},`);
    }
  });

  it("5.1c writes the fields of an article in the `name = {value}` form", () => {
    const text = writeBibtexLibrary(fixture());
    for (const line of ["  title = {A study of things}", "  author = {John Smith and Jane Doe}", "  year = {2020}", "  journal = {Journal of Things}", "  volume = {12}", "  number = {3}", "  pages = {100-110}", "  doi = {10.1000/xyz}", "  issn = {1234-5678}", "  url = {https://example.org/things}", "  abstract = {An abstract about things.}"]) {
      expect(text).toContain(line);
    }
  });

  it("5.1c writes the venue in the field of the entry type: booktitle, school, institution", () => {
    const text = writeBibtexLibrary(fixture());
    expect(text).toContain("  booktitle = {Conference on Things}");
    expect(text).toContain("  booktitle = {Handbook of Things}");
    expect(text).toContain("  school = {University of Things}");
    expect(text).toContain("  institution = {Institute of Things}");
    expect(text).toContain("  journal = {Somewhere}");
  });

  it("5.1c writes no venue field for a book", () => {
    const text = writeBibtexLibrary(libraryOf([item("b", "book", { title: "T", venue: "Series of Things", publisher: "Press House" })]));
    expect(text).not.toContain("Series of Things");
    expect(text).toContain("  publisher = {Press House}");
  });

  it("5.1c writes editors and isbn", () => {
    const text = writeBibtexLibrary(fixture());
    expect(text).toContain("  editor = {Bea Boss}");
    expect(text).toContain("  isbn = {9783161484100}");
  });

  it("5.1c writes no author field for an item without author", () => {
    const text = writeBibtexLibrary(libraryOf([item("anon", "article", { title: "T", authors: [] })]));
    expect(text).not.toContain("author =");
    expect(text).not.toContain("Unknown");
  });

  it("5.1c keeps balanced braces and drops an unmatched one", () => {
    const text = writeBibtexLibrary(libraryOf([item("braces", "article", { title: "A {B} title" }), item("open", "article", { title: "An {open title" })]));
    expect(text).toContain("  title = {A {B} title}");
    expect(text).toContain("  title = {An open title}");
  });

  it("5.1c writes the edition of a book", () => {
    const text = writeBibtexLibrary(libraryOf([item("strogatz", "book", { title: "Nonlinear Dynamics and Chaos", edition: "2" })]));
    expect(text).toContain("  edition = {2}");
  });

  it("5.1c separates entries by a blank line and ends the text with a newline", () => {
    const text = writeBibtexLibrary(libraryOf([item("one", "article", {}), item("two", "article", {})]));
    expect(text).toMatch(/\}\n\n@article\{two,/);
    expect(text.endsWith("\n")).toBe(true);
  });
});

describe("writeBibtexLibrary keywords and notes", () => {
  it("5.1c writes keywords from the keywords then the tags", () => {
    const text = writeBibtexLibrary(fixture());
    expect(text).toContain("  keywords = {delta, alpha, beta gamma}");
  });

  it("5.1c writes no keywords field for an item without tags and keywords", () => {
    const text = writeBibtexLibrary(libraryOf([item("plain", "article", {})]));
    expect(text).not.toContain("keywords");
  });

  it("5.1c joins several notes into one annote field with a blank line between them", () => {
    const text = writeBibtexLibrary(libraryOf([item("noted", "article", {}, { notes: [{ format: "markdown", text: "One" }, { format: "markdown", text: "Two" }] })]));
    expect(text).toContain("  annote = {One\n\nTwo}");
    expect(text.match(/annote =/g)).toHaveLength(1);
  });

  it("5.1c writes no annote field for an item without notes", () => {
    expect(writeBibtexLibrary(libraryOf([item("plain", "article", {})]))).not.toContain("annote");
  });

  it("5.1c writes annote before file", () => {
    const text = writeBibtexLibrary(libraryOf([item("noted", "article", {}, { notes: [{ format: "markdown", text: "One" }], attachments: [pdf("files/x.pdf")] })]));
    expect(text.indexOf("annote =")).toBeGreaterThan(-1);
    expect(text.indexOf("annote =")).toBeLessThan(text.indexOf("file ="));
  });
});

describe("writeBibtexLibrary file field", () => {
  it("5.1c writes the attachment as a Full Text PDF file field with the relative path", () => {
    const text = writeBibtexLibrary(fixture());
    expect(text).toContain("  file = {Full Text PDF:files/Thesis/Chapter 1/Smith 2020 - A study of things.pdf:application/pdf}");
  });

  it("5.1c writes no file field for an item without attachments", () => {
    expect(writeBibtexLibrary(libraryOf([item("plain", "article", {})]))).not.toContain("file =");
  });

  it("5.1c puts a backslash before a colon, a semicolon and a backslash of the path", () => {
    const text = writeBibtexLibrary(libraryOf([item("odd", "article", {}, { attachments: [pdf("files/a:b;c\\d.pdf")] })]));
    expect(text).toContain("  file = {Full Text PDF:files/a\\:b\\;c\\\\d.pdf:application/pdf}");
  });

  it("5.1b round-trips a path with a colon and a semicolon through readBibtexLibrary", () => {
    const library = libraryOf([item("odd", "article", {}, { attachments: [pdf("files/Odd: name; here.pdf")] })]);
    const back = readBibtexLibrary(writeBibtexLibrary(library), { name: "x" });
    expect(back.items[0]!.attachments.map((a) => a.sourcePath)).toEqual(["files/Odd: name; here.pdf"]);
  });
});

describe("writeBibtexLibrary groups", () => {
  it("5.1c writes the groupsversion comment and a groupstree comment with one ExplicitGroup line per collection in tree order", () => {
    const text = writeBibtexLibrary(fixture());
    const block = [
      "@comment{jabref-meta: groupsversion:3;}",
      "",
      "@comment{jabref-meta: groupstree:",
      "0 AllEntriesGroup:;",
      "1 ExplicitGroup:Reading\\;0\\;doe2019book\\;lee2021talk\\;;",
      "1 ExplicitGroup:Thesis\\;0\\;kim2014draft\\;;",
      "2 ExplicitGroup:Chapter 1\\;0\\;smith2020study\\;lee2021talk\\;;",
      "}",
    ].join("\n");
    expect(text).toContain(block);
  });

  it("5.1c puts the group comments after the last entry and ends the text with a newline", () => {
    const text = writeBibtexLibrary(fixture());
    expect(text.indexOf("@misc{mia2013misc")).toBeLessThan(text.indexOf("@comment{jabref-meta: groupsversion:3;}"));
    expect(text.endsWith("}\n")).toBe(true);
  });

  it("5.1c writes no comment block when there are no collections", () => {
    const text = writeBibtexLibrary(libraryOf([item("plain", "article", {})]));
    expect(text).not.toContain("@comment");
  });

  it("5.1c turns a semicolon of a group name into a comma and doubles its backslash", () => {
    const library = libraryOf(
      [item("a", "article", {}, { collectionKeys: ["semi; colon"] }), item("b", "article", {}, { collectionKeys: ["back\\slash"] })],
      [{ key: "semi; colon", name: "semi; colon", children: [] }, { key: "back\\slash", name: "back\\slash", children: [] }],
    );
    const text = writeBibtexLibrary(library);
    expect(text).toContain("ExplicitGroup:semi, colon\\;0\\;a\\;;");
    expect(text).toContain("ExplicitGroup:back\\\\slash\\;0\\;b\\;;");
  });
});

describe("writeBibtexLibrary round trip through readBibtexLibrary", () => {
  const back = (): MigrationLibrary => readBibtexLibrary(writeBibtexLibrary(fixture()), { name: "x" });

  it("5.1b gives back the same items by cite key", () => {
    expect(back().items.map((i) => i.key)).toEqual(fixture().items.map((i) => i.key));
    expect(back().items.map((i) => i.citeKey)).toEqual(fixture().items.map((i) => i.citeKey));
  });

  it("5.1b gives back the same entry types", () => {
    expect(back().items.map((i) => i.entryType)).toEqual(fixture().items.map((i) => i.entryType));
  });

  it("5.1b gives back the same titles, authors and years", () => {
    const result = back();
    for (const original of fixture().items) {
      const read = byKey(result, original.key);
      expect([read.fields.title, read.fields.authors, read.fields.year]).toEqual([original.fields.title, original.fields.authors, original.fields.year]);
    }
  });

  it("5.1b gives back the venue of article, misc, inproceedings, incollection and inbook", () => {
    const result = back();
    for (const key of ["smith2020study", "mia2013misc", "lee2021talk", "chen2018chapter", "wu2017inbook"]) {
      expect(byKey(result, key).fields.venue).toBe(byKey(fixture(), key).fields.venue);
    }
  });

  it("5.1b gives back volume, issue, pages, doi, url, issn, abstract, publisher, isbn and editors", () => {
    const result = back();
    const smith = byKey(result, "smith2020study").fields;
    expect(smith).toMatchObject({ volume: "12", issue: "3", pages: "100-110", doi: "10.1000/xyz", url: "https://example.org/things", issn: "1234-5678", abstract: "An abstract about things." });
    expect(byKey(result, "doe2019book").fields).toMatchObject({ publisher: "Press House", isbn: "9783161484100", editors: ["Bea Boss"] });
  });

  it("5.1b gives back the keywords and tags as the set of tags", () => {
    const result = back();
    expect([...byKey(result, "smith2020study").tags].sort()).toEqual(["alpha", "beta gamma", "delta"]);
    expect(byKey(result, "lee2021talk").tags).toEqual(["alpha"]);
    expect(byKey(result, "doe2019book").tags).toEqual([]);
  });

  it("5.1b gives back the same collection tree with the same keys and names", () => {
    expect(tree(back().collections)).toEqual(tree(collections));
  });

  it("5.1b gives back each item in the same collections", () => {
    const result = back();
    for (const original of fixture().items) {
      expect([...byKey(result, original.key).collectionKeys].sort()).toEqual([...original.collectionKeys].sort());
    }
  });

  it("5.1b gives back the notes as one markdown note: the notes joined by a blank line, whitespace collapsed", () => {
    const notes = byKey(back(), "smith2020study").notes;
    expect(notes).toEqual([{ format: "markdown", text: "First paragraph. Second paragraph. Another note" }]);
    expect(byKey(back(), "doe2019book").notes).toEqual([]);
  });

  it("5.1b gives back the attachment path", () => {
    expect(byKey(back(), "smith2020study").attachments.map((a) => a.sourcePath)).toEqual(["files/Thesis/Chapter 1/Smith 2020 - A study of things.pdf"]);
    expect(byKey(back(), "doe2019book").attachments).toEqual([]);
  });
});
