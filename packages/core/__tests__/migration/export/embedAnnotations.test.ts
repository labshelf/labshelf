/** Embedding a paper's highlights into a copy of its PDF as /Highlight and /Underline annotations, and the inverse of the import geometry. */
import {
  degrees, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString,
} from "pdf-lib";

import type { Annotation, AnnotationColor } from "../../../src/model/index";
import { derivePdfRect, embedAnnotations } from "../../../src/migration/export/embedAnnotations";
import * as exportIndex from "../../../src/migration/export/index";
import {
  deriveSidecarBox, mapZoteroColor, readPageGeometry, type PageGeometry,
} from "../../../src/migration/zotero/annotations";

interface Box { x: number; y: number; width: number; height: number }
type Rect4 = [number, number, number, number];
interface PageSpec { cropBox?: Rect4; rotate?: number }

/** A PDF of Letter pages (612 x 792 points), each with an optional CropBox (x, y, width, height) and /Rotate. */
async function buildPdf(pages: PageSpec[] = [{}]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const spec of pages) {
    const page = doc.addPage([612, 792]);
    if (spec.cropBox) { page.setCropBox(...spec.cropBox); }
    if (spec.rotate !== undefined) { page.setRotation(degrees(spec.rotate)); }
  }
  return doc.save({ useObjectStreams: false });
}

function highlight(overrides: Partial<Annotation> = {}): Annotation {
  return {
    id: "hl-1",
    paperId: "paper-1",
    type: "highlight",
    pageNumber: 1,
    content: "selected text",
    color: "yellow",
    position: { x: 0.1, y: 0.2, width: 0.5, height: 0.05 },
    createdAt: "2024-01-02T03:04:05.000Z",
    updatedAt: "2024-03-05T10:20:30.000Z",
    ...overrides,
  };
}

/** The annotation dictionaries of page `pageIndex`, read back with pdf-lib's low-level API. */
async function readAnnots(bytes: Uint8Array, pageIndex = 0): Promise<PDFDict[]> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const annots = doc.getPages()[pageIndex]!.node.Annots();
  if (!annots) { return []; }
  const result: PDFDict[] = [];
  for (let i = 0; i < annots.size(); i += 1) { result.push(annots.lookup(i, PDFDict)); }
  return result;
}

function numbers(dict: PDFDict, key: string): number[] {
  const array = dict.lookup(PDFName.of(key), PDFArray);
  const result: number[] = [];
  for (let i = 0; i < array.size(); i += 1) { result.push(array.lookup(i, PDFNumber).asNumber()); }
  return result;
}

const nameOf = (dict: PDFDict, key: string): string | undefined => dict.lookup(PDFName.of(key), PDFName)?.decodeText();
const textOf = (dict: PDFDict, key: string): string | undefined => {
  const value = dict.lookup(PDFName.of(key));
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : undefined;
};

function expectNumbers(actual: number[], expected: number[], digits = 3): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, index) => { expect(actual[index]!).toBeCloseTo(value, digits); });
}

function expectBox(actual: Box, expected: Box, digits = 3): void {
  expect(actual.x).toBeCloseTo(expected.x, digits);
  expect(actual.y).toBeCloseTo(expected.y, digits);
  expect(actual.width).toBeCloseTo(expected.width, digits);
  expect(actual.height).toBeCloseTo(expected.height, digits);
}

const toHex = (rgb: number[]): string =>
  `#${rgb.map((part) => Math.round(part * 255).toString(16).padStart(2, "0")).join("")}`;

const LETTER: PageGeometry = { x: 0, y: 0, width: 612, height: 792, rotation: 0 };
const BOX: Box = { x: 0.1, y: 0.2, width: 0.3, height: 0.1 };

