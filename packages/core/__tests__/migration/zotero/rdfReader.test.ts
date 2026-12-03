/** Verifies readZoteroRdfLibrary on a hand-written Zotero RDF export, and that it is registered for .rdf files; the A3 tests run reader -> planMigration -> applyMigration. */
import { strToU8, zipSync } from "fflate";

import { parseItemFile, readPaperOnFileSystem, type PaperRecord } from "@labshelf/core";

import { applyMigration } from "../../../src/migration/apply/applyMigration";
import type { MigrationCollection, MigrationItem, MigrationLibrary } from "../../../src/migration/model";
import { planMigration } from "../../../src/migration/plan/planMigration";
import { detectMigrationInput, readMigrationSource } from "../../../src/migration/source/detect";
import { createZipSource } from "../../../src/migration/source/zipSource";
import { readZoteroRdfLibrary } from "../../../src/migration/zotero/rdfReader";
import { makeHarness, PAPERS, pdfBytes } from "../../support/mutationHarness";

const NAMESPACES = [
  'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"',
  'xmlns:z="http://www.zotero.org/namespaces/export#"',
  'xmlns:dcterms="http://purl.org/dc/terms/"',
  'xmlns:dc="http://purl.org/dc/elements/1.1/"',
  'xmlns:bib="http://purl.org/net/biblio#"',
  'xmlns:foaf="http://xmlns.com/foaf/0.1/"',
  'xmlns:link="http://purl.org/rss/1.0/modules/link/"',
  'xmlns:prism="http://prismstandard.org/namespaces/1.2/basic/"',
].join(" ");

