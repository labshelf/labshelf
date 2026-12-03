/** Zotero annotations of one PDF into sidecar highlights and notes.qmd items: page geometry, union box, colours, anchors, skips, and a Zotero data folder end to end. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { degrees, PDFDocument } from "pdf-lib";

import { parseItemFile } from "@labshelf/core";

import { applyMigration } from "../../../src/migration/apply/applyMigration";
import type { MigrationAnnotation } from "../../../src/migration/model";
import { createFolderSource } from "../../../src/migration/node/folderSource";
import { readZoteroDatabase, ZoteroLockedError } from "../../../src/migration/node/zoteroDatabase";
import { planMigration } from "../../../src/migration/plan/planMigration";
import type { SidecarPort } from "../../../src/ports/index";
import { parseAnchor } from "../../../src/qmd/item/index";
import { PaperSidecarStore } from "../../../src/reader/sidecar/sidecarStore";
import {
  convertZoteroAnnotations, deriveSidecarBox, mapZoteroColor, readPageGeometry, type PageGeometry,
} from "../../../src/migration/zotero/annotations";
import { describeIfSqlite, placeholderEnvTest } from "../../ai/node/sqliteAvailable";
import { makeHarness, PAPERS } from "../../support/mutationHarness";

type Rect = [number, number, number, number];

interface PageSpec { cropBox?: [number, number, number, number]; rotate?: number }

/** A PDF of Letter pages (612 x 792 points), each with an optional CropBox and /Rotate, made with pdf-lib. */
async function buildPdf(pages: PageSpec[] = [{}]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const spec of pages) {
    const page = doc.addPage([612, 792]);
    if (spec.cropBox) { page.setCropBox(...spec.cropBox); }
    if (spec.rotate !== undefined) { page.setRotation(degrees(spec.rotate)); }
  }
  return doc.save();
}

const LETTER: PageGeometry = { x: 0, y: 0, width: 612, height: 792, rotation: 0 };

// A two-line highlight: line one at y 700..712 from x 72 to 300, line two at y 686..698 from x 72 to 250.
const TWO_LINES: Rect[] = [[72, 700, 300, 712], [72, 686, 250, 698]];

// The union of TWO_LINES is x 72..300, y 686..712 in PDF points; as fractions of the unrotated page:
const U1 = 72 / 612;
const U2 = 300 / 612;
const V_TOP = (792 - 712) / 792;
const V_BOTTOM = (792 - 686) / 792;

interface Box { x: number; y: number; width: number; height: number }

function expectBox(actual: Box, expected: Box): void {
  expect(actual.x).toBeCloseTo(expected.x, 5);
  expect(actual.y).toBeCloseTo(expected.y, 5);
  expect(actual.width).toBeCloseTo(expected.width, 5);
  expect(actual.height).toBeCloseTo(expected.height, 5);
}

describe("readPageGeometry", () => {
  it("3.3a reads one entry per page with the page box and no rotation", async () => {
    const pages = await readPageGeometry(await buildPdf([{}, {}]));

    expect(pages).toEqual([LETTER, LETTER]);
  });

  it("3.3a reads the CropBox instead of the MediaBox", async () => {
    const pages = await readPageGeometry(await buildPdf([{}, { cropBox: [50, 100, 400, 500] }]));

    expect(pages[0]).toEqual(LETTER);
    expect(pages[1]).toEqual({ x: 50, y: 100, width: 400, height: 500, rotation: 0 });
  });

  it("3.3a reads /Rotate 90 as the page rotation and keeps the unrotated size", async () => {
    const pages = await readPageGeometry(await buildPdf([{ rotate: 90 }]));

    expect(pages).toEqual([{ x: 0, y: 0, width: 612, height: 792, rotation: 90 }]);
  });

  it("3.3a reads /Rotate 180 and 270", async () => {
    const pages = await readPageGeometry(await buildPdf([{ rotate: 180 }, { rotate: 270 }]));

    expect(pages.map((page) => page.rotation)).toEqual([180, 270]);
  });

  it("3.3a normalises a negative /Rotate to 0, 90, 180 or 270", async () => {
    const pages = await readPageGeometry(await buildPdf([{ rotate: -90 }]));

    expect(pages[0]!.rotation).toBe(270);
  });
});

