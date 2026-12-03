/** Verifies readPaperpileJson on a hand-made Paperpile JSON export: folders become a collection tree, labels become tags, fields come from the reference objects. */
import type { MigrationCollection, MigrationItem, MigrationLibrary } from "../../../src/migration/model.js";
import { readPaperpileJson } from "../../../src/migration/paperpile/paperpileReader.js";

const author = (first: string, last: string, id: string) => ({ initials: first[0], first, formatted: `${last} ${first[0]}`, _id: id, last });

const ALDER = {
  _id: "00000000-0000-4000-8000-000000000001",
  sha1: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  citekey: "Alder2012-qw",
  pubtype: "PP_ARTICLE",
  kind: "Research Article",
  created: 1500000000.5,
  updated: 1500000001.5,
  id_list: ["doi:10.1000/alder.1", "pmid:123456"],
  count_index: ["PP_ARTICLE", "HAS_PDF"],
  title: "Measuring waves in thin films",
  abstract: "About waves.",
  journal: "J Waves",
  journalfull: "Journal of Waves",
  volume: "5",
  issue: "2",
  pages: "10-20",
  doi: "10.1000/alder.1",
  url: ["https://example.org/alder"],
  author: [author("Maria", "Alder", "a-1"), author("Tom", "Brook", "a-2")],
  published: { year: "2012", month: "8", day: "24" },
  labels: ["label-1", "label-2"],
  labelsNamed: ["interesting", "to read"],
  folders: ["folder-1"],
  foldersNamed: ["Physics"],
  subfolders: ["All Papers/A"],
  attachments: [{ _id: "att-1", pub_id: "00000000-0000-4000-8000-000000000001", article_pdf: 1, filename: "Alder and Brook 2012 - Measuring waves in thin films.pdf", mimeType: "application/pdf", gdrive_id: "drive-id-1", subfolders: ["All Papers/A"] }],
};

const COLE = {
  _id: "00000000-0000-4000-8000-000000000002",
  citekey: "Cole2009-zz",
  pubtype: "PP_ARTICLE",
  title: "Lenses and light",
  journal: "Optics Letters",
  author: [author("Ann", "Cole", "a-3")],
  published: { year: "2009" },
  labels: ["label-1"],
  labelsNamed: ["interesting"],
  folders: ["folder-2", "folder-1"],
  foldersNamed: ["Physics/Optics"],
  attachments: [],
};

const DUNN = {
  _id: "00000000-0000-4000-8000-000000000003",
  citekey: "Dunn2015-ab",
  pubtype: "PP_ARTICLE",
  title: "Backlog item",
  author: [author("Ed", "Dunn", "a-4")],
  published: { year: "2015", month: "3" },
  labels: [],
  labelsNamed: [],
  folders: ["folder-3"],
  foldersNamed: ["_Tsundoku"],
  attachments: [],
};

const EVANS = {
  _id: "00000000-0000-4000-8000-000000000004",
  citekey: "Evans2020-cd",
  pubtype: "PP_ARTICLE",
  title: "Unfiled and unlabelled",
  author: [author("Eve", "Evans", "a-5")],
  published: { year: "2020" },
  labels: [],
  labelsNamed: [],
  folders: [],
  foldersNamed: [],
  attachments: [],
};

const JSON_TEXT = JSON.stringify([ALDER, COLE, DUNN, EVANS]);
const library = readPaperpileJson(JSON_TEXT, { name: "Paperpile.json" });

/** Maps every collection key to its slash-joined name path. */
function pathsByKey(collections: MigrationCollection[], prefix = ""): Map<string, string> {
  const found = new Map<string, string>();
  for (const collection of collections) {
    const path = prefix === "" ? collection.name : `${prefix}/${collection.name}`;
    found.set(collection.key, path);
    for (const [key, childPath] of pathsByKey(collection.children, path)) found.set(key, childPath);
  }
  return found;
}

const foldersOf = (lib: MigrationLibrary, item: MigrationItem): string[] => {
  const paths = pathsByKey(lib.collections);
  return item.collectionKeys.map((key) => paths.get(key) ?? `?${key}`);
};

const byCiteKey = (citeKey: string): MigrationItem => {
  const item = library.items.find((candidate) => candidate.citeKey === citeKey);
  if (!item) throw new Error(`No item ${citeKey}`);
  return item;
};

const names = (collections: MigrationCollection[]): string[] => collections.map((collection) => collection.name).sort();