/** Collections: Thesis > (Chapter 1, Chapter 2), then Reading list. Items: A (Chapter 2 + Reading list), B (Thesis), C (none), D (Chapter 1). */
const RDF = `<?xml version="1.0"?>
<rdf:RDF ${NAMESPACES}>
  <bib:Article rdf:about="#item_1">
    <z:itemType>journalArticle</z:itemType>
    <dcterms:isPartOf>
      <bib:Journal>
        <dc:title>Journal of Things</dc:title>
        <prism:volume>12</prism:volume>
        <prism:number>3</prism:number>
      </bib:Journal>
    </dcterms:isPartOf>
    <bib:authors>
      <rdf:Seq>
        <rdf:li><foaf:Person><foaf:surname>Smith</foaf:surname><foaf:givenName>John</foaf:givenName></foaf:Person></rdf:li>
        <rdf:li><foaf:Person><foaf:surname>Doe</foaf:surname><foaf:givenName>Jane</foaf:givenName></foaf:Person></rdf:li>
      </rdf:Seq>
    </bib:authors>
    <dc:title>A study of things</dc:title>
    <dc:date>2020-03-01</dc:date>
    <bib:pages>100-110</bib:pages>
    <dc:identifier>DOI 10.1000/xyz</dc:identifier>
    <dc:identifier><dcterms:URI><rdf:value>https://example.org/things</rdf:value></dcterms:URI></dc:identifier>
    <dcterms:abstract>An abstract about things.</dcterms:abstract>
    <z:language>en</z:language>
    <dc:subject>alpha</dc:subject>
    <dc:subject>beta</dc:subject>
    <dc:subject><z:AutomaticTag><rdf:value>auto keyword</rdf:value></z:AutomaticTag></dc:subject>
    <link:link rdf:resource="#item_11"/>
    <link:link rdf:resource="#item_12"/>
    <dcterms:isReferencedBy rdf:resource="#item_20"/>
  </bib:Article>
  <bib:Book rdf:about="#item_2">
    <z:itemType>book</z:itemType>
    <bib:authors><rdf:Seq><rdf:li><foaf:Person><foaf:surname>Roe</foaf:surname><foaf:givenName>Richard</foaf:givenName></foaf:Person></rdf:li></rdf:Seq></bib:authors>
    <bib:editors><rdf:Seq><rdf:li><foaf:Person><foaf:surname>Boss</foaf:surname><foaf:givenName>Bea</foaf:givenName></foaf:Person></rdf:li></rdf:Seq></bib:editors>
    <dc:title>The big book</dc:title>
    <dc:date>2015</dc:date>
    <dc:publisher><foaf:Organization><foaf:name>Fine Press</foaf:name></foaf:Organization></dc:publisher>
    <dc:identifier>ISBN 978-0-12-345678-9</dc:identifier>
  </bib:Book>
  <bib:Article rdf:about="#item_3">
    <z:itemType>conferencePaper</z:itemType>
    <dc:title>Loose conference paper</dc:title>
    <dc:date>2018</dc:date>
  </bib:Article>
  <bib:Article rdf:about="#item_4">
    <z:itemType>journalArticle</z:itemType>
    <dc:title>Paper in chapter one</dc:title>
    <dc:date>2017</dc:date>
  </bib:Article>
  <z:Attachment rdf:about="#item_11">
    <z:itemType>attachment</z:itemType>
    <z:path rdf:resource="files/11/smith.pdf"/>
    <dc:title>Full Text PDF</dc:title>
    <z:linkMode>1</z:linkMode>
    <link:type>application/pdf</link:type>
  </z:Attachment>
  <z:Attachment rdf:about="#item_12">
    <z:itemType>attachment</z:itemType>
    <dc:title>Web link</dc:title>
    <z:linkMode>3</z:linkMode>
    <link:type>text/html</link:type>
  </z:Attachment>
  <bib:Memo rdf:about="#item_20">
    <rdf:value>&lt;p&gt;An &lt;b&gt;html&lt;/b&gt; note&lt;/p&gt;</rdf:value>
  </bib:Memo>
  <bib:Memo rdf:about="#item_30">
    <rdf:value>&lt;p&gt;A standalone note&lt;/p&gt;</rdf:value>
  </bib:Memo>
  <z:Collection rdf:about="#collection_1">
    <dc:title>Thesis</dc:title>
    <dcterms:hasPart rdf:resource="#collection_2"/>
    <dcterms:hasPart rdf:resource="#collection_3"/>
    <dcterms:hasPart rdf:resource="#item_2"/>
  </z:Collection>
  <z:Collection rdf:about="#collection_2">
    <dc:title>Chapter 1</dc:title>
    <dcterms:hasPart rdf:resource="#item_4"/>
  </z:Collection>
  <z:Collection rdf:about="#collection_3">
    <dc:title>Chapter 2</dc:title>
    <dcterms:hasPart rdf:resource="#item_1"/>
  </z:Collection>
  <z:Collection rdf:about="#collection_4">
    <dc:title>Reading list</dc:title>
    <dcterms:hasPart rdf:resource="#item_1"/>
  </z:Collection>
</rdf:RDF>
`;

const OPTS = { name: "Exported Items.rdf" };

function read(text = RDF, options: { name: string; kind?: MigrationLibrary["source"]["kind"] } = OPTS): MigrationLibrary {
  return readZoteroRdfLibrary(text, options);
}

function itemTitled(library: MigrationLibrary, title: string): MigrationItem {
  const found = library.items.find((item) => item.fields.title === title);
  if (!found) throw new Error(`no item titled ${title}; have ${library.items.map((i) => i.fields.title).join(", ")}`);
  return found;
}

function findCollection(nodes: readonly MigrationCollection[], name: string): MigrationCollection | undefined {
  for (const node of nodes) {
    if (node.name === name) return node;
    const inner = findCollection(node.children, name);
    if (inner) return inner;
  }
  return undefined;
}

/** The names of the collections an item belongs to, sorted. */
function collectionNamesOf(library: MigrationLibrary, item: MigrationItem): string[] {
  const names = new Map<string, string>();
  const walk = (nodes: readonly MigrationCollection[]): void => {
    for (const node of nodes) { names.set(node.key, node.name); walk(node.children); }
  };
  walk(library.collections);
  return item.collectionKeys.map((key) => names.get(key) ?? `?${key}`).sort();
}