describe("derivePdfRect", () => {
  it("5.3a puts a box on an unrotated page in PDF points from the bottom-left as [x1, y1, x2, y2]", () => {
    expectNumbers(derivePdfRect({ x: 0.1, y: 0.2, width: 0.5, height: 0.05 }, LETTER), [61.2, 594, 367.2, 633.6]);
  });

  it("5.3b undoes a displayed rotation of 90", () => {
    expectNumbers(derivePdfRect(BOX, { ...LETTER, rotation: 90 }), [122.4, 79.2, 183.6, 316.8]);
  });

  it("5.3b undoes a displayed rotation of 180", () => {
    expectNumbers(derivePdfRect(BOX, { ...LETTER, rotation: 180 }), [367.2, 158.4, 550.8, 237.6]);
  });

  it("5.3b undoes a displayed rotation of 270", () => {
    expectNumbers(derivePdfRect(BOX, { ...LETTER, rotation: 270 }), [428.4, 475.2, 489.6, 712.8]);
  });

  it("5.3b offsets the rect by the CropBox origin and scales by its size on a rotated page", () => {
    expectNumbers(derivePdfRect(BOX, { x: 5, y: 10, width: 500, height: 700, rotation: 90 }), [105, 80, 155, 290]);
  });

  it("5.3b returns x1 < x2 and y1 < y2 for every rotation", () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      const [x1, y1, x2, y2] = derivePdfRect(BOX, { x: 5, y: 10, width: 500, height: 700, rotation });
      expect(x1).toBeLessThan(x2);
      expect(y1).toBeLessThan(y2);
    }
  });

  it("5.3b is the inverse of deriveSidecarBox within 1e-3 for rotation 0, 90, 180 and 270, with and without a CropBox offset", () => {
    const boxes: Box[] = [BOX, { x: 0.05, y: 0.7, width: 0.6, height: 0.02 }, { x: 0.33, y: 0.01, width: 0.2, height: 0.4 }];
    const pages: Array<Omit<PageGeometry, "rotation">> = [
      { x: 0, y: 0, width: 612, height: 792 },
      { x: 5, y: 10, width: 500, height: 700 },
      { x: 20, y: 30, width: 400, height: 600 },
    ];
    for (const rotation of [0, 90, 180, 270] as const) {
      for (const geometry of pages) {
        for (const box of boxes) {
          const page: PageGeometry = { ...geometry, rotation };
          expectBox(deriveSidecarBox([derivePdfRect(box, page)], page), box);
        }
      }
    }
  });
});