describe("deriveSidecarBox", () => {
  it("3.3a merges a two-line highlight into its union box on an unrotated page", () => {
    const box = deriveSidecarBox(TWO_LINES, LETTER);

    expectBox(box, { x: U1, y: V_TOP, width: U2 - U1, height: V_BOTTOM - V_TOP });
  });

  it("3.3a gives the same union box whatever the order of the rects", () => {
    const box = deriveSidecarBox([TWO_LINES[1]!, TWO_LINES[0]!], LETTER);

    expectBox(box, { x: U1, y: V_TOP, width: U2 - U1, height: V_BOTTOM - V_TOP });
  });

  it("3.3a measures a single rect from the top-left corner of the page", () => {
    const box = deriveSidecarBox([[0, 792 - 79.2, 61.2, 792]], LETTER);

    expectBox(box, { x: 0, y: 0, width: 0.1, height: 0.1 });
  });

  it("3.3a rounds the box to 6 decimals", () => {
    const box = deriveSidecarBox(TWO_LINES, LETTER);

    for (const value of [box.x, box.y, box.width, box.height]) { expect(Number(value.toFixed(6))).toBe(value); }
  });

  it("3.3a honours a CropBox offset", () => {
    const crop: PageGeometry = { x: 50, y: 100, width: 400, height: 500, rotation: 0 };

    const box = deriveSidecarBox([[100, 200, 300, 250]], crop);

    // u = (100 - 50) / 400 .. (300 - 50) / 400; v = (100 + 500 - 250) / 500 .. (100 + 500 - 200) / 500
    expectBox(box, { x: 0.125, y: 0.7, width: 0.5, height: 0.1 });
  });

  it("3.3a transforms for /Rotate 90 into the displayed page", () => {
    const box = deriveSidecarBox(TWO_LINES, { ...LETTER, rotation: 90 });

    // (u', v') = (1 - v, u): x from 1 - V_BOTTOM to 1 - V_TOP, y from U1 to U2.
    expectBox(box, { x: 1 - V_BOTTOM, y: U1, width: V_BOTTOM - V_TOP, height: U2 - U1 });
  });

  it("3.3a transforms for /Rotate 180 into the displayed page", () => {
    const box = deriveSidecarBox(TWO_LINES, { ...LETTER, rotation: 180 });

    // (u', v') = (1 - u, 1 - v)
    expectBox(box, { x: 1 - U2, y: 1 - V_BOTTOM, width: U2 - U1, height: V_BOTTOM - V_TOP });
  });

  it("3.3a transforms for /Rotate 270 into the displayed page", () => {
    const box = deriveSidecarBox(TWO_LINES, { ...LETTER, rotation: 270 });

    // (u', v') = (v, 1 - u): x from V_TOP to V_BOTTOM, y from 1 - U2 to 1 - U1.
    expectBox(box, { x: V_TOP, y: 1 - U2, width: V_BOTTOM - V_TOP, height: U2 - U1 });
  });

  it("3.3a combines a CropBox offset with a rotation", () => {
    const crop: PageGeometry = { x: 50, y: 100, width: 400, height: 500, rotation: 90 };

    const box = deriveSidecarBox([[100, 200, 300, 250]], crop);

    // unrotated u 0.125..0.625, v 0.7..0.8; rotation 90: x = 1 - v (0.2..0.3), y = u (0.125..0.625)
    expectBox(box, { x: 0.2, y: 0.125, width: 0.1, height: 0.5 });
  });

  it("3.3a clamps a rect that sticks out of the page to 0..1", () => {
    const box = deriveSidecarBox([[500, 100, 700, 120]], LETTER);

    expect(box.x).toBeCloseTo(500 / 612, 5);
    expect(box.x + box.width).toBeLessThanOrEqual(1 + 1e-9);
    expect(box.width).toBeCloseTo(1 - 500 / 612, 5);
  });
});