describe("readZoteroRdfLibrary collections", () => {
  it("3.2b returns the nested z:Collection tree with children under their parent, roots in document order", () => {
    const { collections } = read();

    expect(collections.map((c) => c.name)).toEqual(["Thesis", "Reading list"]);
    expect(collections[0]!.children.map((c) => c.name)).toEqual(["Chapter 1", "Chapter 2"]);
    expect(collections[1]!.children).toEqual([]);
    expect(findCollection(collections, "Chapter 2")!.children).toEqual([]);
  });

  it("3.2b gives every collection a distinct key", () => {
    const keys: string[] = [];
    const walk = (nodes: readonly MigrationCollection[]): void => { for (const n of nodes) { keys.push(n.key); walk(n.children); } };
    walk(read().collections);

    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(4);
  });

  it("3.2b lists the collections each item is part of, an item in two collections in both", () => {
    const library = read();

    expect(collectionNamesOf(library, itemTitled(library, "A study of things"))).toEqual(["Chapter 2", "Reading list"]);
    expect(collectionNamesOf(library, itemTitled(library, "The big book"))).toEqual(["Thesis"]);
    expect(collectionNamesOf(library, itemTitled(library, "Paper in chapter one"))).toEqual(["Chapter 1"]);
    expect(itemTitled(library, "Loose conference paper").collectionKeys).toEqual([]);
  });
});

describe("readZoteroRdfLibrary items", () => {
  it("3.2b returns the bibliographic items only, not attachments or notes, and every key is distinct", () => {
    const library = read();

    expect(library.items.map((i) => i.fields.title).sort()).toEqual(["A study of things", "Loose conference paper", "Paper in chapter one", "The big book"]);
    expect(new Set(library.items.map((i) => i.key)).size).toBe(4);
  });

  it("3.2b reads title, authors in `given surname` form, year, venue, pages, abstract and language of an article", () => {
    const { fields, entryType } = itemTitled(read(), "A study of things");

    expect(entryType).toBe("article");
    expect(fields.authors).toEqual(["John Smith", "Jane Doe"]);
    expect(fields.year).toBe(2020);
    expect(fields.venue).toBe("Journal of Things");
    expect(fields.pages).toBe("100-110");
    expect(fields.abstract).toBe("An abstract about things.");
    expect(fields.language).toBe("en");
  });

  it("3.2b reads volume and issue from the journal the article is part of", () => {
    const { fields } = itemTitled(read(), "A study of things");

    expect(fields.volume).toBe("12");
    expect(fields.issue).toBe("3");
  });

  it("3.2b reads the DOI from a 'DOI <x>' identifier and the URL from a dcterms:URI identifier", () => {
    const { fields } = itemTitled(read(), "A study of things");

    expect(fields.doi).toBe("10.1000/xyz");
    expect(fields.url).toBe("https://example.org/things");
  });

  it("3.2b reads a book's editors, publisher organisation name and ISBN", () => {
    const { fields, entryType } = itemTitled(read(), "The big book");

    expect(entryType).toBe("book");
    expect(fields.authors).toEqual(["Richard Roe"]);
    expect(fields.editors).toEqual(["Bea Boss"]);
    expect(fields.publisher).toBe("Fine Press");
    expect(fields.isbn).toBe("978-0-12-345678-9");
    expect(fields.year).toBe(2015);
  });

  it("3.2b derives the entry type from z:itemType", () => {
    expect(itemTitled(read(), "Loose conference paper").entryType).toBe("inproceedings");
  });

  it("3.2b falls back to the element name for the type when z:itemType is absent", () => {
    const doc = (element: string) => `<rdf:RDF ${NAMESPACES}><${element} rdf:about="#i1"><dc:title>T ${element}</dc:title></${element}></rdf:RDF>`;

    expect(read(doc("bib:Article")).items[0]!.entryType).toBe("article");
    expect(read(doc("bib:Book")).items[0]!.entryType).toBe("book");
    expect(read(doc("bib:BookSection")).items[0]!.entryType).toBe("incollection");
    expect(read(doc("bib:Recording")).items[0]!.entryType).toBe("misc");
  });

  it("3.2b turns dc:subject strings into tags and automatic tags into keywords", () => {
    const item = itemTitled(read(), "A study of things");

    expect([...item.tags].sort()).toEqual(["alpha", "beta"]);
    expect(item.keywords).toEqual(["auto keyword"]);
  });

  it("3.2b keeps an item without tags, notes or attachments with empty lists", () => {
    const item = itemTitled(read(), "Loose conference paper");

    expect(item.tags).toEqual([]);
    expect(item.notes).toEqual([]);
    expect(item.attachments).toEqual([]);
    expect(item.annotations).toEqual([]);
  });
});

