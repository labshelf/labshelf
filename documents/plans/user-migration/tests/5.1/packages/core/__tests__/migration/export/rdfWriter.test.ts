/**
 * Verifies writeZoteroRdfLibrary: Zotero RDF structure, escaping, collections, notes and attachments, the round trip through
 * readZoteroRdfLibrary, and that the reader accepts the attachment path as <rdf:resource rdf:resource="…"/> (the writer emits it).
 */
import { writeZoteroRdfLibrary } from "../../../src/migration/export/rdfWriter";
import { htmlToMarkdown } from "../../../src/migration/formats/htmlToMarkdown";
import type { MigrationCollection, MigrationFields, MigrationItem, MigrationLibrary } from "../../../src/migration/model";
import { readZoteroRdfLibrary } from "../../../src/migration/zotero/rdfReader";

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

const libraryOf = (items: MigrationItem[], withCollections: MigrationCollection[] = []): MigrationLibrary => ({ source: { kind: "bibtex", name: "LabShelf" }, collections: withCollections, items, problems: [] });

function fixture(): MigrationLibrary {
  return libraryOf([
    item("smith2020study", "article", {
      title: "A study of things", authors: ["John Smith", "Jane Doe"], venue: "Journal of Things", volume: "12", issue: "3", pages: "100-110",
      doi: "10.1000/xyz", url: "https://example.org/things", issn: "1234-5678", abstract: "An abstract about things.", publisher: "Pub House", language: "en",
    }, {
      tags: ["alpha", "beta gamma"], keywords: ["delta"], collectionKeys: ["Thesis/Chapter 1"],
      notes: [{ format: "markdown", text: "First paragraph.\n\nSecond paragraph." }, { format: "markdown", text: "Another note" }],
      attachments: [pdf("files/Thesis/Chapter 1/Smith 2020 - A study of things.pdf")],
    }),
    item("doe2019book", "book", { title: "The big book", authors: ["Jane Doe"], year: 2019, venue: "Series of Things", publisher: "Press House", isbn: "9783161484100", editors: ["Bea Boss"] }, { collectionKeys: ["Reading"] }),
    item("lee2021talk", "inproceedings", { title: "Talk about things", authors: ["Ana Lee"], year: 2021, venue: "Conference on Things" }, { tags: ["alpha"], collectionKeys: ["Thesis/Chapter 1", "Reading"] }),
    item("kim2014draft", "unpublished", { title: "A draft", authors: ["Kim Park"], year: 2014 }, { collectionKeys: ["Thesis"] }),
    item("chen2018chapter", "incollection", { title: "A chapter", authors: ["Wei Chen"], year: 2018, venue: "Handbook of Things" }),
    item("wu2017inbook", "inbook", { title: "An inbook part", authors: ["Li Wu"], year: 2017, venue: "Book of Parts" }),
    item("ng2016thesis", "phdthesis", { title: "A thesis", authors: ["Tan Ng"], year: 2016, venue: "University of Things" }),
    item("ma2012master", "mastersthesis", { title: "A master thesis", authors: ["Max Ma"], year: 2012, venue: "College of Things" }),
    item("ray2015report", "techreport", { title: "A report", authors: ["Ray Ray"], year: 2015, venue: "Institute of Things" }),
    item("mia2013misc", "misc", { title: "A misc thing", authors: ["Mia Moe"], year: 2013, venue: "Somewhere" }),
  ], collections);
}

/** The RDF text with whitespace between tags removed, so assertions do not depend on indentation. */
const squashed = (library: MigrationLibrary): string => writeZoteroRdfLibrary(library).replace(/>\s+</g, "><");

const byTitle = (library: MigrationLibrary, title: string): MigrationItem => {
  const found = library.items.find((i) => i.fields.title === title);
  if (!found) { throw new Error(`no item ${title}`); }
  return found;
};

/** Collection key -> name path, for a collection tree. */
function namePaths(list: MigrationCollection[], parent: string[] = []): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of list) {
    const path = [...parent, c.name];
    out.set(c.key, path.join("/"));
    for (const [key, value] of namePaths(c.children, path)) { out.set(key, value); }
  }
  return out;
}

const nameTree = (list: MigrationCollection[]): unknown[] => list.map((c) => ({ name: c.name, children: nameTree(c.children) })).sort((a, b) => (a.name < b.name ? -1 : 1));

