/** Verifies the BibTeX reader: @string expansion, entry-type mapping and field mapping, tags, notes, attachments, JabRef groups and the tolerant handling of odd input. */
import { readBibtexLibrary } from "../../../src/migration/bibtex/bibtexReader";
import { deriveBibtexEntryType } from "../../../src/migration/model";
import { parseBibEntries, parseBibStrings } from "../../../src/writing/citations/bibliography";

const ZOTERO = `@article{smith2020deep,
  title = {Deep {Learning} for {M}\\"{u}ller Cells},
  author = {Smith, John and M{\\"u}ller, Anna and {World Health Organization} and others},
  editor = {Doe, Jane},
  journal = {Nature},
  year = {2020},
  volume = {5},
  number = {2},
  pages = {10--20},
  doi = {10.1038/abc},
  url = {https://example.org/paper},
  abstract = {An abstract about Stra{\\ss}e.},
  keywords = {deep learning, biology; cells},
  annote = {<p>A <b>html</b> note</p>},
  note = {Caf{\\'e} extra},
  file = {Full Text PDF:files/12/a.pdf:application/pdf},
}
`;

function only(text: string) {
  const library = readBibtexLibrary(text, { name: "t.bib" });
  expect(library.items).toHaveLength(1);
  return library.items[0]!;
}

describe("parseBibStrings and parseBibEntries with strings", () => {
  it("1.2c expands a bare macro concatenated with a braced part", () => {
    const text = `@string{nips = {Advances in Neural Information Processing Systems}}\n@inproceedings{k, title = {T}, journal = nips # { 2017}}`;
    const strings = parseBibStrings(text);
    expect(strings.get("nips")).toBe("Advances in Neural Information Processing Systems");
    const [entry] = parseBibEntries(text, { strings });
    expect(entry!.fields.get("journal")).toBe("Advances in Neural Information Processing Systems 2017");
  });

  it("1.2c reads @string with parentheses, lower-cases names and lets later strings use earlier ones", () => {
    const strings = parseBibStrings(`@string(Base = "Proc.")\n@STRING{full = base # " of Things"}\n@string{n = 5}`);
    expect([...strings.keys()]).toEqual(["base", "full", "n"]);
    expect(strings.get("base")).toBe("Proc.");
    expect(strings.get("full")).toBe("Proc. of Things");
  });

  it("1.2c expands month macros to month names and leaves digits alone", () => {
    const text = `@misc{k, month = jan, year = 2001, other = dec # " 5"}`;
    const strings = parseBibStrings(text);
    const [entry] = parseBibEntries(text, { strings });
    expect(entry!.fields.get("month")).toBe("January");
    expect(entry!.fields.get("year")).toBe("2001");
    expect(entry!.fields.get("other")).toBe("December 5");
  });

  it("1.2c prefers a defined string over a month name and keeps an unknown name as itself", () => {
    const text = `@string{mar = {Marzo}}\n@misc{k, a = mar, b = mystery}`;
    const strings = parseBibStrings(text);
    const [entry] = parseBibEntries(text, { strings });
    expect(entry!.fields.get("a")).toBe("Marzo");
    expect(entry!.fields.get("b")).toBe("mystery");
  });

  it("1.2c leaves parseBibEntries without options unchanged", () => {
    const text = `@string{nips = {NeurIPS}}\n@misc{k, journal = nips # { 2017}, month = jan}`;
    parseBibStrings(text);
    const [entry] = parseBibEntries(text);
    expect(entry!.fields.get("journal")).toBe("nips 2017");
    expect(entry!.fields.get("month")).toBe("jan");
  });
});

describe("deriveBibtexEntryType", () => {
  it("1.2d keeps the classic BibTeX types, lower-cased and trimmed", () => {
    for (const type of ["article", "book", "booklet", "inbook", "incollection", "inproceedings", "manual", "mastersthesis", "misc", "phdthesis", "proceedings", "techreport", "unpublished"]) {
      expect(deriveBibtexEntryType(type)).toBe(type);
    }
    expect(deriveBibtexEntryType("  ARTICLE ")).toBe("article");
  });

  it("1.2d maps the biblatex and alias types", () => {
    expect(deriveBibtexEntryType("conference")).toBe("inproceedings");
    for (const type of ["online", "electronic", "www", "software", "dataset", "patent"]) expect(deriveBibtexEntryType(type)).toBe("misc");
    expect(deriveBibtexEntryType("report")).toBe("techreport");
    expect(deriveBibtexEntryType("thesis")).toBe("phdthesis");
    expect(deriveBibtexEntryType("collection")).toBe("book");
    expect(deriveBibtexEntryType("mvbook")).toBe("book");
    expect(deriveBibtexEntryType("inreference")).toBe("incollection");
  });

  it("1.2d maps anything else to misc", () => {
    expect(deriveBibtexEntryType("somethingnew")).toBe("misc");
  });
});