describe("readZoteroRdfLibrary notes and attachments", () => {
  it("3.2b returns the bib:Memo an item references as an HTML note with its markup intact", () => {
    const item = itemTitled(read(), "A study of things");

    expect(item.notes).toHaveLength(1);
    expect(item.notes[0]).toMatchObject({ format: "html", text: "<p>An <b>html</b> note</p>" });
  });

  it("3.2b reads a note nested inside dcterms:isReferencedBy", () => {
    const text = `<rdf:RDF ${NAMESPACES}>
      <bib:Book rdf:about="#i1"><z:itemType>book</z:itemType><dc:title>Nested</dc:title>
        <dcterms:isReferencedBy><bib:Memo rdf:about="#n1"><rdf:value><![CDATA[<p>cdata note</p>]]></rdf:value></bib:Memo></dcterms:isReferencedBy>
      </bib:Book></rdf:RDF>`;

    const [item] = read(text).items;

    expect(item!.notes.map((n) => n.text)).toEqual(["<p>cdata note</p>"]);
  });

  it("3.2b reports a standalone note as a problem and does not return it as an item", () => {
    const library = read();

    expect(library.problems.length).toBeGreaterThanOrEqual(1);
    expect(library.items.every((item) => item.notes.every((n) => !n.text.includes("standalone")))).toBe(true);
  });

  it("3.2b returns an attachment's relative path as written, with its mime type and title", () => {
    const item = itemTitled(read(), "A study of things");

    expect(item.attachments).toEqual([{ sourcePath: "files/11/smith.pdf", mime: "application/pdf", title: "Full Text PDF" }]);
  });

  it("3.2b skips a linked-URL attachment (z:linkMode 3)", () => {
    const item = itemTitled(read(), "A study of things");

    expect(item.attachments.map((a) => a.title)).not.toContain("Web link");
  });
});

describe("readZoteroRdfLibrary source", () => {
  it("3.2b defaults the source kind to zotero and keeps the name", () => {
    expect(read().source).toEqual({ kind: "zotero", name: "Exported Items.rdf" });
  });

  it("3.2b uses the kind it is given", () => {
    expect(read(RDF, { name: "x.rdf", kind: "rdf" }).source.kind).toBe("rdf");
  });

  it("3.2b throws 'Not an RDF file' for text that is not XML", () => {
    expect(() => read("just some text")).toThrow("Not an RDF file");
  });
});

function zippedExport() {
  return createZipSource(zipSync({
    "Exported Items/Exported Items.rdf": strToU8(RDF),
    "Exported Items/files/11/smith.pdf": pdfBytes("smith"),
    // a second top-level entry keeps the 'Exported Items/' folder (a single top folder is removed by the zip source)
    "README.txt": strToU8("exported from Zotero"),
  }), "My Library.zip");
}

describe("readMigrationSource with a .rdf file", () => {
  it("3.2b reads a detected .rdf file with the Zotero RDF reader, attachment paths relative to the source root", async () => {
    const source = zippedExport();

    const input = await detectMigrationInput(source);
    const library = await readMigrationSource(source, input, { kind: "zotero" });

    expect(input).toEqual({ kind: "rdf", path: "Exported Items/Exported Items.rdf" });
    expect(library.items).toHaveLength(4);
    expect(library.source.kind).toBe("zotero");
    expect(itemTitled(library, "A study of things").attachments[0]!.sourcePath).toBe("Exported Items/files/11/smith.pdf");
    expect(library.collections.map((c) => c.name)).toEqual(["Thesis", "Reading list"]);
  });
});

