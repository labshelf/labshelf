import { readRisLibrary } from "../../../src/migration/formats/risReader.js";

const JOUR = [
  "TY  - JOUR",
  "ID  - smith2020",
  "AU  - Smith, John",
  "AU  - Doe, Jane",
  "A2  - Editor, Ed",
  "TI  - A study of things",
  "PY  - 2020/03/01/",
  "JO  - Journal of Things",
  "VL  - 12",
  "IS  - 3",
  "SP  - 100",
  "EP  - 110",
  "DO  - https://doi.org/10.1000/xyz",
  "AB  - First abstract line",
  "second abstract line",
  "KW  - alpha",
  "KW  - beta; gamma",
  "N1  - <p>An <b>html</b> note</p>",
  "N1  - a plain note",
  "SN  - 1234-5678",
  "L1  - file:///Users/me/My%20Papers/a.pdf",
  "UR  - https://example.org/page",
  "ER  - ",
].join("\n");

const CHAP = [
  "TY  - CHAP",
  "A1  - Roe, Richard",
  "A2  - Boss, Bea",
  "ED  - Chief, Carl",
  "T1  - A chapter",
  "T2  - The Big Book",
  "Y1  - 2015",
  "PB  - Fine Press",
  "SN  - 978-0-12-345678-9",
  "SP  - 5",
  "LA  - en",
  "L4  - docs/chapter.pdf",
  "ER  - ",
].join("\n");

const OPTS = { name: "refs.ris" };

function first(text: string) {
  return readRisLibrary(text, OPTS).items[0]!;
}

