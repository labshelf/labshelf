import { readCslLibrary } from "../../../src/migration/formats/cslReader.js";
import { readRisLibrary } from "../../../src/migration/formats/risReader.js";

const OPTS = { name: "refs.json" };

const JOURNAL = {
  id: "smith2020",
  type: "article-journal",
  title: "A study of things",
  author: [{ family: "Smith", given: "John" }, { literal: "The Consortium" }],
  editor: [{ family: "Editor", given: " Ed " }],
  issued: { "date-parts": [[2020, 3, 1]] },
  "container-title": "Journal of Things",
  volume: 12,
  issue: 3,
  page: "100-110",
  DOI: "10.1000/xyz",
  URL: "https://example.org/page",
  ISSN: "1234-5678",
  language: "en",
  abstract: "An abstract.",
  keyword: "alpha, beta; gamma",
  note: "a plain note",
};

const CONF = {
  id: "doe2019",
  type: "paper-conference",
  title: "A conference paper",
  author: [{ family: "Doe", given: "Jane" }],
  issued: { "date-parts": [["2019"]] },
  "container-title": ["Proceedings of Things", "Second"],
  publisher: "Fine Press",
  ISBN: ["978-0-12-345678-9", "978-0-00-000000-2"],
  keyword: ["x", "y"],
};

function first(value: unknown) {
  return readCslLibrary(JSON.stringify(value), OPTS).items[0]!;
}