describe("mapZoteroColor", () => {
  it.each([
    ["#ffd400", "yellow"],
    ["#ff6666", "red"],
    ["#5fb236", "green"],
    ["#2ea8e5", "blue"],
    ["#a28ae5", "pink"],
    ["#e56eee", "pink"],
    ["#f19837", "red"],
    ["#aaaaaa", "yellow"],
  ])("3.3b maps the Zotero colour %s to %s", (hex, expected) => {
    expect(mapZoteroColor(hex)).toBe(expected);
  });

  it.each([
    ["#ffd500", "yellow"],
    ["#5fb337", "green"],
    ["#2fa9e6", "blue"],
    ["#ff6060", "red"],
    ["#a38be6", "pink"],
    ["#e46fed", "pink"],
    ["#f09838", "red"],
    ["#abaaaa", "yellow"],
  ])("3.3b maps the near colour %s to %s", (hex, expected) => {
    expect(mapZoteroColor(hex)).toBe(expected);
  });

  it("3.3b takes the nearest palette colour by squared RGB distance for a colour far from all of them", () => {
    // Black is nearest to the Zotero green (95, 178, 54): 43625 against 82781 for blue, 84210 for orange, 86700 for gray.
    expect(mapZoteroColor("#000000")).toBe("green");
  });

  it("3.3b reads an upper-case hex like a lower-case one", () => {
    expect(mapZoteroColor("#5FB236")).toBe("green");
  });

  it.each([[undefined], [""], ["yellow"], ["#12"], ["#gggggg"]])("3.3b maps a missing or invalid colour (%p) to yellow", (hex) => {
    expect(mapZoteroColor(hex)).toBe("yellow");
  });
});

const annotation = (id: string, over: Partial<MigrationAnnotation> = {}): MigrationAnnotation => ({
  id, kind: "highlight", attachmentPath: "storage/ATT00001/paper.pdf", pageIndex: 0, rects: TWO_LINES, ...over,
});