describe("readRisLibrary", () => {
  it("1.3a maps a JOUR record to an article with names, title, year, venue and numbering", () => {
    const item = first(JOUR);
    expect(item.entryType).toBe("article");
    expect(item.fields.title).toBe("A study of things");
    expect(item.fields.authors).toEqual(["John Smith", "Jane Doe"]);
    expect(item.fields.editors).toEqual(["Ed Editor"]);
    expect(item.fields.year).toBe(2020);
    expect(item.fields.venue).toBe("Journal of Things");
    expect(item.fields.volume).toBe("12");
    expect(item.fields.issue).toBe("3");
    expect(item.fields.pages).toBe("100-110");
  });

  it("1.3a strips the DOI prefix, keeps the first URL and joins continuation lines of AB with a newline", () => {
    const item = first(JOUR);
    expect(item.fields.doi).toBe("10.1000/xyz");
    expect(item.fields.url).toBe("https://example.org/page");
    expect(item.fields.abstract).toBe("First abstract line\nsecond abstract line");
  });

  it("1.3a maps every KW line to a tag and splits a line on semicolons", () => {
    expect(first(JOUR).tags).toEqual(["alpha", "beta", "gamma"]);
  });

  it("1.3a maps each N1 to a note, html when it holds tags and markdown otherwise", () => {
    const notes = first(JOUR).notes;
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatchObject({ format: "html", text: "<p>An <b>html</b> note</p>" });
    expect(notes[1]).toMatchObject({ format: "markdown", text: "a plain note" });
  });

  it("1.3a maps SN to issn when it looks like an ISSN", () => {
    const fields = first(JOUR).fields;
    expect(fields.issn).toBe("1234-5678");
    expect(fields.isbn).toBeUndefined();
  });

  it("1.3a maps an L1 file URI to a decoded PDF attachment and does not turn UR into one", () => {
    const item = first(JOUR);
    expect(item.attachments).toEqual([{ sourcePath: "/Users/me/My Papers/a.pdf", title: "", mime: "application/pdf" }]);
  });

  it("1.3a uses ID as the key and the cite key", () => {
    const item = first(JOUR);
    expect(item.key).toBe("smith2020");
    expect(item.citeKey).toBe("smith2020");
  });

  it("1.3a maps a CHAP record to an incollection with A1 authors, A2 and ED editors, T2 venue and publisher", () => {
    const item = first(CHAP);
    expect(item.entryType).toBe("incollection");
    expect(item.fields.authors).toEqual(["Richard Roe"]);
    expect(item.fields.editors).toEqual(["Bea Boss", "Carl Chief"]);
    expect(item.fields.title).toBe("A chapter");
    expect(item.fields.year).toBe(2015);
    expect(item.fields.venue).toBe("The Big Book");
    expect(item.fields.publisher).toBe("Fine Press");
    expect(item.fields.language).toBe("en");
  });

  it("1.3a maps SN to isbn when it is not an ISSN and SP alone to the pages", () => {
    const fields = first(CHAP).fields;
    expect(fields.isbn).toBe("978-0-12-345678-9");
    expect(fields.issn).toBeUndefined();
    expect(fields.pages).toBe("5");
  });

  it("1.3a writes a single page when SP and EP are equal", () => {
    const item = first("TY  - JOUR\nTI  - T\nSP  - 7\nEP  - 7\nER  - ");
    expect(item.fields.pages).toBe("7");
  });

  it("1.3a maps an L4 path to an attachment with the PDF mime type", () => {
    expect(first(CHAP).attachments).toEqual([{ sourcePath: "docs/chapter.pdf", title: "", mime: "application/pdf" }]);
  });

  it("1.3a gives L1 and L4 one attachment each and leaves L2 as no attachment", () => {
    const item = first("TY  - JOUR\nTI  - T\nL1  - a.pdf\nL2  - https://example.org/full\nL4  - b.pdf\nER  - ");
    expect(item.attachments.map((a) => a.sourcePath)).toEqual(["a.pdf", "b.pdf"]);
  });

  it("1.3a numbers records without ID as ris-<n> starting at 1", () => {
    const lib = readRisLibrary(`${JOUR.replace("ID  - smith2020\n", "")}\n\n${CHAP}\n`, OPTS);
    expect(lib.items.map((i) => i.key)).toEqual(["ris-1", "ris-2"]);
    expect(lib.items[0]!.citeKey).toBeUndefined();
  });

  it("1.3a suffixes a repeated ID key with #2", () => {
    const lib = readRisLibrary("TY  - JOUR\nID  - same\nTI  - One\nER  - \nTY  - JOUR\nID  - same\nTI  - Two\nER  - \n", OPTS);
    expect(lib.items.map((i) => i.key)).toEqual(["same", "same#2"]);
  });

  it("1.3a tolerates CRLF line endings and a leading BOM", () => {
    const text = `\uFEFF${JOUR.replace(/\n/g, "\r\n")}\r\n`;
    const item = first(text);
    expect(item.fields.title).toBe("A study of things");
    expect(item.fields.pages).toBe("100-110");
    expect(item.fields.abstract).toBe("First abstract line\nsecond abstract line");
    expect(readRisLibrary(text, OPTS).items).toHaveLength(1);
  });

  it("1.3a counts a final record that has no ER line", () => {
    const lib = readRisLibrary("TY  - JOUR\nTI  - First\nER  - \n\nTY  - BOOK\nTI  - Second", OPTS);
    expect(lib.items.map((i) => i.fields.title)).toEqual(["First", "Second"]);
  });

  it("1.3a accepts a single space before the hyphen and joins other continuation lines with a space", () => {
    const item = first("TY - JOUR\nTI - A title that\nruns on\nER - ");
    expect(item.fields.title).toBe("A title that runs on");
  });

  it("1.3a falls back to T1 then CT for the title, and DI for the DOI", () => {
    const item = first("TY  - JOUR\nT1  - From T1\nDI  - 10.5555/abc\nER  - ");
    expect(item.fields.title).toBe("From T1");
    expect(item.fields.doi).toBe("10.5555/abc");
    expect(first("TY  - JOUR\nCT  - From CT\nER  - ").fields.title).toBe("From CT");
  });

  it("1.3a reads the year from DA when PY and Y1 are absent", () => {
    expect(first("TY  - JOUR\nTI  - T\nDA  - 2018/05/02\nER  - ").fields.year).toBe(2018);
  });

  it("1.3a takes the venue from JO, then JF, T2, JA", () => {
    expect(first("TY  - JOUR\nTI  - T\nJF  - Full Name\nJA  - Abbr\nER  - ").fields.venue).toBe("Full Name");
    expect(first("TY  - JOUR\nTI  - T\nJA  - Abbr\nER  - ").fields.venue).toBe("Abbr");
  });

  it("1.3a derives arxiv from an arxiv.org UR", () => {
    expect(first("TY  - JOUR\nTI  - T\nUR  - https://arxiv.org/abs/2101.00001\nER  - ").fields.arxiv).toBe("2101.00001");
  });

  it.each([
    ["JOUR", "article"], ["EJOUR", "article"], ["MGZN", "article"], ["NEWS", "article"], ["JFULL", "article"],
    ["BOOK", "book"], ["EBOOK", "book"], ["EDBOOK", "book"],
    ["CHAP", "incollection"], ["ECHAP", "incollection"],
    ["CONF", "inproceedings"], ["CPAPER", "inproceedings"],
    ["THES", "phdthesis"], ["RPRT", "techreport"],
    ["UNPB", "unpublished"], ["MANSCPT", "unpublished"],
    ["GEN", "misc"], ["ELEC", "misc"], ["PAT", "misc"], ["DATA", "misc"], ["ZZZZ", "misc"],
  ])("1.3a maps TY %s to entryType %s", (ty, entryType) => {
    expect(first(`TY  - ${ty}\nTI  - T\nER  - `).entryType).toBe(entryType);
  });

  it("A2 gives a library with the same MigrationLibrary shape as the BibTeX path", () => {
    const lib = readRisLibrary(JOUR, OPTS);
    expect(lib.source).toEqual({ kind: "ris", name: "refs.ris" });
    expect(lib.collections).toEqual([]);
    expect(lib.problems).toEqual([]);
    const item = lib.items[0]!;
    expect(item.keywords).toEqual([]);
    expect(item.collectionKeys).toEqual([]);
    expect(item.annotations).toEqual([]);
  });

  it("A2 uses the given kind for the source and an empty library for empty text", () => {
    expect(readRisLibrary("", { name: "x.ris", kind: "paperpile" }).source).toEqual({ kind: "paperpile", name: "x.ris" });
    expect(readRisLibrary("", OPTS).items).toEqual([]);
  });
});