describe("readBibtexLibrary on a Zotero export", () => {
  it("1.2d records the source and the cite key", () => {
    const library = readBibtexLibrary(ZOTERO, { name: "My Library.bib" });
    expect(library.source).toEqual({ kind: "bibtex", name: "My Library.bib" });
    expect(library.problems).toEqual([]);
    expect(library.collections).toEqual([]);
    const item = library.items[0]!;
    expect(item.key).toBe("smith2020deep");
    expect(item.citeKey).toBe("smith2020deep");
    expect(item.entryType).toBe("article");
    expect(item.annotations).toEqual([]);
    expect(item.keywords).toEqual([]);
    expect(item.collectionKeys).toEqual([]);
  });

  it("1.2d takes the kind from the options", () => {
    expect(readBibtexLibrary(ZOTERO, { name: "m.bib", kind: "mendeley" }).source).toEqual({ kind: "mendeley", name: "m.bib" });
  });

  it("1.2d decodes the title", () => {
    expect(only(ZOTERO).fields.title).toBe("Deep Learning for Müller Cells");
  });

  it("1.2d turns authors into Given Family, keeps a braced corporate name whole and drops others", () => {
    expect(only(ZOTERO).fields.authors).toEqual(["John Smith", "Anna Müller", "World Health Organization"]);
  });

  it("1.2d turns editors into Given Family", () => {
    expect(only(ZOTERO).fields.editors).toEqual(["Jane Doe"]);
  });

  it("1.2d maps year, venue, volume, issue, pages, doi, url and abstract", () => {
    const { fields } = only(ZOTERO);
    expect(fields.year).toBe(2020);
    expect(fields.venue).toBe("Nature");
    expect(fields.volume).toBe("5");
    expect(fields.issue).toBe("2");
    expect(fields.pages).toBe("10--20");
    expect(fields.doi).toBe("10.1038/abc");
    expect(fields.url).toBe("https://example.org/paper");
    expect(fields.abstract).toBe("An abstract about Straße.");
  });

  it("1.2d turns keywords into tags split on commas and semicolons, and leaves item.keywords empty", () => {
    const item = only(ZOTERO);
    expect(item.tags).toEqual(["deep learning", "biology", "cells"]);
    expect(item.keywords).toEqual([]);
  });

  it("1.2d turns annote and note into notes, html kept raw and the other decoded as markdown", () => {
    expect(only(ZOTERO).notes).toEqual([
      { format: "html", text: "<p>A <b>html</b> note</p>" },
      { format: "markdown", text: "Café extra" },
    ]);
  });

  it("1.2d reads the file field into the PDF attachment", () => {
    expect(only(ZOTERO).attachments).toEqual([
      { title: "Full Text PDF", sourcePath: "files/12/a.pdf", mime: "application/pdf" },
    ]);
  });

  it("A1 a Zotero BibTeX export with files yields items with tags, abstracts, notes and attachment paths", () => {
    const text = ZOTERO + `\n@book{jones2019,\n  title = {A Book},\n  author = {Jones, Ann},\n  year = {2019},\n  publisher = {MIT Press},\n  abstract = {Second abstract.},\n  keywords = {x, y},\n  annote = {Second note},\n  file = {Snapshot:files/13/s.html:text/html;Full Text PDF:files/14/b.pdf:application/pdf},\n}\n`;
    const library = readBibtexLibrary(text, { name: "export.bib" });
    expect(library.items.map((item) => item.key)).toEqual(["smith2020deep", "jones2019"]);
    expect(library.items.map((item) => item.tags)).toEqual([["deep learning", "biology", "cells"], ["x", "y"]]);
    expect(library.items.map((item) => item.fields.abstract)).toEqual(["An abstract about Straße.", "Second abstract."]);
    expect(library.items[1]!.notes).toEqual([{ format: "markdown", text: "Second note" }]);
    expect(library.items.map((item) => item.attachments.map((a) => a.sourcePath))).toEqual([["files/12/a.pdf"], ["files/13/s.html", "files/14/b.pdf"]]);
    expect(library.items[1]!.entryType).toBe("book");
    expect(library.items[1]!.fields.publisher).toBe("MIT Press");
  });
});