describe("writeZoteroRdfLibrary document", () => {
  it("5.1c starts with the XML declaration and an rdf:RDF root with the Zotero namespaces", () => {
    const text = writeZoteroRdfLibrary(fixture());
    expect(text.startsWith('<?xml version="1.0"?>')).toBe(true);
    expect(text).toContain("<rdf:RDF");
    for (const ns of [
      'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"', 'xmlns:z="http://www.zotero.org/namespaces/export#"', 'xmlns:dc="http://purl.org/dc/elements/1.1/"',
      'xmlns:dcterms="http://purl.org/dc/terms/"', 'xmlns:bib="http://purl.org/net/biblio#"', 'xmlns:foaf="http://xmlns.com/foaf/0.1/"',
      'xmlns:link="http://purl.org/rss/1.0/modules/link/"', 'xmlns:prism="http://prismstandard.org/namespaces/1.2/basic/"',
    ]) {
      expect(text).toContain(ns);
    }
    expect(text.trimEnd().endsWith("</rdf:RDF>")).toBe(true);
  });

  it("5.1c writes an empty library the reader reads as no items", () => {
    const back = readZoteroRdfLibrary(writeZoteroRdfLibrary(libraryOf([])), { name: "x" });
    expect(back.items).toEqual([]);
    expect(back.collections).toEqual([]);
  });

  it("5.1c numbers the items #item_1, #item_2 … in output order", () => {
    const text = squashed(fixture());
    expect(text).toContain('rdf:about="#item_1"');
    expect(text).toContain('rdf:about="#item_2"');
    expect(text.indexOf('rdf:about="#item_1"')).toBeLessThan(text.indexOf('rdf:about="#item_2"'));
  });

  it("5.1c writes z:itemType and the element name per entry type", () => {
    const text = squashed(libraryOf([
      item("a", "article", {}), item("b", "book", {}), item("c", "incollection", {}), item("d", "inbook", {}), item("e", "inproceedings", {}),
      item("f", "phdthesis", {}), item("g", "mastersthesis", {}), item("h", "techreport", {}), item("i", "unpublished", {}), item("j", "misc", {}),
    ]));
    for (const type of ["journalArticle", "book", "bookSection", "conferencePaper", "thesis", "report", "manuscript", "document"]) {
      expect(text).toContain(`<z:itemType>${type}</z:itemType>`);
    }
    expect(text.match(/<z:itemType>bookSection<\/z:itemType>/g)).toHaveLength(2);
    expect(text.match(/<z:itemType>thesis<\/z:itemType>/g)).toHaveLength(2);
    expect(text).toMatch(/<bib:Article rdf:about="#item_1"><z:itemType>journalArticle</);
    expect(text).toMatch(/<bib:Book rdf:about="#item_2"><z:itemType>book</);
    expect(text).toMatch(/<bib:BookSection rdf:about="#item_3"><z:itemType>bookSection</);
    expect(text).toMatch(/<bib:BookSection rdf:about="#item_4"><z:itemType>bookSection</);
    expect(text).toMatch(/<rdf:Description rdf:about="#item_5"><z:itemType>conferencePaper</);
  });
});