describe("readPaperpileJson", () => {
  it("7.2b reports the source as kind paperpile with the given name", () => {
    expect(library.source).toEqual({ kind: "paperpile", name: "Paperpile.json" });
  });

  it("7.2b reads one item per reference object", () => {
    expect(library.items.map((item) => item.citeKey).sort()).toEqual(["Alder2012-qw", "Cole2009-zz", "Dunn2015-ab", "Evans2020-cd"]);
  });

  it("7.2b turns folder names into collections", () => {
    expect(names(library.collections)).toEqual(["Physics", "_Tsundoku"]);
  });

  it("7.2b puts an item in the collection named by its foldersNamed entry", () => {
    expect(foldersOf(library, byCiteKey("Alder2012-qw"))).toContain("Physics");
    expect(foldersOf(library, byCiteKey("Dunn2015-ab"))).toContain("_Tsundoku");
  });

  it("7.2b builds a tree from a slash-joined folder path and reuses the parent collection", () => {
    const physics = library.collections.filter((collection) => collection.name === "Physics");
    expect(physics).toHaveLength(1);
    expect(names(physics[0]!.children)).toEqual(["Optics"]);
    expect(foldersOf(library, byCiteKey("Cole2009-zz"))).toContain("Physics/Optics");
  });

  it("7.2b leaves an item without folders out of every collection", () => {
    expect(byCiteKey("Evans2020-cd").collectionKeys).toEqual([]);
  });

  it("7.2b turns labelsNamed into tags", () => {
    expect(byCiteKey("Alder2012-qw").tags).toEqual(expect.arrayContaining(["interesting", "to read"]));
    expect(byCiteKey("Cole2009-zz").tags).toEqual(expect.arrayContaining(["interesting"]));
  });

  it("7.2b gives an item without labels no tags", () => {
    expect(byCiteKey("Evans2020-cd").tags).toEqual([]);
    expect(byCiteKey("Dunn2015-ab").tags).toEqual([]);
  });

  it("7.2b keeps labels out of the collections and folders out of the tags", () => {
    const all = [...pathsByKey(library.collections).values()].join("|");
    expect(all).not.toContain("interesting");
    expect(all).not.toContain("to read");
    expect(byCiteKey("Alder2012-qw").tags).not.toContain("Physics");
    expect(byCiteKey("Dunn2015-ab").tags).not.toContain("_Tsundoku");
  });

  it("7.2b reads title, year, venue, volume, issue, pages, DOI, abstract and url", () => {
    const fields = byCiteKey("Alder2012-qw").fields;
    expect(fields.title).toBe("Measuring waves in thin films");
    expect(fields.year).toBe(2012);
    expect(fields.volume).toBe("5");
    expect(fields.issue).toBe("2");
    expect(fields.pages).toBe("10-20");
    expect(fields.doi).toBe("10.1000/alder.1");
    expect(fields.abstract).toBe("About waves.");
    expect(fields.url).toBe("https://example.org/alder");
    expect(fields.venue).toMatch(/Waves/);
  });

  it("7.2b reads authors in order with their family names", () => {
    const authors = byCiteKey("Alder2012-qw").fields.authors;
    expect(authors).toHaveLength(2);
    expect(authors[0]).toMatch(/Alder/);
    expect(authors[1]).toMatch(/Brook/);
  });

  it("7.2b reads a year given as a string when month and day are missing", () => {
    expect(byCiteKey("Cole2009-zz").fields.year).toBe(2009);
    expect(byCiteKey("Evans2020-cd").fields.year).toBe(2020);
  });

  it("7.2b maps the Paperpile article type to article", () => {
    expect(byCiteKey("Alder2012-qw").entryType).toBe("article");
  });

  it("7.2b reads fields that are missing as absent without a problem", () => {
    const fields = byCiteKey("Evans2020-cd").fields;
    expect(fields.doi).toBeUndefined();
    expect(fields.abstract).toBeUndefined();
    expect(library.problems).toEqual([]);
  });

  it("7.2b gives every item a distinct key", () => {
    expect(new Set(library.items.map((item) => item.key)).size).toBe(library.items.length);
  });

  it("7.2b returns an empty paperpile library for an empty array", () => {
    const empty = readPaperpileJson("[]", { name: "empty.json" });
    expect(empty.source).toEqual({ kind: "paperpile", name: "empty.json" });
    expect(empty.items).toEqual([]);
    expect(empty.collections).toEqual([]);
  });
});