describe("readBibtexLibrary field mapping", () => {
  it("1.2d expands @string macros in field values", () => {
    const text = `@string{nips = {Neural Information Processing Systems}}\n@inproceedings{k, title = {T}, booktitle = nips}`;
    expect(only(text).fields.venue).toBe("Neural Information Processing Systems");
  });

  it("1.2d maps a conference entry to inproceedings", () => {
    expect(only("@conference{k, title = {T}}").entryType).toBe("inproceedings");
  });

  it("1.2d reads venue from journaltitle or booktitle, publisher from school or institution, and issue from issue", () => {
    expect(only("@article{k, title={T}, journaltitle={J}}").fields.venue).toBe("J");
    expect(only("@inproceedings{k, title={T}, booktitle={B}}").fields.venue).toBe("B");
    expect(only("@phdthesis{k, title={T}, school={Uni}}").fields.publisher).toBe("Uni");
    expect(only("@techreport{k, title={T}, institution={Inst}}").fields.publisher).toBe("Inst");
    expect(only("@article{k, title={T}, issue={7}}").fields.issue).toBe("7");
  });

  it("1.2d reads the year from the first 4-digit run of year, else of date", () => {
    expect(only("@misc{k, title={T}, year={circa 1999}}").fields.year).toBe(1999);
    expect(only("@misc{k, title={T}, date={2019-05-06}}").fields.year).toBe(2019);
    expect(only("@misc{k, title={T}}").fields.year).toBeUndefined();
  });

  it("1.2d strips the doi.org prefix from the doi", () => {
    expect(only("@misc{k, title={T}, doi={https://doi.org/10.1000/xyz}}").fields.doi).toBe("10.1000/xyz");
  });

  it("1.2d reads issn, isbn and language", () => {
    const { fields } = only("@book{k, title={T}, issn={1234-5678}, isbn={978-3-16-148410-0}, language={english}}");
    expect(fields.issn).toBe("1234-5678");
    expect(fields.isbn).toBe("978-3-16-148410-0");
    expect(fields.language).toBe("english");
    expect(only("@book{k, title={T}, langid={french}}").fields.language).toBe("french");
  });

  it("1.2d reads the arXiv id from eprint with an arxiv archiveprefix or eprinttype", () => {
    expect(only("@misc{k, title={T}, eprint={1706.03762}, archiveprefix={arXiv}}").fields.arxiv).toBe("1706.03762");
    expect(only("@misc{k, title={T}, eprint={1706.03762}, eprinttype={arxiv}}").fields.arxiv).toBe("1706.03762");
  });

  it("1.2d does not take eprint as an arXiv id for another archive", () => {
    expect(only("@misc{k, title={T}, eprint={12345}, eprinttype={pubmed}}").fields.arxiv).toBeUndefined();
  });

  it("1.2d reads the arXiv id from an arxiv.org url or an arXiv DOI", () => {
    expect(only("@misc{k, title={T}, url={https://arxiv.org/abs/1706.03762v5}}").fields.arxiv).toBe("1706.03762");
    expect(only("@misc{k, title={T}, doi={10.48550/arXiv.1706.03762}}").fields.arxiv).toBe("1706.03762");
  });

  it("1.2d splits authors on ' and ' only at brace depth 0", () => {
    expect(only("@misc{k, title={T}, author={{Barnes and Noble, Inc.} and Smith, John}}").fields.authors).toEqual(["Barnes and Noble, Inc.", "John Smith"]);
  });

  it("1.2d keeps a name without a comma as written", () => {
    expect(only("@misc{k, title={T}, author={Ada Lovelace and Alan Turing}}").fields.authors).toEqual(["Ada Lovelace", "Alan Turing"]);
  });

  it("1.2d gives no authors for an entry without author", () => {
    expect(only("@misc{k, title={T}}").fields.authors).toEqual([]);
  });

  it("1.2d does not LaTeX-decode url and doi", () => {
    const { fields } = only("@misc{k, title={T}, url={https://example.org/a_b?x=1&y=2~z}}");
    expect(fields.url).toBe("https://example.org/a_b?x=1&y=2~z");
  });
});