describe("a Zotero RDF export through the planner and applier", () => {
  async function importExport() {
    const h = makeHarness();
    const source = zippedExport();
    const library = await readMigrationSource(source, await detectMigrationInput(source), { kind: "zotero" });
    const plan = planMigration(library, [], { takenRootNames: [] });
    const result = await applyMigration(h.ctx, library, plan, {
      source, libraryRoot: PAPERS, takenIds: () => [], sidecar: { importAnnotations: async () => [] },
    });
    const records: PaperRecord[] = [];
    for (const outcome of result.outcomes) {
      if (outcome.status === "added") {
        const record = await readPaperOnFileSystem(h.ctx, outcome.record.path);
        if (record) records.push(record);
      }
    }
    return { h, library, plan, result, records };
  }

  const recordTitled = (records: PaperRecord[], title: string): PaperRecord => {
    const found = records.find((r) => r.title === title);
    if (!found) throw new Error(`no paper titled ${title}`);
    return found;
  };

  it("A3 plans the nested collection tree as folders under 'From Zotero'", async () => {
    const { plan } = await importExport();

    expect(plan.rootFolder).toBe("From Zotero");
    expect([...plan.folders].sort()).toEqual([
      "From Zotero", "From Zotero/Reading list", "From Zotero/Thesis", "From Zotero/Thesis/Chapter 1", "From Zotero/Thesis/Chapter 2",
    ]);
  });

  it("A3 plans an item in two collections into the first in tree order, with the other as a tag", async () => {
    const { plan } = await importExport();

    const planned = plan.items.find((i) => i.title === "A study of things")!;

    expect(planned.state).toBe("new");
    expect(planned.folder).toBe("From Zotero/Thesis/Chapter 2");
    expect(planned.tags).toEqual(expect.arrayContaining(["Reading list", "alpha", "beta"]));
  });

  it("A3 plans items in a single collection into it and items in none at the root folder", async () => {
    const { plan } = await importExport();

    expect(plan.items.find((i) => i.title === "The big book")!.folder).toBe("From Zotero/Thesis");
    expect(plan.items.find((i) => i.title === "Paper in chapter one")!.folder).toBe("From Zotero/Thesis/Chapter 1");
    expect(plan.items.find((i) => i.title === "Loose conference paper")!.folder).toBe("From Zotero");
  });

  it("A3 writes the papers into the collection folders, with the extra collection as a tag, the PDF and the HTML note", async () => {
    const { h, result, records } = await importExport();

    expect(result.outcomes.map((o) => o.status)).toEqual(["added", "added", "added", "added"]);
    const study = recordTitled(records, "A study of things");
    expect(study.path.startsWith(`${PAPERS}/From Zotero/Thesis/Chapter 2/`)).toBe(true);
    expect(study.tags).toEqual(expect.arrayContaining(["Reading list", "alpha", "beta"]));
    expect(study).toMatchObject({ year: 2020, doi: "10.1000/xyz", hasPdf: true });
    expect(await h.fs.readFile(`${study.path}/paper.pdf`)).toEqual(pdfBytes("smith"));
    const notes = parseItemFile(await h.fs.readText(`${study.path}/notes.qmd`)).segments.flatMap((s) => (s.kind === "item" ? [s] : []));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.body).toContain("An **html** note");
    expect(recordTitled(records, "The big book").path.startsWith(`${PAPERS}/From Zotero/Thesis/`)).toBe(true);
    expect(recordTitled(records, "Loose conference paper").path.startsWith(`${PAPERS}/From Zotero/`)).toBe(true);
    expect(recordTitled(records, "Loose conference paper").tags ?? []).not.toContain("Reading list");
  });
});