describe("writeZoteroRdfLibrary item properties", () => {
  it("5.1c writes the title, authors as a Seq of foaf:Person with surname and givenName, and the year as dc:date", () => {
    const text = squashed(fixture());
    expect(text).toContain("<dc:title>A study of things</dc:title>");
    expect(text).toContain("<foaf:Person><foaf:surname>Smith</foaf:surname><foaf:givenName>John</foaf:givenName></foaf:Person>");
    expect(text).toContain("<rdf:Seq>");
    expect(text).toContain("<dc:date>2020</dc:date>");
    expect(text).toContain("<bib:authors>");
    expect(text).toContain("<bib:editors>");
  });

  it("5.1c leaves givenName out for a single-word author", () => {
    const text = squashed(libraryOf([item("p", "article", { authors: ["Plato"] })]));
    expect(text).toContain("<foaf:Person><foaf:surname>Plato</foaf:surname></foaf:Person>");
  });

  it("5.1c writes the venue, volume, issue and ISSN into a nested dcterms:isPartOf bib:Journal for an article", () => {
    const text = squashed(fixture());
    expect(text).toContain("<dcterms:isPartOf><bib:Journal>");
    expect(text).toContain("<dc:title>Journal of Things</dc:title>");
    expect(text).toContain("<prism:volume>12</prism:volume>");
    expect(text).toContain("<prism:number>3</prism:number>");
    expect(text).toContain("<dc:identifier>ISSN 1234-5678</dc:identifier>");
  });

  it("5.1c writes the container of a non-article as a bib:Book and none when venue, volume, issue and ISSN are all unset", () => {
    const text = squashed(libraryOf([item("a", "inproceedings", { venue: "Conference on Things" }), item("b", "article", {})]));
    expect(text).toContain("<dcterms:isPartOf><bib:Book>");
    expect(text.match(/dcterms:isPartOf>/g)).toHaveLength(2);
  });

  it("5.1c writes pages, publisher, DOI, ISBN, URL, abstract and language", () => {
    const text = squashed(fixture());
    expect(text).toContain("<bib:pages>100-110</bib:pages>");
    expect(text).toContain("<dc:publisher><foaf:Organization><foaf:name>Pub House</foaf:name></foaf:Organization></dc:publisher>");
    expect(text).toContain("<dc:identifier>DOI 10.1000/xyz</dc:identifier>");
    expect(text).toContain("<dc:identifier>ISBN 9783161484100</dc:identifier>");
    expect(text).toContain("<dc:identifier><dcterms:URI><rdf:value>https://example.org/things</rdf:value></dcterms:URI></dc:identifier>");
    expect(text).toContain("<dcterms:abstract>An abstract about things.</dcterms:abstract>");
    expect(text).toContain("<z:language>en</z:language>");
  });

  it("5.1c writes a dc:subject per tag and a z:AutomaticTag subject per keyword", () => {
    const text = squashed(fixture());
    expect(text).toContain("<dc:subject>alpha</dc:subject>");
    expect(text).toContain("<dc:subject>beta gamma</dc:subject>");
    expect(text).toContain("<dc:subject><z:AutomaticTag><rdf:value>delta</rdf:value></z:AutomaticTag></dc:subject>");
  });

  it("5.1c escapes & < > and quotes in text, so the reader gets the original back", () => {
    const title = `Fish & <Chips> "q" 'a'`;
    const text = writeZoteroRdfLibrary(libraryOf([item("esc", "article", { title })]));
    expect(text).not.toContain("<Chips>");
    expect(text).toContain("Fish &amp; &lt;Chips&gt;");
    expect(readZoteroRdfLibrary(text, { name: "x" }).items[0]!.fields.title).toBe(title);
  });
});

describe("writeZoteroRdfLibrary notes", () => {
  it("5.1c links each note with dcterms:isReferencedBy to a bib:Memo whose rdf:value is the note as HTML, escaped once more", () => {
    const text = squashed(fixture());
    expect(text).toContain('<dcterms:isReferencedBy rdf:resource="#note_1"/>');
    expect(text).toContain('<dcterms:isReferencedBy rdf:resource="#note_2"/>');
    expect(text).toContain('<bib:Memo rdf:about="#note_1">');
    expect(text).toContain("&lt;p&gt;First paragraph.&lt;/p&gt;");
    expect(text).toContain("&lt;p&gt;Second paragraph.&lt;/p&gt;");
    expect(text).toContain("&lt;p&gt;Another note&lt;/p&gt;");
  });

  it("5.1b escapes the text of a note twice so the reader's HTML note converts back to the original", () => {
    const original = "a < b & c";
    const back = readZoteroRdfLibrary(writeZoteroRdfLibrary(libraryOf([item("n", "article", {}, { notes: [{ format: "markdown", text: original }] })])), { name: "x" });
    expect(back.items[0]!.notes[0]!.format).toBe("html");
    expect(htmlToMarkdown(back.items[0]!.notes[0]!.text)).toBe(original);
  });
});