describe("convertZoteroAnnotations highlights", () => {
  it("3.3c converts a highlight with page, content, mapped colour, union box and dates", async () => {
    const pdf = await buildPdf([{}, {}]);

    const converted = await convertZoteroAnnotations([
      annotation("h1", { pageIndex: 1, text: "the text", color: "#5fb236", created: "2024-01-02T10:00:00.000Z", modified: "2024-01-03T11:00:00.000Z" }),
    ], pdf);

    expect(converted.skipped).toBe(0);
    expect(converted.items).toEqual([]);
    expect(converted.highlights).toHaveLength(1);
    const [highlight] = converted.highlights;
    expect(highlight).toMatchObject({ pageNumber: 2, content: "the text", color: "green", createdAt: "2024-01-02T10:00:00.000Z", updatedAt: "2024-01-03T11:00:00.000Z" });
    expect(highlight!.style).toBeUndefined();
    expect(highlight!.comment).toBeUndefined();
    expectBox(highlight!.position as Box, { x: U1, y: V_TOP, width: U2 - U1, height: V_BOTTOM - V_TOP });
  });

  it("3.3c marks an underline with the underline style", async () => {
    const converted = await convertZoteroAnnotations([annotation("u1", { kind: "underline", text: "underlined", color: "#e56eee" })], await buildPdf());

    expect(converted.highlights).toHaveLength(1);
    expect(converted.highlights[0]).toMatchObject({ pageNumber: 1, content: "underlined", color: "pink", style: "underline" });
  });

  it("3.3c keeps a highlight's comment on the highlight, not as an item", async () => {
    const converted = await convertZoteroAnnotations([annotation("h1", { text: "the text", comment: "my comment" })], await buildPdf());

    expect(converted.highlights[0]!.comment).toBe("my comment");
    expect(converted.items).toEqual([]);
  });

  it("3.3c leaves out the comment of a highlight whose comment is empty", async () => {
    const converted = await convertZoteroAnnotations([annotation("h1", { text: "the text", comment: "" })], await buildPdf());

    expect(converted.highlights[0]!.comment).toBeUndefined();
  });

  it("3.3c uses the comment as content when the highlight has no text, and 'Highlight' when it has neither", async () => {
    const converted = await convertZoteroAnnotations([
      annotation("h1", { pageIndex: 0, comment: "only a comment" }),
      annotation("h2", { pageIndex: 1 }),
    ], await buildPdf([{}, {}]));

    expect(converted.highlights.map((highlight) => highlight.content)).toEqual(["only a comment", "Highlight"]);
  });

  it("3.3c maps a missing colour to yellow", async () => {
    const converted = await convertZoteroAnnotations([annotation("h1", { text: "t" })], await buildPdf());

    expect(converted.highlights[0]!.color).toBe("yellow");
  });

  it("3.3c dates a highlight without dates now, with the update date equal to the creation date", async () => {
    const before = Date.now();

    const converted = await convertZoteroAnnotations([annotation("h1", { text: "t" })], await buildPdf());

    const { createdAt, updatedAt } = converted.highlights[0]!;
    expect(Number.isFinite(Date.parse(createdAt))).toBe(true);
    expect(Date.parse(createdAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(updatedAt).toBe(createdAt);
  });

  it("3.3c dates the update like the creation when only the creation date is known", async () => {
    const converted = await convertZoteroAnnotations([annotation("h1", { text: "t", created: "2023-05-06T07:08:09.000Z" })], await buildPdf());

    expect(converted.highlights[0]).toMatchObject({ createdAt: "2023-05-06T07:08:09.000Z", updatedAt: "2023-05-06T07:08:09.000Z" });
  });

  it("3.3c puts the box of a highlight on a page with a CropBox in the cropped page's space", async () => {
    const converted = await convertZoteroAnnotations([annotation("h1", { text: "t", rects: [[100, 200, 300, 250]] })], await buildPdf([{ cropBox: [50, 100, 400, 500] }]));

    expectBox(converted.highlights[0]!.position as Box, { x: 0.125, y: 0.7, width: 0.5, height: 0.1 });
  });

  it("3.3c puts the box of a highlight on a /Rotate 90 page in the displayed page's space", async () => {
    const converted = await convertZoteroAnnotations([annotation("h1", { text: "t" })], await buildPdf([{ rotate: 90 }]));

    expectBox(converted.highlights[0]!.position as Box, { x: 1 - V_BOTTOM, y: U1, width: V_BOTTOM - V_TOP, height: U2 - U1 });
  });

  it("3.3c returns highlights in page order, then from the top of the box down", async () => {
    const converted = await convertZoteroAnnotations([
      annotation("c", { text: "c", pageIndex: 1, rects: [[72, 500, 200, 512]] }),
      annotation("b", { text: "b", pageIndex: 0, rects: [[72, 400, 200, 412]] }),
      annotation("a", { text: "a", pageIndex: 0, rects: [[72, 700, 200, 712]] }),
    ], await buildPdf([{}, {}]));

    expect(converted.highlights.map((highlight) => highlight.content)).toEqual(["a", "b", "c"]);
  });

  it("3.3c skips and counts a highlight on a page the PDF does not have", async () => {
    const converted = await convertZoteroAnnotations([annotation("h1", { text: "kept" }), annotation("h2", { text: "lost", pageIndex: 5 })], await buildPdf([{}]));

    expect(converted.highlights.map((highlight) => highlight.content)).toEqual(["kept"]);
    expect(converted.skipped).toBe(1);
  });

  it("3.3c skips and counts a highlight whose box collapses to nothing after clamping", async () => {
    const converted = await convertZoteroAnnotations([
      annotation("outside", { text: "outside", rects: [[650, 100, 700, 112]] }),
      annotation("flat", { text: "flat", rects: [[100, 100, 200, 100]] }),
      annotation("fine", { text: "fine" }),
    ], await buildPdf());

    expect(converted.highlights.map((highlight) => highlight.content)).toEqual(["fine"]);
    expect(converted.skipped).toBe(2);
  });

  it("3.3c returns nothing for no annotations", async () => {
    expect(await convertZoteroAnnotations([], await buildPdf())).toEqual({ highlights: [], items: [], skipped: 0 });
  });
});

describe("convertZoteroAnnotations notes and image areas", () => {
  it("3.3c turns a note into an item anchored at the top-left of its box with the comment as body", async () => {
    const converted = await convertZoteroAnnotations([
      annotation("n1", { kind: "note", pageIndex: 1, rects: [[100, 500, 120, 520]], comment: "remember this", text: "ignored", created: "2024-02-03T04:05:06.000Z" }),
    ], await buildPdf([{}, {}]));

    expect(converted.highlights).toEqual([]);
    expect(converted.skipped).toBe(0);
    expect(converted.items).toEqual([{ anchor: "p2 point 0.1634 0.3434", body: "remember this", created: "2024-02-03T04:05:06.000Z" }]);
  });

  it("3.3c drops trailing zeros from the numbers of a point anchor", async () => {
    const converted = await convertZoteroAnnotations([annotation("n1", { kind: "note", rects: [[61.2, 475.2, 80, 495]], comment: "c" })], await buildPdf());

    expect(converted.items[0]!.anchor).toBe("p1 point 0.1 0.375");
  });

  it("3.3c falls back to the text, then to 'Note', for a note's body", async () => {
    const converted = await convertZoteroAnnotations([
      annotation("n1", { kind: "note", pageIndex: 0, rects: [[100, 500, 120, 520]], text: "from text" }),
      annotation("n2", { kind: "note", pageIndex: 1, rects: [[100, 500, 120, 520]] }),
    ], await buildPdf([{}, {}]));

    expect(converted.items.map((item) => item.body)).toEqual(["from text", "Note"]);
  });

  it("3.3c turns an image area into an item anchored on its box", async () => {
    const converted = await convertZoteroAnnotations([annotation("i1", { kind: "image", rects: [[100, 100, 300, 200]], comment: "the figure" })], await buildPdf());

    expect(converted.highlights).toEqual([]);
    // x 100 / 612, y (792 - 200) / 792, w 200 / 612, h 100 / 792, at 4 decimals
    expect(converted.items).toEqual([{ anchor: "p1 box 0.1634 0.7475 0.3268 0.1263", body: "the figure" }]);
  });

  it("3.3c gives an image area without a comment the body 'Image area'", async () => {
    const converted = await convertZoteroAnnotations([annotation("i1", { kind: "image", rects: [[100, 100, 300, 200]] })], await buildPdf());

    expect(converted.items[0]!.body).toBe("Image area");
  });

  it("3.3c writes anchors the notes.qmd grammar reads as a point and a box", async () => {
    const converted = await convertZoteroAnnotations([
      annotation("n1", { kind: "note", rects: [[100, 500, 120, 520]], comment: "n" }),
      annotation("i1", { kind: "image", rects: [[100, 100, 300, 200]], comment: "i" }),
    ], await buildPdf());

    const kinds = converted.items.map((item) => parseAnchor(item.anchor).kind).sort();
    expect(kinds).toEqual(["box", "point"]);
  });

  it("3.3c anchors a note on a rotated page in the displayed page's space", async () => {
    const converted = await convertZoteroAnnotations([annotation("n1", { kind: "note", rects: [[100, 500, 120, 520]], comment: "n" })], await buildPdf([{ rotate: 90 }]));

    // Rotation 90: x' = 1 - v, y' = u, so the top-left of the box is (1 - (792 - 500) / 792, 100 / 612).
    const anchor = parseAnchor(converted.items[0]!.anchor);
    expect(anchor.kind).toBe("point");
    if (anchor.kind === "point") {
      expect(anchor.page).toBe(1);
      expect(anchor.x).toBeCloseTo(1 - (792 - 500) / 792, 3);
      expect(anchor.y).toBeCloseTo(100 / 612, 3);
    }
  });

  it("3.3c returns items in page order, then from the top of the box down", async () => {
    const converted = await convertZoteroAnnotations([
      annotation("c", { kind: "note", pageIndex: 1, rects: [[100, 600, 120, 620]], comment: "c" }),
      annotation("b", { kind: "note", pageIndex: 0, rects: [[100, 300, 120, 320]], comment: "b" }),
      annotation("a", { kind: "note", pageIndex: 0, rects: [[100, 600, 120, 620]], comment: "a" }),
    ], await buildPdf([{}, {}]));

    expect(converted.items.map((item) => item.body)).toEqual(["a", "b", "c"]);
  });

  it("3.3c skips and counts a note on a page the PDF does not have", async () => {
    const converted = await convertZoteroAnnotations([annotation("n1", { kind: "note", pageIndex: 3, rects: [[100, 500, 120, 520]], comment: "n" })], await buildPdf());

    expect(converted.items).toEqual([]);
    expect(converted.skipped).toBe(1);
  });
});

describe("convertZoteroAnnotations skipped kinds", () => {
  it("3.3c counts ink and text annotations as skipped and returns nothing for them", async () => {
    const converted = await convertZoteroAnnotations([
      annotation("k1", { kind: "ink", rects: [] }),
      annotation("t1", { kind: "text", text: "free text" }),
      annotation("h1", { text: "kept" }),
    ], await buildPdf());

    expect(converted.skipped).toBe(2);
    expect(converted.highlights.map((highlight) => highlight.content)).toEqual(["kept"]);
    expect(converted.items).toEqual([]);
  });

  it("3.3c counts ink together with an annotation on a missing page", async () => {
    const converted = await convertZoteroAnnotations([
      annotation("k1", { kind: "ink", rects: [] }),
      annotation("h1", { text: "lost", pageIndex: 9 }),
    ], await buildPdf());

    expect(converted.skipped).toBe(2);
  });
});

// The Zotero data folder end to end: readZoteroDatabase, planMigration, applyMigration with convertZoteroAnnotations and the real sidecar store.
placeholderEnvTest("Zotero data folder import");

describeIfSqlite("Zotero data folder import", () => {
  const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");

  const SCHEMA = `
    CREATE TABLE version (schema TEXT PRIMARY KEY, version INT);
    CREATE TABLE libraries (libraryID INTEGER PRIMARY KEY, type TEXT, editable INT, filesEditable INT, version INT, lastSync INT, archived INT);
    CREATE TABLE itemTypes (itemTypeID INTEGER PRIMARY KEY, typeName TEXT, templateItemTypeID INT, display INT);
    CREATE TABLE items (itemID INTEGER PRIMARY KEY, itemTypeID INT, dateAdded TEXT, dateModified TEXT, clientDateModified TEXT, libraryID INT, key TEXT, version INT, synced INT);
    CREATE TABLE fieldsCombined (fieldID INTEGER PRIMARY KEY, fieldName TEXT, label TEXT, fieldFormatID INT, custom INT);
    CREATE TABLE itemDataValues (valueID INTEGER PRIMARY KEY, value TEXT, valueNormalized TEXT);
    CREATE TABLE itemData (itemID INT, fieldID INT, valueID INT, PRIMARY KEY (itemID, fieldID));
    CREATE TABLE baseFieldMappings (itemTypeID INT, baseFieldID INT, fieldID INT);
    CREATE TABLE baseFieldMappingsCombined (itemTypeID INT, baseFieldID INT, fieldID INT);
    CREATE TABLE creators (creatorID INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT, fieldMode INT);
    CREATE TABLE creatorTypes (creatorTypeID INTEGER PRIMARY KEY, creatorType TEXT);
    CREATE TABLE itemCreators (itemID INT, creatorID INT, creatorTypeID INT, orderIndex INT);
    CREATE TABLE collections (collectionID INTEGER PRIMARY KEY, collectionName TEXT, parentCollectionID INT, libraryID INT, key TEXT);
    CREATE TABLE collectionItems (collectionID INT, itemID INT, orderIndex INT);
    CREATE TABLE tags (tagID INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE itemTags (itemID INT, tagID INT, type INT);
    CREATE TABLE itemNotes (itemID INTEGER PRIMARY KEY, parentItemID INT, note TEXT, title TEXT);
    CREATE TABLE itemAttachments (itemID INTEGER PRIMARY KEY, parentItemID INT, linkMode INT, contentType TEXT, charsetID INT, path TEXT, syncState INT, storageModTime INT, storageHash TEXT, lastRead INT);
    CREATE TABLE itemAnnotations (itemID INTEGER PRIMARY KEY, parentItemID INT, type INT, authorName TEXT, text TEXT, comment TEXT, color TEXT, pageLabel TEXT, sortIndex TEXT, position TEXT, isExternal INT);
    CREATE TABLE deletedItems (itemID INTEGER PRIMARY KEY, dateDeleted TEXT);
    CREATE TABLE groups (groupID INTEGER PRIMARY KEY, libraryID INT, name TEXT, description TEXT);
  `;

  const ITEM_TYPES: Array<[number, string]> = [[1, "journalArticle"], [2, "note"], [3, "attachment"], [4, "annotation"]];
  const FIELDS: Array<[number, string]> = [[1, "title"], [2, "date"], [3, "publicationTitle"], [4, "DOI"]];
  const ADDED = "2024-01-02 10:00:00";
  const position = (pageIndex: number, rects: Rect[]) => JSON.stringify({ pageIndex, rects });

  let base: string;
  let dataDir: string;

  /** Builds <base>/Zotero with zotero.sqlite and storage/ATT00001/paper.pdf, a three-page Letter PDF. */
  async function buildDataDir(): Promise<void> {
    fs.mkdirSync(path.join(dataDir, "storage", "ATT00001"), { recursive: true });
    fs.writeFileSync(path.join(dataDir, "storage", "ATT00001", "paper.pdf"), await buildPdf([{}, {}, {}]));
    const db = new DatabaseSync(path.join(dataDir, "zotero.sqlite"));
    db.exec(SCHEMA);
    db.exec(`INSERT INTO version VALUES ('userdata', 123); INSERT INTO libraries VALUES (1, 'user', 1, 1, 0, 0, 0);
      INSERT INTO creatorTypes VALUES (1, 'author'), (2, 'editor');`);
    for (const [id, name] of ITEM_TYPES) { db.prepare("INSERT INTO itemTypes VALUES (?, ?, NULL, 1)").run(id, name); }
    for (const [id, name] of FIELDS) { db.prepare("INSERT INTO fieldsCombined VALUES (?, ?, ?, NULL, 0)").run(id, name, name); }
    const item = (id: number, type: number, key: string) => db.prepare("INSERT INTO items VALUES (?, ?, ?, ?, ?, 1, ?, 1, 1)").run(id, type, ADDED, ADDED, ADDED, key);
    const value = (id: number, text: string) => db.prepare("INSERT INTO itemDataValues VALUES (?, ?, ?)").run(id, text, text.toLowerCase());
    const data = (itemId: number, fieldId: number, valueId: number) => db.prepare("INSERT INTO itemData VALUES (?, ?, ?)").run(itemId, fieldId, valueId);

    // 1: the annotated paper; 2: a trashed paper; 10: its child note; 11: its PDF; 20..24: the PDF's annotations.
    item(1, 1, "ITEM0001"); item(2, 1, "ITEM0002"); item(10, 2, "NOTE0010"); item(11, 3, "ATT00001");
    for (const id of [20, 21, 22, 23, 24]) { item(id, 4, `ANN000${id}`); }
    value(1, "Annotated paper"); value(2, "2021-05-06"); value(3, "Journal of Notes"); value(4, "Trashed paper");
    data(1, 1, 1); data(1, 2, 2); data(1, 3, 3); data(2, 1, 4);
    db.exec(`INSERT INTO creators VALUES (1, 'Jane', 'Doe', 0); INSERT INTO itemCreators VALUES (1, 1, 1, 0), (2, 1, 1, 0);
      INSERT INTO collections VALUES (1, 'Thesis', NULL, 1, 'COLL0001'); INSERT INTO collectionItems VALUES (1, 1, 0), (1, 2, 1);
      INSERT INTO tags VALUES (1, 'reading'); INSERT INTO itemTags VALUES (1, 1, 0);
      INSERT INTO deletedItems VALUES (2, '2024-03-03 10:00:00');`);
    db.prepare("INSERT INTO itemNotes VALUES (10, 1, ?, 'Zotero note')").run("<p>A Zotero note about the paper</p>");
    db.prepare("INSERT INTO itemAttachments VALUES (11, 1, 0, 'application/pdf', NULL, 'storage:paper.pdf', 0, NULL, NULL, NULL)").run();
    const annotate = (id: number, type: number, text: string | null, comment: string | null, color: string, pos: string) =>
      db.prepare("INSERT INTO itemAnnotations VALUES (?, 11, ?, NULL, ?, ?, ?, '1', '00000|000000|00000', ?, 0)").run(id, type, text, comment, color, pos);
    annotate(20, 1, "two line highlight", "Check this claim", "#ffd400", position(0, TWO_LINES));
    annotate(21, 5, "underlined words", null, "#e56eee", position(1, [[72, 500, 200, 512]]));
    annotate(22, 2, null, "A sticky note", "#ffd400", position(2, [[100, 500, 120, 520]]));
    annotate(23, 3, null, null, "#ffd400", position(2, [[100, 100, 300, 200]]));
    annotate(24, 4, null, null, "#ffd400", JSON.stringify({ pageIndex: 0, paths: [[1, 2, 3, 4]] }));
    db.close();
  }

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "labshelf-zotero-annotations-"));
    dataDir = path.join(base, "Zotero");
    await buildDataDir();
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  function memorySidecar(): SidecarPort {
    const files: Record<string, string> = {};
    return {
      async read(id: string) { return files[id] ?? null; },
      async write(id: string, text: string) { files[id] = text; },
    };
  }

  async function importDataDir() {
    const h = makeHarness();
    const store = new PaperSidecarStore(memorySidecar());
    const library = await readZoteroDatabase(dataDir);
    const plan = planMigration(library, [], { takenRootNames: [] });
    const result = await applyMigration(h.ctx, library, plan, {
      source: createFolderSource(dataDir), libraryRoot: PAPERS, sidecar: store, takenIds: () => [], convertAnnotations: convertZoteroAnnotations,
    });
    return { h, store, library, plan, result };
  }

  it("A4 imports the paper into its collection folder and leaves the trashed item out", async () => {
    const { plan, result } = await importDataDir();

    expect(plan.rootFolder).toBe("From Zotero");
    expect(plan.items.map((item) => item.title)).toEqual(["Annotated paper"]);
    expect(result.outcomes.map((outcome) => outcome.status)).toEqual(["added"]);
    const outcome = result.outcomes[0]!;
    if (outcome.status !== "added") { throw new Error("expected added"); }
    expect(outcome.record.path.startsWith(`${PAPERS}/From Zotero/Thesis/`)).toBe(true);
    expect(outcome.record).toMatchObject({ title: "Annotated paper", hasPdf: true });
  });

  it("A4 stores the highlight and the underline at the right page and box with mapped colours", async () => {
    const { store, result } = await importDataDir();
    const outcome = result.outcomes[0]!;
    if (outcome.status !== "added") { throw new Error("expected added"); }

    const stored = await store.getAnnotations(outcome.record.id);

    expect(stored).toHaveLength(2);
    const [highlight, underline] = stored;
    expect(highlight).toMatchObject({ pageNumber: 1, content: "two line highlight", color: "yellow", createdAt: expect.stringContaining("2024-01-02") });
    expect(highlight!.style).toBeUndefined();
    expectBox(highlight!.position!, { x: U1, y: V_TOP, width: U2 - U1, height: V_BOTTOM - V_TOP });
    expect(underline).toMatchObject({ pageNumber: 2, content: "underlined words", color: "pink", style: "underline" });
    expectBox(underline!.position!, { x: 72 / 612, y: (792 - 512) / 792, width: 128 / 612, height: 12 / 792 });
  });

  it("A4 writes the highlight's comment, the sticky note and the image area as notes.qmd items", async () => {
    const { h, store, result } = await importDataDir();
    const outcome = result.outcomes[0]!;
    if (outcome.status !== "added") { throw new Error("expected added"); }
    const highlightId = (await store.getAnnotations(outcome.record.id))[0]!.id;

    const items = parseItemFile(await h.fs.readText(`${outcome.record.path}/notes.qmd`)).segments.flatMap((segment) => (segment.kind === "item" ? [segment] : []));

    const byBody = (needle: string) => items.find((item) => item.body.includes(needle));
    expect(byBody("A Zotero note about the paper")).toBeDefined();
    expect(byBody("Check this claim")!.anchor).toEqual({ kind: "highlight", annotationId: highlightId });
    expect(byBody("A sticky note")!.anchor).toEqual({ kind: "point", page: 3, x: 0.1634, y: 0.3434 });
    expect(byBody("Image area")!.anchor).toEqual({ kind: "box", page: 3, x: 0.1634, y: 0.7475, w: 0.3268, h: 0.1263 });
  });

  it("A4 counts the ink annotation as skipped", async () => {
    const { result } = await importDataDir();

    expect(result.skippedAnnotations).toBe(1);
  });

  it("A4 keeps the collection tree, the tags and the PDF of the imported paper", async () => {
    const { library, result } = await importDataDir();

    expect(library.collections.map((collection) => collection.name)).toEqual(["Thesis"]);
    expect(library.items.map((item) => item.fields.title)).toEqual(["Annotated paper"]);
    expect(library.items[0]!.tags).toEqual(["reading"]);
    const outcome = result.outcomes[0]!;
    if (outcome.status !== "added") { throw new Error("expected added"); }
    expect(outcome.record.hasPdf).toBe(true);
  });

  it("A4 gives the 'Quit Zotero' message for a locked database, never writing the original", async () => {
    const original = path.join(dataDir, "zotero.sqlite");
    const before = fs.readFileSync(original);
    const holder = new DatabaseSync(original);
    holder.exec("PRAGMA locking_mode=EXCLUSIVE");
    holder.exec("BEGIN EXCLUSIVE");

    try {
      // The copy may read fine or the lock may be seen; it must never hang, and a lock must give the message.
      await readZoteroDatabase(dataDir);
    } catch (error) {
      expect(error).toBeInstanceOf(ZoteroLockedError);
      expect((error as Error).message).toMatch(/Quit Zotero/);
    } finally {
      try { holder.exec("ROLLBACK"); } catch { /* the lock was never taken */ }
      holder.close();
    }

    expect(fs.readFileSync(original).equals(before)).toBe(true);
  });
});
