/** Verifies writeRisLibrary: tags per field, entry-type mapping, names, notes, PDF links, CRLF lines, and the round trip through readRisLibrary. */
import { writeRisLibrary } from "../../../src/migration/export/risWriter";
import { readRisLibrary } from "../../../src/migration/formats/risReader";
import type { MigrationFields, MigrationItem, MigrationLibrary } from "../../../src/migration/model";

function item(key: string, entryType: string, fields: Partial<MigrationFields>, extra: Partial<MigrationItem> = {}): MigrationItem {
  return {
    key, citeKey: key, entryType, fields: { title: key, authors: ["John Smith"], year: 2020, ...fields },
    tags: [], keywords: [], collectionKeys: [], notes: [], attachments: [], annotations: [], ...extra,
  };
}

const pdf = (sourcePath: string) => ({ sourcePath, mime: "application/pdf", title: "Full Text PDF" });
const libraryOf = (items: MigrationItem[]): MigrationLibrary => ({ source: { kind: "bibtex", name: "LabShelf" }, collections: [], items, problems: [] });
const lines = (library: MigrationLibrary): string[] => writeRisLibrary(library).split("\r\n");

function fixture(): MigrationLibrary {
  return libraryOf([
    item("smith2020study", "article", {
      title: "A study of things", authors: ["John Smith", "Jane Doe"], venue: "Journal of Things", volume: "12", issue: "3", pages: "100-110",
      doi: "10.1000/xyz", url: "https://example.org/things", issn: "1234-5678", abstract: "An abstract about things.", publisher: "Pub House", language: "en",
    }, {
      tags: ["alpha", "beta gamma"], keywords: ["delta"],
      notes: [{ format: "markdown", text: "First paragraph.\n\nSecond paragraph." }, { format: "markdown", text: "Another note" }],
      attachments: [pdf("files/Thesis/Chapter 1/Smith 2020 - A study of things.pdf")],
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

describe("writeRisLibrary lines", () => {
  it("5.1c ends every line with CRLF and writes no bare LF", () => {
    const text = writeRisLibrary(fixture());
    expect(text).toContain("\r\n");
    expect(text).not.toMatch(/(?<!\r)\n/);
  });

  it("5.1c starts a record with TY and ends it with `ER  - ` followed by a blank line", () => {
    const text = writeRisLibrary(libraryOf([item("one", "article", {}), item("two", "article", {})]));
    expect(text.startsWith("TY  - JOUR\r\n")).toBe(true);
    expect(text).toMatch(/ER {2}- \r\n\r\nTY {2}- JOUR/);
    expect(text.match(/^ER {2}- $/gm)).toHaveLength(2);
  });

  it("5.1c maps the entry type to TY", () => {
    const text = writeRisLibrary(fixture());
    const types = text.split("\r\n").filter((l) => l.startsWith("TY  - "));
    expect(types).toEqual(["TY  - JOUR", "TY  - BOOK", "TY  - CONF", "TY  - UNPB", "TY  - CHAP", "TY  - GEN", "TY  - THES", "TY  - RPRT", "TY  - GEN"]);
  });

  it("5.1c writes the cite key as ID", () => {
    expect(lines(fixture())).toContain("ID  - smith2020study");
  });

  it("5.1c writes each author as `AU  - Family, Given`", () => {
    const l = lines(fixture());
    expect(l).toContain("AU  - Smith, John");
    expect(l).toContain("AU  - Doe, Jane");
  });

  it("5.1c writes a single-word author as the family name alone", () => {
    expect(lines(libraryOf([item("p", "article", { authors: ["Plato"] })]))).toContain("AU  - Plato");
  });

  it("5.1c writes editors as A2", () => {
    expect(lines(fixture())).toContain("A2  - Boss, Bea");
  });

  it("5.1c writes title, year, volume, issue, DOI, URL, publisher, language and abstract", () => {
    const l = lines(fixture());
    for (const line of ["TI  - A study of things", "PY  - 2020", "VL  - 12", "IS  - 3", "DO  - 10.1000/xyz", "UR  - https://example.org/things", "PB  - Pub House", "LA  - en", "AB  - An abstract about things."]) {
      expect(l).toContain(line);
    }
  });

  it("5.1c writes the venue as JO for an article and T2 for the other types", () => {
    const l = lines(fixture());
    expect(l).toContain("JO  - Journal of Things");
    expect(l).toContain("T2  - Conference on Things");
    expect(l).toContain("T2  - Series of Things");
    expect(l).not.toContain("JO  - Conference on Things");
  });

  it("5.1c splits pages on a dash into SP and EP and writes a single page as SP only", () => {
    const l = lines(libraryOf([item("a", "article", { pages: "100-110" }), item("b", "article", { pages: "12" })]));
    expect(l).toContain("SP  - 100");
    expect(l).toContain("EP  - 110");
    expect(l).toContain("SP  - 12");
    expect(l.filter((x) => x.startsWith("EP  - "))).toEqual(["EP  - 110"]);
  });

  it("5.1c writes SN from the ISSN, else from the ISBN", () => {
    const l = lines(fixture());
    expect(l).toContain("SN  - 1234-5678");
    expect(l).toContain("SN  - 9783161484100");
  });

  it("5.1c writes no line for a field without a value", () => {
    const l = lines(libraryOf([item("bare", "article", {})]));
    for (const tag of ["JO", "T2", "VL", "IS", "SP", "EP", "DO", "UR", "AB", "SN", "PB", "LA", "KW", "N1", "L1", "A2"]) {
      expect(l.some((x) => x.startsWith(`${tag}  - `))).toBe(false);
    }
  });

  it("5.1c writes one KW line per keyword then tag", () => {
    const kw = lines(fixture()).filter((l) => l.startsWith("KW  - "));
    expect(kw.slice(0, 3)).toEqual(["KW  - delta", "KW  - alpha", "KW  - beta gamma"]);
  });

  it("5.1c writes one N1 per note, keeping the non-blank lines of a note on their own lines and dropping blank ones", () => {
    const l = lines(fixture());
    const at = l.indexOf("N1  - First paragraph.");
    expect(at).toBeGreaterThan(-1);
    expect(l[at + 1]).toBe("Second paragraph.");
    expect(l).toContain("N1  - Another note");
    expect(l.filter((x) => x.startsWith("N1  - "))).toHaveLength(2);
  });

  it("5.1c keeps the lines of an abstract on their own lines", () => {
    const l = lines(libraryOf([item("a", "article", { abstract: "Line one\n\nLine two" })]));
    const at = l.indexOf("AB  - Line one");
    expect(l[at + 1]).toBe("Line two");
  });

  it("5.1c replaces a newline in any other value with a space", () => {
    const l = lines(libraryOf([item("a", "article", { title: "Two\nlines" })]));
    expect(l).toContain("TI  - Two lines");
  });

  it("5.1c writes each PDF attachment as L1", () => {
    expect(lines(fixture())).toContain("L1  - files/Thesis/Chapter 1/Smith 2020 - A study of things.pdf");
  });
});

describe("writeRisLibrary round trip through readRisLibrary", () => {
  const back = (): MigrationLibrary => readRisLibrary(writeRisLibrary(fixture()), { name: "x" });

  it("5.1b gives back the same items by cite key", () => {
    expect(back().items.map((i) => i.key)).toEqual(fixture().items.map((i) => i.key));
  });

  it("5.1b gives back the entry types of article, book, incollection, inproceedings, phdthesis, techreport and unpublished, and misc for the others", () => {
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

  it("5.1b gives back one note per note, blank lines removed", () => {
    const notes = byKey(back(), "smith2020study").notes;
    expect(notes.map((n) => n.text)).toEqual(["First paragraph.\nSecond paragraph.", "Another note"]);
    expect(byKey(back(), "doe2019book").notes).toEqual([]);
  });

  it("5.1b gives back the PDF path", () => {
    expect(byKey(back(), "smith2020study").attachments.map((a) => a.sourcePath)).toEqual(["files/Thesis/Chapter 1/Smith 2020 - A study of things.pdf"]);
  });
});