describe("embedAnnotations", () => {
  it("5.3a writes a Highlight annotation with Rect, QuadPoints, colour, Contents and NM at the stored box", async () => {
    const pdf = await buildPdf();
    const out = await embedAnnotations(pdf, [highlight()]);
    const annots = await readAnnots(out);
    expect(annots).toHaveLength(1);
    const annot = annots[0]!;
    expect(nameOf(annot, "Type")).toBe("Annot");
    expect(nameOf(annot, "Subtype")).toBe("Highlight");
    expectNumbers(numbers(annot, "Rect"), [61.2, 594, 367.2, 633.6]);
    expectNumbers(numbers(annot, "QuadPoints"), [61.2, 633.6, 367.2, 633.6, 61.2, 594, 367.2, 594]);
    expectNumbers(numbers(annot, "C"), [1, 0.83, 0], 2);
    expect(textOf(annot, "Contents")).toBe("selected text");
    expect(textOf(annot, "NM")).toBe("hl-1");
  });

  it("5.3a marks the annotation printable, fully opaque and authored by LabShelf", async () => {
    const [annot] = await readAnnots(await embedAnnotations(await buildPdf(), [highlight()]));
    expect(annot!.lookup(PDFName.of("F"), PDFNumber).asNumber()).toBe(4);
    expect(annot!.lookup(PDFName.of("CA"), PDFNumber).asNumber()).toBe(1);
    expect(textOf(annot!, "T")).toBe("LabShelf");
  });

  it("5.3a writes no appearance stream", async () => {
    const [annot] = await readAnnots(await embedAnnotations(await buildPdf(), [highlight()]));
    expect(annot!.get(PDFName.of("AP"))).toBeUndefined();
  });

  it("5.3a writes Subtype Underline for the underline style", async () => {
    const out = await embedAnnotations(await buildPdf(), [highlight({ style: "underline" })]);
    const [annot] = await readAnnots(out);
    expect(nameOf(annot!, "Subtype")).toBe("Underline");
    expectNumbers(numbers(annot!, "Rect"), [61.2, 594, 367.2, 633.6]);
  });

  it("5.3a keeps Highlight and Underline apart when both are on one page", async () => {
    const out = await embedAnnotations(await buildPdf(), [
      highlight({ id: "a" }),
      highlight({ id: "b", style: "underline" }),
    ]);
    const annots = await readAnnots(out);
    expect(annots.map((annot) => [textOf(annot, "NM"), nameOf(annot, "Subtype")])).toEqual([
      ["a", "Highlight"], ["b", "Underline"],
    ]);
  });

  it("5.3a writes the colour of each LabShelf colour so that mapZoteroColor gives it back", async () => {
    const colors: AnnotationColor[] = ["yellow", "green", "blue", "red", "pink"];
    const out = await embedAnnotations(await buildPdf(), colors.map((color) => highlight({ id: color, color })));
    const annots = await readAnnots(out);
    expect(annots).toHaveLength(colors.length);
    annots.forEach((annot, index) => {
      expect(mapZoteroColor(toHex(numbers(annot, "C")))).toBe(colors[index]);
    });
  });

  it("5.3a writes the Zotero palette colours for green, blue, red and pink", async () => {
    const colors: Array<[AnnotationColor, number[]]> = [
      ["green", [0.37, 0.7, 0.21]], ["blue", [0.18, 0.66, 0.9]], ["red", [1, 0.4, 0.4]], ["pink", [0.9, 0.43, 0.93]],
    ];
    const out = await embedAnnotations(await buildPdf(), colors.map(([color]) => highlight({ id: color, color })));
    const annots = await readAnnots(out);
    annots.forEach((annot, index) => { expectNumbers(numbers(annot, "C"), colors[index]![1], 2); });
  });

  it("5.3a writes yellow for an annotation without a colour", async () => {
    const { color: _color, ...withoutColor } = highlight();
    const [annot] = await readAnnots(await embedAnnotations(await buildPdf(), [withoutColor]));
    expect(mapZoteroColor(toHex(numbers(annot!, "C")))).toBe("yellow");
  });

  it("5.3a takes Contents from the comments map by annotation id", async () => {
    const out = await embedAnnotations(await buildPdf(), [highlight()], new Map([["hl-1", "my comment"]]));
    const [annot] = await readAnnots(out);
    expect(textOf(annot!, "Contents")).toBe("my comment");
  });

  it("5.3a falls back to the annotation content when the map has no entry for its id", async () => {
    const out = await embedAnnotations(await buildPdf(), [highlight()], new Map([["other", "not mine"]]));
    const [annot] = await readAnnots(out);
    expect(textOf(annot!, "Contents")).toBe("selected text");
  });

  it("5.3a keeps non-Latin text in Contents", async () => {
    const out = await embedAnnotations(await buildPdf(), [highlight({ content: "naïve café — 日本語" })]);
    const [annot] = await readAnnots(out);
    expect(textOf(annot!, "Contents")).toBe("naïve café — 日本語");
  });

  it("5.3a writes M and CreationDate as PDF dates from updatedAt and createdAt", async () => {
    const [annot] = await readAnnots(await embedAnnotations(await buildPdf(), [highlight()]));
    expect(textOf(annot!, "M")).toMatch(/^D:20240305102030/);
    expect(textOf(annot!, "CreationDate")).toMatch(/^D:20240102030405/);
  });

  it("5.3a leaves M and CreationDate out when the dates are invalid", async () => {
    const out = await embedAnnotations(await buildPdf(), [highlight({ createdAt: "not a date", updatedAt: "" })]);
    const [annot] = await readAnnots(out);
    expect(annot).toBeDefined();
    expect(annot!.get(PDFName.of("M"))).toBeUndefined();
    expect(annot!.get(PDFName.of("CreationDate"))).toBeUndefined();
  });

  it("5.3a puts each annotation on the page given by its 1-based pageNumber", async () => {
    const pdf = await buildPdf([{}, {}, {}]);
    const out = await embedAnnotations(pdf, [highlight({ id: "p1", pageNumber: 1 }), highlight({ id: "p3", pageNumber: 3 })]);
    expect((await readAnnots(out, 0)).map((annot) => textOf(annot, "NM"))).toEqual(["p1"]);
    expect(await readAnnots(out, 1)).toHaveLength(0);
    expect((await readAnnots(out, 2)).map((annot) => textOf(annot, "NM"))).toEqual(["p3"]);
  });

  it("5.3a appends to the annotations a page already has", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const link = doc.context.register(doc.context.obj({
      Type: "Annot", Subtype: "Link", Rect: [10, 10, 50, 50], Border: [0, 0, 0],
    }));
    page.node.addAnnot(link);
    const pdf = await doc.save({ useObjectStreams: false });

    const annots = await readAnnots(await embedAnnotations(pdf, [highlight()]));
    expect(annots.map((annot) => nameOf(annot, "Subtype"))).toEqual(["Link", "Highlight"]);
  });

  it("5.3a ignores annotations that are not highlights", async () => {
    const out = await embedAnnotations(await buildPdf(), [
      highlight({ id: "c", type: "comment" }),
      highlight({ id: "t", type: "tag" }),
    ]);
    expect(await readAnnots(out)).toHaveLength(0);
  });

  it("5.3a ignores a highlight without a position", async () => {
    const { position: _position, ...withoutPosition } = highlight();
    expect(await readAnnots(await embedAnnotations(await buildPdf(), [withoutPosition]))).toHaveLength(0);
  });

  it("5.3a ignores a highlight whose box has no width or no height", async () => {
    const out = await embedAnnotations(await buildPdf(), [
      highlight({ id: "w", position: { x: 0.1, y: 0.2, width: 0, height: 0.05 } }),
      highlight({ id: "h", position: { x: 0.1, y: 0.2, width: 0.5, height: 0 } }),
    ]);
    expect(await readAnnots(out)).toHaveLength(0);
  });

  it("5.3a ignores a highlight on a page that does not exist and still writes the others", async () => {
    const out = await embedAnnotations(await buildPdf([{}, {}]), [
      highlight({ id: "far", pageNumber: 9 }),
      highlight({ id: "zero", pageNumber: 0 }),
      highlight({ id: "ok", pageNumber: 2 }),
    ]);
    expect(await readAnnots(out, 0)).toHaveLength(0);
    expect((await readAnnots(out, 1)).map((annot) => textOf(annot, "NM"))).toEqual(["ok"]);
  });

  it("5.3a keeps the page count and the page boxes of the PDF", async () => {
    const pdf = await buildPdf([{ rotate: 90 }, { cropBox: [20, 30, 400, 600] }]);
    const out = await embedAnnotations(pdf, [highlight({ pageNumber: 2 })]);
    expect(await readPageGeometry(out)).toEqual(await readPageGeometry(pdf));
  });

  it("5.3a never modifies the input bytes", async () => {
    const pdf = await buildPdf([{ rotate: 90 }]);
    const before = Uint8Array.from(pdf);
    const out = await embedAnnotations(pdf, [highlight(), highlight({ id: "u", style: "underline" })]);
    expect(out).not.toBe(pdf);
    expect(Buffer.from(pdf).equals(Buffer.from(before))).toBe(true);
    expect(await readAnnots(pdf)).toHaveLength(0);
    expect(await readAnnots(out)).toHaveLength(2);
  });

  it("5.3a returns an encrypted PDF unchanged", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 792]);
    const encrypt = doc.context.obj({
      Filter: PDFName.of("Standard"), V: 1, R: 2, O: PDFHexString.of("00".repeat(32)), U: PDFHexString.of("00".repeat(32)), P: -4,
    });
    doc.context.trailerInfo.Encrypt = doc.context.register(encrypt);
    const pdf = await doc.save({ useObjectStreams: false });
    const before = Uint8Array.from(pdf);

    const out = await embedAnnotations(pdf, [highlight()]);
    expect(Buffer.from(out).equals(Buffer.from(before))).toBe(true);
    expect(Buffer.from(pdf).equals(Buffer.from(before))).toBe(true);
  });

  it("5.3b writes the inverse of the import conversion on a page with /Rotate 90 and a CropBox offset", async () => {
    const pdf = await buildPdf([{ cropBox: [20, 30, 400, 600], rotate: 90 }]);
    const out = await embedAnnotations(pdf, [highlight({ position: BOX })]);
    const [annot] = await readAnnots(out);
    expectNumbers(numbers(annot!, "Rect"), [100, 90, 140, 270]);
    expectNumbers(numbers(annot!, "QuadPoints"), [100, 270, 140, 270, 100, 90, 140, 90]);
  });

  it("5.3b gives the stored box back when the written Rect is read as the import does, on every rotation", async () => {
    for (const rotate of [0, 90, 180, 270]) {
      const pdf = await buildPdf([{ cropBox: [20, 30, 400, 600], rotate }]);
      const out = await embedAnnotations(pdf, [highlight({ position: BOX })]);
      const [annot] = await readAnnots(out);
      const [page] = await readPageGeometry(out);
      expectBox(deriveSidecarBox([numbers(annot!, "Rect") as Rect4], page!), BOX);
    }
  });

  it("5.3b writes Rect equal to derivePdfRect of the stored box", async () => {
    const pdf = await buildPdf([{ cropBox: [5, 10, 500, 700], rotate: 270 }]);
    const [page] = await readPageGeometry(pdf);
    const out = await embedAnnotations(pdf, [highlight({ position: BOX })]);
    const [annot] = await readAnnots(out);
    expectNumbers(numbers(annot!, "Rect"), derivePdfRect(BOX, page!));
  });

  it("A6 an exported PDF has Highlight annotations at the stored boxes of its highlights", async () => {
    const pdf = await buildPdf([{}, { rotate: 90 }]);
    const boxes: Array<[number, Box]> = [
      [1, { x: 0.12, y: 0.3, width: 0.4, height: 0.03 }],
      [2, { x: 0.2, y: 0.5, width: 0.25, height: 0.04 }],
    ];
    const out = await embedAnnotations(pdf, boxes.map(([pageNumber, position], index) =>
      highlight({ id: `h${index}`, pageNumber, position })));
    const pages = await readPageGeometry(out);
    for (const [pageNumber, position] of boxes) {
      const annots = await readAnnots(out, pageNumber - 1);
      expect(annots).toHaveLength(1);
      expect(nameOf(annots[0]!, "Subtype")).toBe("Highlight");
      expectBox(deriveSidecarBox([numbers(annots[0]!, "Rect") as Rect4], pages[pageNumber - 1]!), position);
    }
  });

  it("A6 leaves the library's PDF bytes unchanged when embedding", async () => {
    const pdf = await buildPdf();
    const before = Uint8Array.from(pdf);
    await embedAnnotations(pdf, [highlight()], new Map([["hl-1", "c"]]));
    expect(Buffer.from(pdf).equals(Buffer.from(before))).toBe(true);
  });
});

describe("export index", () => {
  it("5.3a re-exports embedAnnotations and derivePdfRect", () => {
    expect(exportIndex.embedAnnotations).toBe(embedAnnotations);
    expect(exportIndex.derivePdfRect).toBe(derivePdfRect);
  });
});