describe("writeZoteroRdfLibrary attachments", () => {
  it("5.1c writes a z:Attachment with the path as <rdf:resource> and as z:path, linked with link:link", () => {
    const text = squashed(fixture());
    expect(text).toContain('<link:link rdf:resource="#attachment_1"/>');
    expect(text).toContain('rdf:about="#attachment_1"');
    expect(text).toContain("<z:Attachment");
    expect(text).toContain('<rdf:resource rdf:resource="files/Thesis/Chapter 1/Smith 2020 - A study of things.pdf"/>');
    expect(text).toContain('<z:path rdf:resource="files/Thesis/Chapter 1/Smith 2020 - A study of things.pdf"/>');
    expect(text).toContain("<z:itemType>attachment</z:itemType>");
    expect(text).toContain("<z:linkMode>0</z:linkMode>");
    expect(text).toContain("<link:type>application/pdf</link:type>");
  });

  it("5.1b gives back the attachment path, mime type and title through the reader", () => {
    const back = readZoteroRdfLibrary(writeZoteroRdfLibrary(fixture()), { name: "x" });
    expect(byTitle(back, "A study of things").attachments).toEqual([{ sourcePath: "files/Thesis/Chapter 1/Smith 2020 - A study of things.pdf", mime: "application/pdf", title: "Full Text PDF" }]);
    expect(byTitle(back, "The big book").attachments).toEqual([]);
  });
});

describe("writeZoteroRdfLibrary collections", () => {
  it("5.1c writes a z:Collection per folder with dc:title and dcterms:hasPart to its items and child collections", () => {
    const text = squashed(fixture());
    expect(text.match(/<z:Collection rdf:about="#collection_\d+">/g)).toHaveLength(3);
    expect(text).toContain("<dc:title>Reading</dc:title>");
    expect(text).toContain("<dc:title>Thesis</dc:title>");
    expect(text).toContain("<dc:title>Chapter 1</dc:title>");
    expect(text).toMatch(/<z:Collection rdf:about="#collection_\d+"><dc:title>Thesis<\/dc:title>(<dcterms:hasPart rdf:resource="#[a-z]+_\d+"\/>)+<\/z:Collection>/);
  });

  it("5.1c writes the collections after the items", () => {
    const text = writeZoteroRdfLibrary(fixture());
    expect(text.lastIndexOf('rdf:about="#item_')).toBeLessThan(text.indexOf("<z:Collection"));
  });
});

describe("writeZoteroRdfLibrary round trip through readZoteroRdfLibrary", () => {
  const back = (): MigrationLibrary => readZoteroRdfLibrary(writeZoteroRdfLibrary(fixture()), { name: "x" });

  it("5.1b gives back the same items, matched by title", () => {
    expect(back().items.map((i) => i.fields.title)).toEqual(fixture().items.map((i) => i.fields.title));
  });

  it("5.1b gives back the entry types: inbook as incollection, mastersthesis as phdthesis, misc as misc", () => {
    const types = Object.fromEntries(back().items.map((i) => [i.fields.title, i.entryType]));
    expect(types).toEqual({
      "A study of things": "article", "The big book": "book", "Talk about things": "inproceedings", "A draft": "unpublished", "A chapter": "incollection",
      "An inbook part": "incollection", "A thesis": "phdthesis", "A master thesis": "phdthesis", "A report": "techreport", "A misc thing": "misc",
    });
  });

  it("5.1b gives back the same authors and years", () => {
    const result = back();
    for (const original of fixture().items) {
      const read = byTitle(result, original.fields.title);
      expect([read.fields.authors, read.fields.year]).toEqual([original.fields.authors, original.fields.year]);
    }
  });

  it("5.1b gives back the venue of every type", () => {
    const result = back();
    for (const original of fixture().items) {
      expect(byTitle(result, original.fields.title).fields.venue).toBe(original.fields.venue);
    }
  });

  it("5.1b gives back volume, issue, pages, doi, url, issn, abstract, publisher, language, isbn and editors", () => {
    const result = back();
    expect(byTitle(result, "A study of things").fields).toMatchObject({ volume: "12", issue: "3", pages: "100-110", doi: "10.1000/xyz", url: "https://example.org/things", issn: "1234-5678", abstract: "An abstract about things.", publisher: "Pub House", language: "en" });
    expect(byTitle(result, "The big book").fields).toMatchObject({ isbn: "9783161484100", editors: ["Bea Boss"] });
  });

  it("5.1b gives back tags and keywords apart", () => {
    const smith = byTitle(back(), "A study of things");
    expect([...smith.tags].sort()).toEqual(["alpha", "beta gamma"]);
    expect(smith.keywords).toEqual(["delta"]);
  });

  it("5.1b gives back the same collection name tree", () => {
    expect(nameTree(back().collections)).toEqual(nameTree(collections));
  });

  it("5.1b gives back each item in the same collections, compared as name paths", () => {
    const result = back();
    const original = namePaths(collections);
    const read = namePaths(result.collections);
    for (const item of fixture().items) {
      const expected = item.collectionKeys.map((key) => original.get(key)).sort();
      const actual = byTitle(result, item.fields.title).collectionKeys.map((key) => read.get(key)).sort();
      expect(actual).toEqual(expected);
    }
  });

  it("5.1b gives back one html note per note whose markdown equals the original", () => {
    const notes = byTitle(back(), "A study of things").notes;
    expect(notes.map((n) => n.format)).toEqual(["html", "html"]);
    expect(notes.map((n) => htmlToMarkdown(n.text))).toEqual(["First paragraph.\n\nSecond paragraph.", "Another note"]);
    expect(byTitle(back(), "The big book").notes).toEqual([]);
  });

  it("5.1b reports no problems for what the writer wrote", () => {
    expect(back().problems).toEqual([]);
  });
});

