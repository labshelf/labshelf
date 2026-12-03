import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PDFDocument } from "pdf-lib";
import type { DatabaseSync } from "node:sqlite";
import type { MigrationItem, MigrationLibrary } from "../../../src/migration/model.js";
import { ZoteroLockedError, readZoteroDatabase } from "../../../src/migration/node/zoteroDatabase.js";
import { describeIfSqlite, placeholderEnvTest, sqliteAvailable } from "../../ai/node/sqliteAvailable";

placeholderEnvTest("readZoteroDatabase");

const LOCKED_MESSAGE = "Zotero is open and holds its database. Quit Zotero and try again.";

function sha256(file: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function listFilesRecursive(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full));
    else out.push(full);
  }
  return out;
}

function leftoverCopies(dir: string): string[] {
  return listFilesRecursive(dir).filter((file) => path.basename(file).startsWith("zotero.sqlite"));
}

function tmpCopyDirs(): string[] {
  return fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("labshelf-zotero-")).sort();
}

describeIfSqlite("readZoteroDatabase", () => {
  if (!sqliteAvailable()) return;
  const { DatabaseSync: Database } = require("node:sqlite") as typeof import("node:sqlite");

  // Field ids of the fixture.
  const FIELD = { title: 1, date: 2, abstractNote: 3, publicationTitle: 4, DOI: 5, url: 6, volume: 7, issue: 8, pages: 9, extra: 10, bookTitle: 11, publisher: 12, university: 13, ISBN: 14, language: 15, ISSN: 16, institution: 17, proceedingsTitle: 18, websiteTitle: 19 } as const;
  const TYPE = { journalArticle: 1, book: 2, conferencePaper: 3, thesis: 4, webpage: 5, note: 6, attachment: 7, annotation: 8 } as const;

  let valueCounter = 0;
  function insert(db: DatabaseSync, table: string, row: Record<string, string | number | null>): void {
    const columns = Object.keys(row);
    db.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...Object.values(row));
  }
  function setField(db: DatabaseSync, itemID: number, field: keyof typeof FIELD, value: string): void {
    valueCounter += 1;
    insert(db, "itemDataValues", { valueID: valueCounter, value });
    insert(db, "itemData", { itemID, fieldID: FIELD[field], valueID: valueCounter });
  }
  function addItem(db: DatabaseSync, itemID: number, type: keyof typeof TYPE, key: string, extra: { libraryID?: number; dateAdded?: string; dateModified?: string } = {}): void {
    insert(db, "items", {
      itemID,
      itemTypeID: TYPE[type],
      dateAdded: extra.dateAdded ?? "2022-03-04 05:06:07",
      dateModified: extra.dateModified ?? "2022-03-05 06:07:08",
      libraryID: extra.libraryID ?? 1,
      key,
    });
  }
  function addAttachment(db: DatabaseSync, itemID: number, key: string, parent: number | null, linkMode: number, contentType: string | null, attachmentPath: string | null): void {
    addItem(db, itemID, "attachment", key);
    insert(db, "itemAttachments", { itemID, parentItemID: parent, linkMode, contentType, path: attachmentPath });
  }
  function addNote(db: DatabaseSync, itemID: number, key: string, parent: number | null, html: string, dateAdded: string): void {
    addItem(db, itemID, "note", key, { dateAdded });
    insert(db, "itemNotes", { itemID, parentItemID: parent, note: html, title: "note" });
  }
  function addAnnotation(db: DatabaseSync, itemID: number, key: string, parent: number, row: { type: number; text?: string; comment?: string; color?: string; position: string; isExternal?: number }): void {
    addItem(db, itemID, "annotation", key, { dateAdded: "2023-01-02 03:04:05", dateModified: "2023-01-03 04:05:06" });
    insert(db, "itemAnnotations", {
      itemID,
      parentItemID: parent,
      type: row.type,
      text: row.text ?? null,
      comment: row.comment ?? null,
      color: row.color ?? "#ffd400",
      pageLabel: "1",
      sortIndex: "00000|000000|00000",
      position: row.position,
      isExternal: row.isExternal ?? 0,
    });
  }

  function buildDatabase(file: string, schemaVersion: number): void {
    const db = new Database(file);
    db.exec(`
      CREATE TABLE version (schema TEXT PRIMARY KEY, version INT NOT NULL);
      CREATE TABLE libraries (libraryID INTEGER PRIMARY KEY, type TEXT NOT NULL);
      CREATE TABLE itemTypes (itemTypeID INTEGER PRIMARY KEY, typeName TEXT);
      CREATE TABLE items (itemID INTEGER PRIMARY KEY, itemTypeID INT NOT NULL, dateAdded TIMESTAMP NOT NULL, dateModified TIMESTAMP NOT NULL, clientDateModified TIMESTAMP, libraryID INT NOT NULL, key TEXT NOT NULL, version INT DEFAULT 0, synced INT DEFAULT 0, UNIQUE (libraryID, key));
      CREATE TABLE fieldsCombined (fieldID INTEGER PRIMARY KEY, fieldName TEXT NOT NULL);
      CREATE TABLE itemDataValues (valueID INTEGER PRIMARY KEY, value UNIQUE);
      CREATE TABLE itemData (itemID INT, fieldID INT, valueID, PRIMARY KEY (itemID, fieldID));
      CREATE TABLE creators (creatorID INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT, fieldMode INT);
      CREATE TABLE creatorTypes (creatorTypeID INTEGER PRIMARY KEY, creatorType TEXT);
      CREATE TABLE itemCreators (itemID INT NOT NULL, creatorID INT NOT NULL, creatorTypeID INT NOT NULL DEFAULT 1, orderIndex INT NOT NULL DEFAULT 0, PRIMARY KEY (itemID, creatorID, creatorTypeID, orderIndex));
      CREATE TABLE collections (collectionID INTEGER PRIMARY KEY, collectionName TEXT NOT NULL, parentCollectionID INT DEFAULT NULL, libraryID INT NOT NULL, key TEXT NOT NULL);
      CREATE TABLE collectionItems (collectionID INT NOT NULL, itemID INT NOT NULL, orderIndex INT NOT NULL DEFAULT 0, PRIMARY KEY (collectionID, itemID));
      CREATE TABLE tags (tagID INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
      CREATE TABLE itemTags (itemID INT NOT NULL, tagID INT NOT NULL, type INT NOT NULL, PRIMARY KEY (itemID, tagID));
      CREATE TABLE itemNotes (itemID INTEGER PRIMARY KEY, parentItemID INT, note TEXT, title TEXT);
      CREATE TABLE itemAttachments (itemID INTEGER PRIMARY KEY, parentItemID INT, linkMode INT, contentType TEXT, charsetID INT, path TEXT, syncState INT DEFAULT 0);
      CREATE TABLE itemAnnotations (itemID INTEGER PRIMARY KEY, parentItemID INT NOT NULL, type INTEGER NOT NULL, authorName TEXT, text TEXT, comment TEXT, color TEXT, pageLabel TEXT, sortIndex TEXT NOT NULL, position TEXT NOT NULL, isExternal INT NOT NULL);
      CREATE TABLE deletedItems (itemID INTEGER PRIMARY KEY, dateDeleted DEFAULT CURRENT_TIMESTAMP NOT NULL);
    `);
    insert(db, "version", { schema: "userdata", version: schemaVersion });
    insert(db, "version", { schema: "system", version: 99 });
    insert(db, "libraries", { libraryID: 1, type: "user" });
    insert(db, "libraries", { libraryID: 2, type: "group" });
    for (const [typeName, itemTypeID] of Object.entries(TYPE)) insert(db, "itemTypes", { itemTypeID, typeName });
    for (const [fieldName, fieldID] of Object.entries(FIELD)) insert(db, "fieldsCombined", { fieldID, fieldName });
    insert(db, "creatorTypes", { creatorTypeID: 1, creatorType: "author" });
    insert(db, "creatorTypes", { creatorTypeID: 2, creatorType: "editor" });
    insert(db, "creatorTypes", { creatorTypeID: 3, creatorType: "contributor" });

    // Collections: Archive, Reading > (Background, Methods > Deep), plus one in a group library.
    insert(db, "collections", { collectionID: 1, collectionName: "Reading", parentCollectionID: null, libraryID: 1, key: "COLLREAD" });
    insert(db, "collections", { collectionID: 2, collectionName: "Archive", parentCollectionID: null, libraryID: 1, key: "COLLARCH" });
    insert(db, "collections", { collectionID: 3, collectionName: "Methods", parentCollectionID: 1, libraryID: 1, key: "COLLMETH" });
    insert(db, "collections", { collectionID: 4, collectionName: "Background", parentCollectionID: 1, libraryID: 1, key: "COLLBACK" });
    insert(db, "collections", { collectionID: 5, collectionName: "Deep", parentCollectionID: 3, libraryID: 1, key: "COLLDEEP" });
    insert(db, "collections", { collectionID: 6, collectionName: "Group stuff", parentCollectionID: null, libraryID: 2, key: "COLLGRUP" });

    // Item 1: journal article with everything.
    addItem(db, 1, "journalArticle", "ITEM0001", { dateAdded: "2022-03-04 05:06:07" });
    setField(db, 1, "title", "Deep learning for cells");
    setField(db, 1, "publicationTitle", "Nature Methods");
    setField(db, 1, "date", "2021-05-04 May 4, 2021");
    setField(db, 1, "DOI", "10.1000/xyz123");
    setField(db, 1, "abstractNote", "An abstract about cells.");
    setField(db, 1, "volume", "18");
    setField(db, 1, "issue", "5");
    setField(db, 1, "pages", "100-110");
    setField(db, 1, "ISSN", "1548-7091");
    setField(db, 1, "url", "https://example.org/paper");
    setField(db, 1, "extra", "Citation Key: smith2021deep\narXiv: 2105.01234");
    insert(db, "creators", { creatorID: 1, firstName: "John", lastName: "Smith", fieldMode: 0 });
    insert(db, "creators", { creatorID: 2, firstName: "", lastName: "WHO", fieldMode: 1 });
    insert(db, "creators", { creatorID: 3, firstName: "Ed", lastName: "Itor", fieldMode: 0 });
    insert(db, "creators", { creatorID: 4, firstName: "Con", lastName: "Tributor", fieldMode: 0 });
    insert(db, "creators", { creatorID: 5, firstName: "Jane", lastName: "Doe", fieldMode: 0 });
    insert(db, "itemCreators", { itemID: 1, creatorID: 1, creatorTypeID: 1, orderIndex: 1 });
    insert(db, "itemCreators", { itemID: 1, creatorID: 2, creatorTypeID: 1, orderIndex: 2 });
    insert(db, "itemCreators", { itemID: 1, creatorID: 5, creatorTypeID: 1, orderIndex: 0 });
    insert(db, "itemCreators", { itemID: 1, creatorID: 3, creatorTypeID: 2, orderIndex: 3 });
    insert(db, "itemCreators", { itemID: 1, creatorID: 4, creatorTypeID: 3, orderIndex: 4 });
    insert(db, "tags", { tagID: 1, name: "ml" });
    insert(db, "tags", { tagID: 2, name: "neural nets" });
    insert(db, "itemTags", { itemID: 1, tagID: 1, type: 0 });
    insert(db, "itemTags", { itemID: 1, tagID: 2, type: 1 });
    insert(db, "collectionItems", { collectionID: 1, itemID: 1 });
    insert(db, "collectionItems", { collectionID: 3, itemID: 1 });
    addNote(db, 10, "NOTE0002", 1, "<p>Hello <b>world</b></p>", "2022-04-05 06:07:08");
    addNote(db, 11, "NOTETRSH", 1, "<p>trashed child</p>", "2022-04-06 06:07:08");
    insert(db, "deletedItems", { itemID: 11 });
    addAttachment(db, 20, "ATTACH001", 1, 0, "application/pdf", "storage:a.pdf");
    addAttachment(db, 21, "ATTACH002", 1, 1, "text/plain", "storage:supp.txt");
    setField(db, 21, "title", "Supplement");
    addAttachment(db, 22, "ATTACH003", 1, 2, "application/pdf", "/abs/elsewhere/b.pdf");
    addAttachment(db, 23, "ATTACH004", 1, 3, "text/html", null);
    addAnnotation(db, 30, "ANNOHIGH", 20, { type: 1, text: "highlighted text", comment: "my comment", color: "#ffd400", position: JSON.stringify({ pageIndex: 2, rects: [[72, 700, 300, 712], [72, 686, 250, 698]] }) });
    addAnnotation(db, 31, "ANNONOTE", 20, { type: 2, comment: "check this", color: "#ff6666", position: JSON.stringify({ pageIndex: 0, rects: [[100, 500, 120, 520]] }) });
    addAnnotation(db, 32, "ANNOIMGE", 20, { type: 3, color: "#2ea8e5", position: JSON.stringify({ pageIndex: 3, rects: [[10, 10, 110, 90]] }) });
    addAnnotation(db, 33, "ANNOINKK", 20, { type: 4, color: "#aaaaaa", position: JSON.stringify({ pageIndex: 1, paths: [[1, 2, 3, 4, 5, 6]] }) });
    addAnnotation(db, 34, "ANNOUNDR", 20, { type: 5, text: "underlined", color: "#5fb236", position: JSON.stringify({ pageIndex: 4, rects: [[50, 100, 150, 112]] }) });
    addAnnotation(db, 35, "ANNOTEXT", 20, { type: 6, text: "free text", color: "#ffd400", position: JSON.stringify({ pageIndex: 5, rects: [[50, 100, 150, 112]] }) });
    addAnnotation(db, 36, "ANNOEXTR", 20, { type: 1, text: "already in pdf", position: JSON.stringify({ pageIndex: 6, rects: [[50, 100, 150, 112]] }), isExternal: 1 });

    // Item 2: book with a linked file under an unknown base folder.
    addItem(db, 2, "book", "ITEM0002");
    setField(db, 2, "title", "A Book of Things");
    setField(db, 2, "publisher", "Penguin");
    setField(db, 2, "ISBN", "9780141439518");
    setField(db, 2, "language", "en");
    addAttachment(db, 24, "ATTACH005", 2, 2, "application/pdf", "attachments:papers/c.pdf");

    // Item 3: conference paper with a proceedings title.
    addItem(db, 3, "conferencePaper", "ITEM0003");
    setField(db, 3, "title", "Scaling laws");
    setField(db, 3, "proceedingsTitle", "ICML 2020");
    setField(db, 3, "date", "Spring 1999");

    // Item 4: thesis with a university and a book section with a book title.
    addItem(db, 4, "thesis", "ITEM0004");
    setField(db, 4, "title", "A Thesis");
    setField(db, 4, "university", "MIT");
    setField(db, 4, "date", "June 1987");

    // Item 5: web page, no creators.
    addItem(db, 5, "webpage", "ITEM0005");
    setField(db, 5, "title", "An Example Page");
    setField(db, 5, "websiteTitle", "Example Blog");
    setField(db, 5, "url", "https://example.org/blog");
    insert(db, "collectionItems", { collectionID: 2, itemID: 5 });

    // Item 6: in the trash, with a child note and attachment.
    addItem(db, 6, "journalArticle", "ITEM0006");
    setField(db, 6, "title", "Trashed paper");
    insert(db, "deletedItems", { itemID: 6 });
    insert(db, "collectionItems", { collectionID: 2, itemID: 6 });
    addNote(db, 12, "NOTETRS2", 6, "<p>note of a trashed paper</p>", "2022-04-07 06:07:08");
    addAttachment(db, 25, "ATTACH006", 6, 0, "application/pdf", "storage:trashed.pdf");
    addAnnotation(db, 37, "ANNOTRSH", 25, { type: 1, text: "trashed highlight", position: JSON.stringify({ pageIndex: 0, rects: [[1, 1, 2, 2]] }) });

    // Item 7: in a group library.
    addItem(db, 7, "journalArticle", "ITEM0007", { libraryID: 2 });
    setField(db, 7, "title", "Group library paper");

    // A standalone note in the personal library.
    addNote(db, 13, "NOTEALON", null, "<p>standalone</p>", "2022-04-08 06:07:08");

    db.close();
  }

  async function writeTinyPdf(file: string): Promise<void> {
    const pdf = await PDFDocument.create();
    pdf.addPage([612, 792]);
    fs.writeFileSync(file, await pdf.save());
  }

  let base: string;
  let dataDir: string;
  let library: MigrationLibrary;

  async function makeDataDir(name: string, schemaVersion: number): Promise<string> {
    const dir = path.join(base, name);
    fs.mkdirSync(path.join(dir, "storage", "ATTACH001"), { recursive: true });
    buildDatabase(path.join(dir, "zotero.sqlite"), schemaVersion);
    await writeTinyPdf(path.join(dir, "storage", "ATTACH001", "a.pdf"));
    return dir;
  }

  function item(key: string): MigrationItem {
    const found = library.items.find((candidate) => candidate.key === key);
    if (!found) throw new Error(`fixture item ${key} missing from the library`);
    return found;
  }

  beforeAll(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "labshelf-zmig-"));
    dataDir = await makeDataDir("Zotero", 123);
    library = await readZoteroDatabase(dataDir);
  });

  afterAll(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  describe("library scope and collections", () => {
    it("3.1b names the source zotero after the data folder", () => {
      expect(library.source).toEqual({ kind: "zotero", name: "Zotero" });
    });

    it("3.1b returns the collection tree ordered by name within a parent", () => {
      expect(library.collections).toEqual([
        { key: "COLLARCH", name: "Archive", children: [] },
        {
          key: "COLLREAD",
          name: "Reading",
          children: [
            { key: "COLLBACK", name: "Background", children: [] },
            { key: "COLLMETH", name: "Methods", children: [{ key: "COLLDEEP", name: "Deep", children: [] }] },
          ],
        },
      ]);
    });

    it("3.1b keeps only top-level items of the personal library, trash and group items left out", () => {
      expect(library.items.map((entry) => entry.key).sort()).toEqual(["ITEM0001", "ITEM0002", "ITEM0003", "ITEM0004", "ITEM0005"]);
    });

    it("3.1b leaves the trashed item's titles, notes and annotations out of the library", () => {
      const text = JSON.stringify(library);
      expect(text).not.toContain("Trashed paper");
      expect(text).not.toContain("note of a trashed paper");
      expect(text).not.toContain("trashed child");
      expect(text).not.toContain("trashed highlight");
      expect(text).not.toContain("Group library paper");
    });

    it("3.1b gives each item the keys of the collections it is in", () => {
      expect([...item("ITEM0001").collectionKeys].sort()).toEqual(["COLLMETH", "COLLREAD"]);
      expect(item("ITEM0005").collectionKeys).toEqual(["COLLARCH"]);
      expect(item("ITEM0002").collectionKeys).toEqual([]);
    });
  });

  describe("fields, creators, type", () => {
    it("3.1b reads the bibliographic fields of a journal article", () => {
      const entry = item("ITEM0001");
      expect(entry.entryType).toBe("article");
      expect(entry.fields).toMatchObject({
        title: "Deep learning for cells",
        venue: "Nature Methods",
        year: 2021,
        doi: "10.1000/xyz123",
        abstract: "An abstract about cells.",
        volume: "18",
        issue: "5",
        pages: "100-110",
        issn: "1548-7091",
        url: "https://example.org/paper",
      });
    });

    it("3.1b reads the arXiv id and the citation key from the extra field", () => {
      expect(item("ITEM0001").fields.arxiv).toBe("2105.01234");
      expect(item("ITEM0001").citeKey).toBe("smith2021deep");
    });

    it("3.1b orders authors by orderIndex and writes a single-field name by its last name alone", () => {
      expect(item("ITEM0001").fields.authors).toEqual(["Jane Doe", "John Smith", "WHO"]);
    });

    it("3.1b puts editors apart from authors and ignores other creator types", () => {
      expect(item("ITEM0001").fields.editors).toEqual(["Ed Itor"]);
      expect(JSON.stringify(item("ITEM0001").fields)).not.toContain("Tributor");
    });

    it("3.1b keeps the date added of the item", () => {
      expect(item("ITEM0001").dateAdded).toContain("2022-03-04");
    });

    it("3.1b reads book fields: publisher, ISBN, language and the book entry type", () => {
      const entry = item("ITEM0002");
      expect(entry.entryType).toBe("book");
      expect(entry.fields).toMatchObject({ title: "A Book of Things", publisher: "Penguin", isbn: "9780141439518", language: "en" });
    });

    it("3.1b maps proceedingsTitle to venue and takes the first four-digit run of the date as the year", () => {
      const entry = item("ITEM0003");
      expect(entry.entryType).toBe("inproceedings");
      expect(entry.fields.venue).toBe("ICML 2020");
      expect(entry.fields.year).toBe(1999);
    });

    it("3.1b maps a thesis university to publisher", () => {
      const entry = item("ITEM0004");
      expect(entry.entryType).toBe("phdthesis");
      expect(entry.fields.publisher).toBe("MIT");
      expect(entry.fields.year).toBe(1987);
    });

    it("3.1b maps websiteTitle to venue and gives an item without creators no authors", () => {
      const entry = item("ITEM0005");
      expect(entry.entryType).toBe("misc");
      expect(entry.fields.venue).toBe("Example Blog");
      expect(entry.fields.authors).toEqual([]);
    });
  });

  describe("tags and notes", () => {
    it("3.1b maps manual tags to tags and automatic tags to keywords", () => {
      expect(item("ITEM0001").tags).toEqual(["ml"]);
      expect(item("ITEM0001").keywords).toEqual(["neural nets"]);
      expect(item("ITEM0002").tags).toEqual([]);
      expect(item("ITEM0002").keywords).toEqual([]);
    });

    it("3.1b returns a child note as HTML with its creation date", () => {
      const notes = item("ITEM0001").notes;
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatchObject({ format: "html", text: "<p>Hello <b>world</b></p>" });
      expect(notes[0]?.created).toContain("2022-04-05");
    });

    it("3.1b skips standalone notes and counts them in the problems", () => {
      expect(library.problems.map((problem) => problem.message)).toContain("1 standalone notes not imported");
      expect(JSON.stringify(library.items)).not.toContain("standalone");
    });
  });

  describe("attachments", () => {
    it("3.1b maps storage: paths to storage/<attachment key>/<file>, keeps absolute linked paths and skips linked URLs", () => {
      const sourcePaths = item("ITEM0001").attachments.map((attachment) => attachment.sourcePath).sort();
      expect(sourcePaths).toEqual(["/abs/elsewhere/b.pdf", "storage/ATTACH001/a.pdf", "storage/ATTACH002/supp.txt"]);
    });

    it("3.1b carries mime and title: item title when set, else the file name", () => {
      const attachments = item("ITEM0001").attachments;
      const pdf = attachments.find((attachment) => attachment.sourcePath === "storage/ATTACH001/a.pdf");
      const supplement = attachments.find((attachment) => attachment.sourcePath === "storage/ATTACH002/supp.txt");
      expect(pdf).toMatchObject({ mime: "application/pdf", title: "a.pdf" });
      expect(supplement).toMatchObject({ mime: "text/plain", title: "Supplement" });
    });

    it("3.1b reports a problem for an attachments: path when no base folder is known", () => {
      expect(library.problems.some((problem) => problem.message.includes("Linked file base folder unknown: papers/c.pdf"))).toBe(true);
    });

    it("3.1b points a storage path at a file that exists under the data folder", () => {
      const first = item("ITEM0001").attachments.find((attachment) => attachment.sourcePath === "storage/ATTACH001/a.pdf");
      expect(first).toBeDefined();
      expect(fs.existsSync(path.join(dataDir, first!.sourcePath))).toBe(true);
    });
  });

  describe("annotations", () => {
    const annotation = (id: string) => {
      const found = item("ITEM0001").annotations.find((candidate) => candidate.id === id);
      if (!found) throw new Error(`annotation ${id} missing`);
      return found;
    };

    it("3.1b returns the annotations of the PDF attachment, external ones skipped", () => {
      expect(item("ITEM0001").annotations.map((entry) => entry.id).sort()).toEqual(["ANNOHIGH", "ANNOIMGE", "ANNOINKK", "ANNONOTE", "ANNOTEXT", "ANNOUNDR"]);
    });

    it("3.1b reads a highlight with its page index, rects, text, comment and color", () => {
      expect(annotation("ANNOHIGH")).toMatchObject({
        kind: "highlight",
        attachmentPath: "storage/ATTACH001/a.pdf",
        pageIndex: 2,
        rects: [[72, 700, 300, 712], [72, 686, 250, 698]],
        text: "highlighted text",
        comment: "my comment",
        color: "#ffd400",
      });
    });

    it("3.1b keeps created and modified dates of an annotation", () => {
      expect(annotation("ANNOHIGH").created).toContain("2023-01-02");
      expect(annotation("ANNOHIGH").modified).toContain("2023-01-03");
    });

    it("3.1b maps annotation types 2 to 6 to note, image, ink, underline and text", () => {
      expect(annotation("ANNONOTE").kind).toBe("note");
      expect(annotation("ANNOIMGE").kind).toBe("image");
      expect(annotation("ANNOINKK").kind).toBe("ink");
      expect(annotation("ANNOUNDR").kind).toBe("underline");
      expect(annotation("ANNOTEXT").kind).toBe("text");
    });

    it("3.1b gives an ink annotation without rects an empty rects list", () => {
      expect(annotation("ANNOINKK").pageIndex).toBe(1);
      expect(annotation("ANNOINKK").rects).toEqual([]);
    });

    it("3.1b gives every annotation the exact sourcePath string of its attachment", () => {
      const pdfPath = item("ITEM0001").attachments.find((attachment) => attachment.mime === "application/pdf")?.sourcePath;
      for (const entry of item("ITEM0001").annotations) expect(entry.attachmentPath).toBe(pdfPath);
    });
  });

  describe("schema versions", () => {
    it("3.1b reads a schema 131 database with the same queries", async () => {
      const dir = await makeDataDir("Zotero131", 131);
      const result = await readZoteroDatabase(dir);
      expect(result.items.map((entry) => entry.key).sort()).toEqual(["ITEM0001", "ITEM0002", "ITEM0003", "ITEM0004", "ITEM0005"]);
    });

    it("3.1b reads a schema 121 database (Zotero 6)", async () => {
      const dir = await makeDataDir("Zotero121", 121);
      const result = await readZoteroDatabase(dir);
      expect(result.items).toHaveLength(5);
    });

    it("3.1b refuses a database older than schema 121 and names the schema", async () => {
      const dir = await makeDataDir("ZoteroOld", 120);
      await expect(readZoteroDatabase(dir)).rejects.toThrow(/too old \(schema 120\)/);
    });
  });

  describe("failures and cleanup", () => {
    it("3.1c rejects a folder without zotero.sqlite with 'No zotero.sqlite in <dir>'", async () => {
      const empty = path.join(base, "empty");
      fs.mkdirSync(empty);
      await expect(readZoteroDatabase(empty)).rejects.toThrow(`No zotero.sqlite in ${empty}`);
    });

    it("3.1c leaves the original database and its folder untouched after a read", async () => {
      const dir = await makeDataDir("Untouched", 123);
      const file = path.join(dir, "zotero.sqlite");
      const hashBefore = sha256(file);
      const listingBefore = listFilesRecursive(dir).sort();
      await readZoteroDatabase(dir);
      expect(sha256(file)).toBe(hashBefore);
      expect(listFilesRecursive(dir).sort()).toEqual(listingBefore);
    });

    it("3.1c removes the temp copy from a given tempDir after a read", async () => {
      const dir = await makeDataDir("TempGiven", 123);
      const tempDir = fs.mkdtempSync(path.join(base, "temp-given-"));
      const result = await readZoteroDatabase(dir, { tempDir });
      expect(result.items).toHaveLength(5);
      expect(leftoverCopies(tempDir)).toEqual([]);
    });

    it("3.1c removes the default temp copy from the system temp folder after a read", async () => {
      const dir = await makeDataDir("TempDefault", 123);
      const before = tmpCopyDirs();
      await readZoteroDatabase(dir);
      expect(tmpCopyDirs()).toEqual(before);
    });

    it("3.1c removes the temp copy when the read fails on an old schema", async () => {
      const dir = await makeDataDir("TempFails", 100);
      const tempDir = fs.mkdtempSync(path.join(base, "temp-fails-"));
      await expect(readZoteroDatabase(dir, { tempDir })).rejects.toThrow(/too old/);
      expect(leftoverCopies(tempDir)).toEqual([]);
    });

    it("3.1c with the original exclusively locked either reads the copy or says to quit Zotero, never touching the original", async () => {
      const dir = await makeDataDir("Locked", 123);
      const file = path.join(dir, "zotero.sqlite");
      const hashBefore = sha256(file);
      const listingBefore = listFilesRecursive(dir).sort();
      const tempDir = fs.mkdtempSync(path.join(base, "temp-locked-"));

      const holder = new Database(file);
      holder.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE;");
      let outcome: MigrationLibrary | Error;
      try {
        outcome = await readZoteroDatabase(dir, { tempDir }).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))));
      } finally {
        holder.exec("ROLLBACK");
        holder.close();
      }

      if (outcome instanceof Error) {
        expect(outcome).toBeInstanceOf(ZoteroLockedError);
        expect(outcome.message).toBe(LOCKED_MESSAGE);
      } else {
        expect(outcome.items).toHaveLength(5);
      }
      expect(leftoverCopies(tempDir)).toEqual([]);
      expect(sha256(file)).toBe(hashBefore);
      expect(listFilesRecursive(dir).sort()).toEqual(listingBefore);
    }, 20000);

    it("3.1c exposes ZoteroLockedError as an Error subclass", () => {
      expect(new ZoteroLockedError("x")).toBeInstanceOf(Error);
      expect(new ZoteroLockedError("x")).toBeInstanceOf(ZoteroLockedError);
    });
  });
});