describe("readCslLibrary", () => {
  it("1.3b maps an article-journal item to an article with names, title, venue and numbering", () => {
    const item = first([JOURNAL]);
    expect(item.entryType).toBe("article");
    expect(item.fields.title).toBe("A study of things");
    expect(item.fields.authors).toEqual(["John Smith", "The Consortium"]);
    expect(item.fields.editors).toEqual(["Ed Editor"]);
    expect(item.fields.year).toBe(2020);
    expect(item.fields.venue).toBe("Journal of Things");
    expect(item.fields.volume).toBe("12");
    expect(item.fields.issue).toBe("3");
    expect(item.fields.pages).toBe("100-110");
  });

  it("1.3b maps DOI, URL, ISSN, language and abstract", () => {
    const fields = first([JOURNAL]).fields;
    expect(fields.doi).toBe("10.1000/xyz");
    expect(fields.url).toBe("https://example.org/page");
    expect(fields.issn).toBe("1234-5678");
    expect(fields.language).toBe("en");
    expect(fields.abstract).toBe("An abstract.");
  });

  it("1.3b splits a keyword string into tags and maps note to one markdown note", () => {
    const item = first([JOURNAL]);
    expect(item.tags).toEqual(["alpha", "beta", "gamma"]);
    expect(item.notes).toHaveLength(1);
    expect(item.notes[0]).toMatchObject({ format: "markdown", text: "a plain note" });
  });

  it("1.3b maps a paper-conference item to an inproceedings with a string year and the first container-title", () => {
    const item = first([CONF]);
    expect(item.entryType).toBe("inproceedings");
    expect(item.fields.year).toBe(2019);
    expect(item.fields.venue).toBe("Proceedings of Things");
    expect(item.fields.publisher).toBe("Fine Press");
    expect(item.fields.authors).toEqual(["Jane Doe"]);
  });

  it("1.3b takes the first ISBN of an array and keeps a keyword array as tags", () => {
    const item = first([CONF]);
    expect(item.fields.isbn).toBe("978-0-12-345678-9");
    expect(item.tags).toEqual(["x", "y"]);
  });

  it("1.3b reads the year from issued.raw or issued.literal when there are no date-parts", () => {
    expect(first([{ id: "a", type: "book", title: "T", issued: { raw: "Spring 2018" } }]).fields.year).toBe(2018);
    expect(first([{ id: "b", type: "book", title: "T", issued: { literal: "c. 1999-2001" } }]).fields.year).toBe(1999);
  });

  it("1.3b stringifies a numeric page and a numeric id", () => {
    const item = first([{ id: 42, type: "article-journal", title: "T", page: 17 }]);
    expect(item.fields.pages).toBe("17");
    expect(item.key).toBe("42");
  });

  it("1.3b uses id as the key and the cite key", () => {
    const item = first([JOURNAL]);
    expect(item.key).toBe("smith2020");
    expect(item.citeKey).toBe("smith2020");
  });

  it("1.3b prefers citation-key over id for the cite key", () => {
    const item = first([{ ...JOURNAL, "citation-key": "smithThings2020" }]);
    expect(item.citeKey).toBe("smithThings2020");
    expect(item.key).toBe("smith2020");
  });

  it("1.3b gives no cite key when the id is a URL but keeps it as the key", () => {
    const id = "http://zotero.org/users/1/items/ABCD1234";
    const item = first([{ ...JOURNAL, id }]);
    expect(item.key).toBe(id);
    expect(item.citeKey).toBeUndefined();
  });

  it("1.3b treats a single object as a one-item array", () => {
    const lib = readCslLibrary(JSON.stringify(JOURNAL), OPTS);
    expect(lib.items).toHaveLength(1);
    expect(lib.items[0]!.fields.title).toBe("A study of things");
    expect(lib.problems).toEqual([]);
  });

  it("1.3b uses the items array of an object that has one", () => {
    const lib = readCslLibrary(JSON.stringify({ items: [JOURNAL, CONF] }), OPTS);
    expect(lib.items.map((i) => i.key)).toEqual(["smith2020", "doe2019"]);
  });

  it("1.3b returns an empty library and a problem, not an exception, for invalid JSON", () => {
    let lib: ReturnType<typeof readCslLibrary> | undefined;
    expect(() => { lib = readCslLibrary("{ not json", OPTS); }).not.toThrow();
    expect(lib!.items).toEqual([]);
    expect(lib!.problems).toHaveLength(1);
    expect(lib!.problems[0]!.message.startsWith("Not a CSL-JSON file:")).toBe(true);
  });

  it("1.3b returns a problem for JSON that is neither an array nor an object", () => {
    const lib = readCslLibrary("42", OPTS);
    expect(lib.items).toEqual([]);
    expect(lib.problems).toHaveLength(1);
    expect(lib.problems[0]!.message.startsWith("Not a CSL-JSON file:")).toBe(true);
  });

  it("1.3b derives arxiv from an arxiv.org URL", () => {
    expect(first([{ id: "a", type: "article", title: "T", URL: "https://arxiv.org/abs/2101.00001" }]).fields.arxiv).toBe("2101.00001");
  });

  it.each([
    ["article-journal", "article"], ["article", "article"], ["article-magazine", "article"], ["article-newspaper", "article"],
    ["review", "article"], ["review-book", "article"],
    ["book", "book"], ["classic", "book"], ["collection", "book"], ["periodical", "book"],
    ["chapter", "incollection"], ["entry", "incollection"], ["entry-dictionary", "incollection"], ["entry-encyclopedia", "incollection"],
    ["paper-conference", "inproceedings"], ["thesis", "phdthesis"], ["report", "techreport"], ["manuscript", "unpublished"],
    ["webpage", "misc"], ["dataset", "misc"], ["software", "misc"],
  ])("1.3b maps type %s to entryType %s", (type, entryType) => {
    expect(first([{ id: "a", type, title: "T" }]).entryType).toBe(entryType);
  });

  it("1.3c gives the same title, authors, year, venue, volume, issue, pages, doi, abstract and tags from RIS and from CSL-JSON", () => {
    const ris = [
      "TY  - JOUR",
      "AU  - Smith, John",
      "AU  - Doe, Jane",
      "TI  - A study of things",
      "PY  - 2020",
      "JO  - Journal of Things",
      "VL  - 12",
      "IS  - 3",
      "SP  - 100",
      "EP  - 110",
      "DO  - 10.1000/xyz",
      "AB  - An abstract.",
      "KW  - alpha",
      "KW  - beta",
      "ER  - ",
    ].join("\n");
    const csl = JSON.stringify([{
      id: "smith2020",
      type: "article-journal",
      title: "A study of things",
      author: [{ family: "Smith", given: "John" }, { family: "Doe", given: "Jane" }],
      issued: { "date-parts": [[2020]] },
      "container-title": "Journal of Things",
      volume: "12",
      issue: "3",
      page: "100-110",
      DOI: "10.1000/xyz",
      abstract: "An abstract.",
      keyword: ["alpha", "beta"],
    }]);
    const expected = {
      title: "A study of things",
      authors: ["John Smith", "Jane Doe"],
      year: 2020,
      venue: "Journal of Things",
      volume: "12",
      issue: "3",
      pages: "100-110",
      doi: "10.1000/xyz",
      abstract: "An abstract.",
    };
    const fromRis = readRisLibrary(ris, { name: "a.ris" }).items[0]!;
    const fromCsl = readCslLibrary(csl, OPTS).items[0]!;
    for (const item of [fromRis, fromCsl]) {
      expect(item.fields).toMatchObject(expected);
      expect(item.tags).toEqual(["alpha", "beta"]);
    }
    expect(fromRis.fields).toMatchObject(fromCsl.fields);
    expect(fromRis.tags).toEqual(fromCsl.tags);
  });

  it("A2 gives a library with the same MigrationLibrary shape as the BibTeX path", () => {
    const lib = readCslLibrary(JSON.stringify([JOURNAL]), OPTS);
    expect(lib.source).toEqual({ kind: "csl", name: "refs.json" });
    expect(lib.collections).toEqual([]);
    expect(lib.problems).toEqual([]);
    const item = lib.items[0]!;
    expect(item.attachments).toEqual([]);
    expect(item.keywords).toEqual([]);
    expect(item.collectionKeys).toEqual([]);
    expect(item.annotations).toEqual([]);
  });

  it("A2 uses the given kind for the source", () => {
    expect(readCslLibrary("[]", { name: "x.json", kind: "zotero" }).source).toEqual({ kind: "zotero", name: "x.json" });
  });
});