describe("readZoteroRdfLibrary attachment path as <rdf:resource>", () => {
  const NAMESPACES = [
    'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"', 'xmlns:z="http://www.zotero.org/namespaces/export#"', 'xmlns:dcterms="http://purl.org/dc/terms/"',
    'xmlns:dc="http://purl.org/dc/elements/1.1/"', 'xmlns:bib="http://purl.org/net/biblio#"', 'xmlns:foaf="http://xmlns.com/foaf/0.1/"',
    'xmlns:link="http://purl.org/rss/1.0/modules/link/"', 'xmlns:prism="http://prismstandard.org/namespaces/1.2/basic/"',
  ].join(" ");

  const rdfWith = (pathElements: string): string => `<?xml version="1.0"?>
<rdf:RDF ${NAMESPACES}>
  <bib:Article rdf:about="#item_1">
    <z:itemType>journalArticle</z:itemType>
    <dc:title>Linked paper</dc:title>
    <link:link rdf:resource="#attachment_1"/>
  </bib:Article>
  <z:Attachment rdf:about="#attachment_1">
    <z:itemType>attachment</z:itemType>
    ${pathElements}
    <dc:title>Full Text PDF</dc:title>
    <z:linkMode>1</z:linkMode>
    <link:type>application/pdf</link:type>
  </z:Attachment>
</rdf:RDF>`;

  it("5.1b reads <rdf:resource rdf:resource=\"files/…\"/> as the attachment's path when there is no z:path", () => {
    const library = readZoteroRdfLibrary(rdfWith('<rdf:resource rdf:resource="files/11/linked.pdf"/>'), { name: "x" });
    expect(library.items[0]!.attachments).toEqual([{ sourcePath: "files/11/linked.pdf", mime: "application/pdf", title: "Full Text PDF" }]);
  });

  it("5.1b still reads a z:path alone", () => {
    const library = readZoteroRdfLibrary(rdfWith('<z:path rdf:resource="files/11/only-path.pdf"/>'), { name: "x" });
    expect(library.items[0]!.attachments.map((a) => a.sourcePath)).toEqual(["files/11/only-path.pdf"]);
  });

  it("5.1b prefers the rdf:resource element over z:path when both are present", () => {
    const library = readZoteroRdfLibrary(rdfWith('<rdf:resource rdf:resource="files/11/resource.pdf"/><z:path rdf:resource="files/11/other.pdf"/>'), { name: "x" });
    expect(library.items[0]!.attachments.map((a) => a.sourcePath)).toEqual(["files/11/resource.pdf"]);
  });

  it("5.1b still skips a linked-URL attachment (z:linkMode 3) that has an rdf:resource", () => {
    const text = rdfWith('<rdf:resource rdf:resource="https://example.org/page"/>').replace("<z:linkMode>1</z:linkMode>", "<z:linkMode>3</z:linkMode>");
    expect(readZoteroRdfLibrary(text, { name: "x" }).items[0]!.attachments).toEqual([]);
  });
});