describe("readBibtexLibrary tags, notes and attachments", () => {
  it("1.2d reads keyword and mendeley-tags as tags", () => {
    expect(only("@misc{k, title={T}, keyword={a; b}}").tags).toEqual(["a", "b"]);
    expect(only("@misc{k, title={T}, mendeley-tags={c, d,, e}}").tags).toEqual(["c", "d", "e"]);
  });

  it("1.2d turns annote, note, comment, review and notes into notes in that order", () => {
    const item = only("@misc{k, title={T}, notes={five}, review={four}, comment={three}, note={two}, annote={one}, extra={ignored}}");
    expect(item.notes.map((note) => note.text)).toEqual(["one", "two", "three", "four", "five"]);
  });

  it("1.2d skips empty notes", () => {
    expect(only("@misc{k, title={T}, annote={}, note={kept}}").notes.map((note) => note.text)).toEqual(["kept"]);
  });

  it("1.2d marks a note html when it holds an HTML tag and does not decode LaTeX in it", () => {
    const item = only("@misc{k, title={T}, note={<div>Caf{\\'e}</div>}}");
    expect(item.notes).toEqual([{ format: "html", text: "<div>Caf{\\'e}</div>" }]);
  });

  it("1.2d keeps a note with a bare < as markdown", () => {
    expect(only("@misc{k, title={T}, note={1 < 2 and 3 > 2}}").notes[0]?.format).toBe("markdown");
  });

  it("1.2d adds the pdf and path fields as attachments after the file field", () => {
    const item = only("@misc{k, title={T}, path={/data/c.pdf}, pdf={/data/b.pdf}, file={T:files/1/a.pdf:application/pdf}}");
    expect(item.attachments.map((a) => a.sourcePath)).toEqual(["files/1/a.pdf", "/data/b.pdf", "/data/c.pdf"]);
    expect(item.attachments.every((a) => a.mime === "application/pdf")).toBe(true);
  });

  it("1.2d reads dateAdded from timestamp, date-added or creationdate when it starts with YYYY-MM-DD", () => {
    expect(only("@misc{k, title={T}, timestamp={2021-03-04}}").dateAdded).toMatch(/^2021-03-04/);
    expect(only("@misc{k, title={T}, date-added={2020-01-02 10:11:12 +0000}}").dateAdded).toMatch(/^2020-01-02/);
    expect(only("@misc{k, title={T}, creationdate={2019-12-31T01:02:03}}").dateAdded).toMatch(/^2019-12-31/);
    expect(only("@misc{k, title={T}, timestamp={yesterday}}").dateAdded).toBeUndefined();
  });
});

describe("readBibtexLibrary with JabRef groups", () => {
  const GROUPSTREE = [
    "@comment{jabref-meta: groupsversion:3;}",
    "@comment{jabref-meta: groupstree:",
    "0 AllEntriesGroup:;",
    "1 ExplicitGroup:Reading\;0\;a1\;a2\;;",
    "2 ExplicitGroup:Sub\;0\;a2\;;",
    "}",
  ].join("\n");

  it("1.2e fills collections and collectionKeys from a groupstree comment", () => {
    const text = `@article{a1, title = {One}}\n@article{a2, title = {Two}}\n@article{a3, title = {Three}}\n\n${GROUPSTREE}\n`;
    const library = readBibtexLibrary(text, { name: "j.bib" });
    expect(library.collections).toEqual([
      { key: "Reading", name: "Reading", children: [{ key: "Reading/Sub", name: "Sub", children: [] }] },
    ]);
    expect(library.items.map((item) => item.collectionKeys)).toEqual([["Reading"], ["Reading", "Reading/Sub"], []]);
  });

  it("1.2e fills collectionKeys from the groups field with a grouping comment", () => {
    const text = [
      "@article{a1, title = {One}, groups = {Reading, Sub}}",
      "@comment{jabref-meta: grouping:",
      "0 AllEntriesGroup:;",
      "1 StaticGroup:Reading\;0\;;",
      "2 StaticGroup:Sub\;0\;;",
      "}",
    ].join("\n");
    const library = readBibtexLibrary(text, { name: "j.bib" });
    expect(library.collections).toHaveLength(1);
    expect(library.items[0]!.collectionKeys).toEqual(["Reading", "Reading/Sub"]);
  });
});

describe("readBibtexLibrary on odd input", () => {
  it("1.2f gives a repeated cite key a distinct item key and keeps the cite key", () => {
    const library = readBibtexLibrary("@misc{dup, title={A}}\n@misc{dup, title={B}}\n@misc{dup, title={C}}", { name: "d.bib" });
    expect(library.items.map((item) => item.key)).toEqual(["dup", "dup#2", "dup#3"]);
    expect(library.items.map((item) => item.citeKey)).toEqual(["dup", "dup", "dup"]);
    expect(library.items.map((item) => item.fields.title)).toEqual(["A", "B", "C"]);
  });

  it("1.2f uses the cite key as title and records a problem for an entry without a title", () => {
    const library = readBibtexLibrary("@misc{notitle, year={2000}}", { name: "n.bib" });
    expect(library.items[0]!.fields.title).toBe("notitle");
    expect(library.problems).toEqual([{ itemKey: "notitle", message: "No title" }]);
  });

  it("1.2f gives zero items and no problems for an empty file", () => {
    const library = readBibtexLibrary("", { name: "empty.bib" });
    expect(library.items).toEqual([]);
    expect(library.collections).toEqual([]);
    expect(library.problems).toEqual([]);
    expect(library.source).toEqual({ kind: "bibtex", name: "empty.bib" });
  });

  it("1.2f gives zero items for text without entries", () => {
    expect(readBibtexLibrary("just some prose\n% a comment", { name: "x.bib" }).items).toEqual([]);
  });

  it("1.2f does not throw on malformed text and keeps the good entries", () => {
    const text = "@article{broken, title = {never closed\n@article{good, title = {Fine}}";
    const library = readBibtexLibrary(text, { name: "bad.bib" });
    expect(library.items.map((item) => item.key)).toEqual(["good"]);
  });
});
