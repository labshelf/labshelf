/** Verifies writeCslLibrary: CSL-JSON shape and indent, type mapping, names, keyword and note, and the round trip through readCslLibrary. */
import { writeCslLibrary } from "../../../src/migration/export/cslWriter";
import { readCslLibrary } from "../../../src/migration/formats/cslReader";
import type { MigrationFields, MigrationItem, MigrationLibrary } from "../../../src/migration/model";

function item(key: string, entryType: string, fields: Partial<MigrationFields>, extra: Partial<MigrationItem> = {}): MigrationItem {
  return {
    key, citeKey: key, entryType, fields: { title: key, authors: ["John Smith"], year: 2020, ...fields },
    tags: [], keywords: [], collectionKeys: [], notes: [], attachments: [], annotations: [], ...extra,
  };
}

const pdf = (sourcePath: string) => ({ sourcePath, mime: "application/pdf", title: "Full Text PDF" });
const libraryOf = (items: MigrationItem[]): MigrationLibrary => ({ source: { kind: "bibtex", name: "LabShelf" }, collections: [], items, problems: [] });
const parsed = (library: MigrationLibrary): Array<Record<string, unknown>> => JSON.parse(writeCslLibrary(library)) as Array<Record<string, unknown>>;

function fixture(): MigrationLibrary {
  return libraryOf([
    item("smith2020study", "article", {
      title: "A study of things", authors: ["John Smith", "Jane Doe"], venue: "Journal of Things", volume: "12", issue: "3", pages: "100-110",
      doi: "10.1000/xyz", url: "https://example.org/things", issn: "1234-5678", abstract: "An abstract about things.", publisher: "Pub House", language: "en",
    }, {
      tags: ["alpha", "beta gamma"], keywords: ["delta"],
      notes: [{ format: "markdown", text: "First paragraph.\n\nSecond paragraph." }, { format: "markdown", text: "Another note" }],
      attachments: [pdf("files/Smith 2020 - A study of things.pdf")],
    }),
    item("doe2019book", "book", { title: "The big book", authors: ["Jane Doe"], year: 2019, venue: "Series of Things", publisher: "Press House", isbn: "9783161484100", editors: ["Bea Boss"] }),
    item("lee2021talk", "inproceedings", { title: "Talk about things", authors: ["Ana Lee"], year: 2021, venue: "Conference on Things" }, { tags: ["alpha"] }),
    item("kim2014draft", "unpublished", { title: "A draft", authors: ["Kim Park"], year: 2014 }),
    item("chen2018chapter", "incollection", { title: "A chapter", authors: ["Wei Chen"], year: 2018, venue: "Handbook of Things" }),
    item("wu2017inbook", "inbook", { title: "An inbook part", authors: ["Li Wu"], year: 2017, venue: "Book of Parts" }),
    item("ng2016thesis", "phdthesis", { title: "A thesis", authors: ["Tan Ng"], year: 2016, venue: "University of Things" }),
    item("ray2015report", "techreport", { title: "A report", authors: ["Ray Ray"], year: 2015, venue: "Institute of Things" }),
    item("mia2013misc", "misc", { title: "A misc thing", authors: ["Mia Moe"], year: 2013, venue: "Somewhere" }),
  ]);
}

const byKey = (library: MigrationLibrary, key: string): MigrationItem => {
  const found = library.items.find((i) => i.key === key);
  if (!found) { throw new Error(`no item ${key}`); }
  return found;
};

describe("writeCslLibrary output", () => {
  it("5.1c writes an array of one object per item, in order, with 2-space indent and a final newline", () => {
    const text = writeCslLibrary(fixture());
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`);
    expect(parsed(fixture()).map((o) => o.id)).toEqual(fixture().items.map((i) => i.key));
  });

  it("5.1c writes an empty library as an empty array", () => {
    expect(JSON.parse(writeCslLibrary(libraryOf([])))).toEqual([]);
  });

  it("5.1c writes id and citation-key from the cite key", () => {
    const first = parsed(fixture())[0]!;
    expect(first.id).toBe("smith2020study");
    expect(first["citation-key"]).toBe("smith2020study");
  });

  it("5.1c maps the entry type to the CSL type", () => {
    const types = Object.fromEntries(parsed(fixture()).map((o) => [o.id, o.type]));
    expect(types).toEqual({
      smith2020study: "article-journal", doe2019book: "book", lee2021talk: "paper-conference", kim2014draft: "manuscript", chen2018chapter: "chapter",
      wu2017inbook: "document", ng2016thesis: "thesis", ray2015report: "report", mia2013misc: "document",
    });
  });

  it("5.1c writes title, authors as {family, given}, editors and the year as date-parts", () => {
    const [smith, doe] = parsed(fixture()) as [Record<string, unknown>, Record<string, unknown>];
    expect(smith.title).toBe("A study of things");
    expect(smith.author).toEqual([{ family: "Smith", given: "John" }, { family: "Doe", given: "Jane" }]);
    expect(smith.issued).toEqual({ "date-parts": [[2020]] });
    expect(doe.editor).toEqual([{ family: "Boss", given: "Bea" }]);
  });

  it("5.1c leaves given out for a single-word author", () => {
    const [first] = parsed(libraryOf([item("p", "article", { authors: ["Plato"] })])) as [Record<string, unknown>];
    expect(first.author).toEqual([{ family: "Plato" }]);
  });

  it("5.1c writes venue, publisher, volume, issue, page, DOI, URL, ISSN, ISBN, language and abstract", () => {
    const [smith, doe] = parsed(fixture()) as [Record<string, unknown>, Record<string, unknown>];
    expect(smith).toMatchObject({
      "container-title": "Journal of Things", publisher: "Pub House", volume: "12", issue: "3", page: "100-110", DOI: "10.1000/xyz",
      URL: "https://example.org/things", ISSN: "1234-5678", language: "en", abstract: "An abstract about things.",
    });
    expect(doe.ISBN).toBe("9783161484100");
  });

  it("5.1c leaves out the keys that have no value", () => {
    const [bare] = parsed(libraryOf([item("bare", "article", {})])) as [Record<string, unknown>];
    for (const key of ["container-title", "publisher", "volume", "issue", "page", "DOI", "URL", "ISSN", "ISBN", "language", "abstract", "keyword", "note", "editor"]) {
      expect(bare).not.toHaveProperty(key);
    }
  });

  it("5.1c writes keyword as the keywords and tags joined by ', ' and note as the notes joined by a blank line", () => {
    const [smith] = parsed(fixture()) as [Record<string, unknown>];
    expect(smith.keyword).toBe("alpha, beta gamma, delta");
    expect(smith.note).toBe("First paragraph.\n\nSecond paragraph.\n\nAnother note");
  });

  it("5.1c writes no attachment field", () => {
    const [smith] = parsed(fixture()) as [Record<string, unknown>];
    expect(smith).not.toHaveProperty("attachments");
    expect(smith).not.toHaveProperty("file");
  });
});

describe("writeCslLibrary round trip through readCslLibrary", () => {
  const back = (): MigrationLibrary => readCslLibrary(writeCslLibrary(fixture()), { name: "x" });

  it("5.1b gives back the same items by cite key", () => {
    expect(back().items.map((i) => i.key)).toEqual(fixture().items.map((i) => i.key));
    expect(back().items.map((i) => i.citeKey)).toEqual(fixture().items.map((i) => i.citeKey));
  });

  it("5.1b gives back the entry types, misc for inbook and misc", () => {
    const types = Object.fromEntries(back().items.map((i) => [i.key, i.entryType]));
    expect(types).toEqual({
      smith2020study: "article", doe2019book: "book", lee2021talk: "inproceedings", kim2014draft: "unpublished", chen2018chapter: "incollection",
      wu2017inbook: "misc", ng2016thesis: "phdthesis", ray2015report: "techreport", mia2013misc: "misc",
    });
  });

  it("5.1b gives back the same titles, authors and years", () => {
    const result = back();
    for (const original of fixture().items) {
      const read = byKey(result, original.key);
      expect([read.fields.title, read.fields.authors, read.fields.year]).toEqual([original.fields.title, original.fields.authors, original.fields.year]);
    }
  });

  it("5.1b gives back the venue of every type", () => {
    const result = back();
    for (const original of fixture().items) {
      expect(byKey(result, original.key).fields.venue).toBe(original.fields.venue);
    }
  });

  it("5.1b gives back volume, issue, pages, doi, url, issn, abstract, publisher, language, isbn and editors", () => {
    const result = back();
    expect(byKey(result, "smith2020study").fields).toMatchObject({ volume: "12", issue: "3", pages: "100-110", doi: "10.1000/xyz", url: "https://example.org/things", issn: "1234-5678", abstract: "An abstract about things.", publisher: "Pub House", language: "en" });
    expect(byKey(result, "doe2019book").fields).toMatchObject({ isbn: "9783161484100", editors: ["Bea Boss"] });
  });

  it("5.1b gives back the keywords and tags as the set of tags", () => {
    const result = back();
    expect([...byKey(result, "smith2020study").tags].sort()).toEqual(["alpha", "beta gamma", "delta"]);
    expect(byKey(result, "lee2021talk").tags).toEqual(["alpha"]);
  });

  it("5.1b gives back the notes as one markdown note", () => {
    expect(byKey(back(), "smith2020study").notes).toEqual([{ format: "markdown", text: "First paragraph.\n\nSecond paragraph.\n\nAnother note" }]);
    expect(byKey(back(), "doe2019book").notes).toEqual([]);
  });
});
