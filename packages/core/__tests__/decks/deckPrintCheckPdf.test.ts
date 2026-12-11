/**
 * Spec 10c.1: pdfImagePlacements walks a pdf.js operator list and returns each painted image as a box in PDF points
 * from the page top left, with its pixel size.
 */
import { checkPosterPrint } from "../../src/decks/deckPrintCheck";
import { pdfImagePlacements, pdfPrintCheckInput, tikzposterWatermarkRuns, type PdfOperatorCodes, type PdfTextBox } from "../../src/decks/deckPrintCheckPdf";

const codes: PdfOperatorCodes = {
  save: 1,
  restore: 2,
  transform: 3,
  paintFormXObjectBegin: 4,
  paintFormXObjectEnd: 5,
  paintImageXObject: 6,
  paintInlineImageXObject: 7,
};
const OTHER = 99;

const list = (ops: Array<[number, unknown]>) => ({ fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1]) });
const img = (w = 10, h = 10): [number, unknown] => [codes.paintImageXObject, ["img", w, h]];
const PAGE_H = 800;

describe("pdfImagePlacements", () => {
  it("10c.1e places an image under a transform with its pixel size, in points from the top left", () => {
    const out = pdfImagePlacements(list([[codes.transform, [100, 0, 0, 50, 10, 20]], img(300, 150)]), codes, PAGE_H);
    expect(out).toEqual([{ left: 10, top: 730, width: 100, height: 50, pixelWidth: 300, pixelHeight: 150 }]);
  });

  it("10c.1e places an image with no transform as the unit square at the bottom left", () => {
    const out = pdfImagePlacements(list([img(4, 5)]), codes, PAGE_H);
    expect(out).toEqual([{ left: 0, top: 799, width: 1, height: 1, pixelWidth: 4, pixelHeight: 5 }]);
  });

  it("10c.1e reads pixelWidth from args[1] and pixelHeight from args[2] of an image XObject", () => {
    const out = pdfImagePlacements(list([[codes.transform, [10, 0, 0, 10, 0, 0]], [codes.paintImageXObject, ["name", 640, 480]]]), codes, PAGE_H);
    expect(out[0]!.pixelWidth).toBe(640);
    expect(out[0]!.pixelHeight).toBe(480);
  });

  it("10c.1e reads the pixel size of an inline image from args[0].width and args[0].height", () => {
    const out = pdfImagePlacements(
      list([[codes.transform, [10, 0, 0, 10, 0, 0]], [codes.paintInlineImageXObject, [{ width: 40, height: 30 }]]]),
      codes,
      PAGE_H,
    );
    expect(out).toEqual([{ left: 0, top: 790, width: 10, height: 10, pixelWidth: 40, pixelHeight: 30 }]);
  });

  it("10c.1e multiplies transforms as new = current x args, the later transform applied first", () => {
    // scale by 2, then translate by (10, 20): the unit square corner (0,0) goes to (10,20) then (20,40); (1,1) to (22,42)
    const out = pdfImagePlacements(list([[codes.transform, [2, 0, 0, 2, 0, 0]], [codes.transform, [1, 0, 0, 1, 10, 20]], img()]), codes, 100);
    expect(out).toEqual([{ left: 20, top: 58, width: 2, height: 2, pixelWidth: 10, pixelHeight: 10 }]);
  });

  it("10c.1e restores the matrix saved before the transform", () => {
    const out = pdfImagePlacements(
      list([[codes.save, []], [codes.transform, [50, 0, 0, 50, 100, 100]], img(), [codes.restore, []], img()]),
      codes,
      PAGE_H,
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ left: 100, top: 650, width: 50, height: 50 });
    expect(out[1]).toMatchObject({ left: 0, top: 799, width: 1, height: 1 });
  });

  it("10c.1e keeps a transform made before a save after the matching restore", () => {
    const out = pdfImagePlacements(
      list([[codes.transform, [10, 0, 0, 10, 0, 0]], [codes.save, []], [codes.transform, [2, 0, 0, 2, 0, 0]], [codes.restore, []], img()]),
      codes,
      PAGE_H,
    );
    expect(out[0]).toMatchObject({ width: 10, height: 10 });
  });

  it("10c.1e ignores a restore without a save", () => {
    const out = pdfImagePlacements(list([[codes.transform, [20, 0, 0, 20, 0, 0]], [codes.restore, []], img()]), codes, PAGE_H);
    expect(out[0]).toMatchObject({ width: 20, height: 20 });
  });

  it("10c.1e applies a form XObject matrix between begin and end and pops it at the end", () => {
    const out = pdfImagePlacements(
      list([[codes.paintFormXObjectBegin, [[3, 0, 0, 3, 10, 10], null]], img(), [codes.paintFormXObjectEnd, []], img()]),
      codes,
      PAGE_H,
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ left: 10, top: 787, width: 3, height: 3 });
    expect(out[1]).toMatchObject({ left: 0, top: 799, width: 1, height: 1 });
  });

  it("10c.1e composes a form XObject matrix with the current matrix", () => {
    const out = pdfImagePlacements(
      list([[codes.transform, [10, 0, 0, 10, 0, 0]], [codes.paintFormXObjectBegin, [[1, 0, 0, 1, 5, 5], null]], img()]),
      codes,
      PAGE_H,
    );
    // the form translate applies first: (0,0) -> (5,5) -> (50,50); (1,1) -> (6,6) -> (60,60)
    expect(out[0]).toMatchObject({ left: 50, top: 740, width: 10, height: 10 });
  });

  it("10c.1e still pushes and pops a form XObject whose first arg is not a 6-number array", () => {
    const out = pdfImagePlacements(
      list([
        [codes.paintFormXObjectBegin, [null, null]],
        [codes.transform, [5, 0, 0, 5, 0, 0]],
        img(),
        [codes.paintFormXObjectEnd, []],
        img(),
      ]),
      codes,
      PAGE_H,
    );
    expect(out[0]).toMatchObject({ width: 5, height: 5 });
    expect(out[1]).toMatchObject({ width: 1, height: 1 });
  });

  it("10c.1e takes the axis-aligned bounds of a rotated image", () => {
    // (x, y) -> (-50y + 100, 20x + 10): x 0..1, y 0..1 gives x in [50, 100], y in [10, 30]
    const out = pdfImagePlacements(list([[codes.transform, [0, 20, -50, 0, 100, 10]], img()]), codes, 200);
    expect(out[0]).toMatchObject({ left: 50, top: 170, width: 50, height: 20 });
  });

  it("10c.1e takes the bounds of a flipped image with a negative vertical scale", () => {
    const out = pdfImagePlacements(list([[codes.transform, [100, 0, 0, -50, 0, 50]], img()]), codes, 200);
    expect(out[0]).toMatchObject({ left: 0, top: 150, width: 100, height: 50 });
  });

  it("10c.1e rounds left, top, width and height to 2 decimals", () => {
    const out = pdfImagePlacements(list([[codes.transform, [100.456, 0, 0, 50.123, 0.001, 0]], img()]), codes, PAGE_H);
    expect(out[0]).toMatchObject({ left: 0, top: 749.88, width: 100.46, height: 50.12 });
  });

  it("10c.1e returns the images in paint order and ignores other operators", () => {
    const out = pdfImagePlacements(
      list([
        [OTHER, ["x"]],
        [codes.transform, [10, 0, 0, 10, 0, 0]],
        img(1, 1),
        [OTHER, null],
        img(2, 2),
        [codes.paintInlineImageXObject, [{ width: 3, height: 3 }]],
      ]),
      codes,
      PAGE_H,
    );
    expect(out.map((p) => p.pixelWidth)).toEqual([1, 2, 3]);
  });

  it("10c.1e returns an empty list for an empty operator list", () => {
    expect(pdfImagePlacements({ fnArray: [], argsArray: [] }, codes, PAGE_H)).toEqual([]);
  });

  it("10c.1e skips images with missing or non-positive pixel sizes", () => {
    const out = pdfImagePlacements(
      list([
        [codes.transform, [10, 0, 0, 10, 0, 0]],
        [codes.paintImageXObject, ["a", 0, 10]],
        [codes.paintImageXObject, ["b", 10, -1]],
        [codes.paintImageXObject, ["c", "10", 10]],
        [codes.paintImageXObject, ["d"]],
        [codes.paintInlineImageXObject, [{ width: 0, height: 5 }]],
        [codes.paintInlineImageXObject, [{}]],
        [codes.paintInlineImageXObject, [{ width: 7, height: 8 }]],
      ]),
      codes,
      PAGE_H,
    );
    expect(out.map((p) => [p.pixelWidth, p.pixelHeight])).toEqual([[7, 8]]);
  });

  it("10c.1e never throws on malformed args", () => {
    const bad = list([
      [codes.transform, null],
      [codes.transform, "x"],
      [codes.transform, [1, 2, 3]],
      [codes.paintFormXObjectBegin, undefined],
      [codes.paintImageXObject, null],
      [codes.paintImageXObject, undefined],
      [codes.paintInlineImageXObject, null],
      [codes.paintInlineImageXObject, []],
      [codes.paintFormXObjectEnd, null],
      [codes.restore, null],
      [codes.save, null],
    ]);
    expect(() => pdfImagePlacements(bad, codes, PAGE_H)).not.toThrow();
    expect(pdfImagePlacements(bad, codes, PAGE_H)).toEqual([]);
  });

  it("10c.1e does not throw when argsArray is shorter than fnArray", () => {
    expect(() => pdfImagePlacements({ fnArray: [codes.transform, codes.paintImageXObject], argsArray: [[1, 0, 0, 1, 0, 0]] }, codes, PAGE_H)).not.toThrow();
  });
});

describe("print check core PDF walker", () => {
  it("A10 reads an image placement from a save, transform, paint, restore sequence", () => {
    const out = pdfImagePlacements(
      list([[codes.save, []], [codes.transform, [200, 0, 0, 100, 50, 60]], [codes.paintImageXObject, ["im0", 1000, 500]], [codes.restore, []]]),
      codes,
      PAGE_H,
    );
    expect(out).toEqual([{ left: 50, top: 640, width: 200, height: 100, pixelWidth: 1000, pixelHeight: 500 }]);
  });
});

// B21: the text runs below are what pdf.js gives for real builds of the Generic scaffold with the class watermark left on
// (A0 portrait under XeLaTeX, A2 landscape under pdflatex), in points from the page's top left.
describe("the tikzposter watermark", () => {
  const A0_PAGE = { width: 2383.94, height: 3370.39 };
  const A0_WATERMARK: PdfTextBox[] = [
    { text: "L", pt: 17.22, left: 2231.86, top: 3338.19, width: 11.64 },
    { text: "A", pt: 11.96, left: 2237.3, top: 3340.17, width: 10.16 },
    { text: "TEX", pt: 17.22, left: 2244.88, top: 3338.19, width: 35.78 },
    { text: "Ti", pt: 17.22, left: 2285.86, top: 3338.19, width: 15.8 },
    { text: "k", pt: 17.22, left: 2301.66, top: 3338.19, width: 7.75 },
    { text: "Z", pt: 17.22, left: 2310.17, top: 3338.19, width: 9.69 },
    { text: "poster", pt: 17.22, left: 2319.86, top: 3338.19, width: 52.9 },
  ];
  const A2_PAGE = { width: 1683.78, height: 1190.55 };
  const A2_WATERMARK: PdfTextBox[] = [
    { text: "L", pt: 9.96, left: 1595.92, top: 1167.22, width: 5.98 },
    { text: "A", pt: 6.97, left: 1598.31, top: 1168.15, width: 5.27 },
    { text: "TEX", pt: 9.96, left: 1602.08, top: 1167.22, width: 18.06 },
    { text: "Ti", pt: 9.96, left: 1623.45, top: 1167.22, width: 9.96 },
    { text: "k", pt: 9.96, left: 1633.4, top: 1167.22, width: 4.58 },
    { text: "Z", pt: 9.96, left: 1639.04, top: 1167.22, width: 6.09 },
    { text: "poster", pt: 9.96, left: 1645.13, top: 1167.22, width: 27.49 },
  ];
  // A title band and one block near the top of the A0 page: the poster fills about a fifth of its height.
  const A0_CONTENT: PdfTextBox[] = [
    { text: "Cell migration", pt: 61.68, left: 900, top: 120, width: 580 },
    { text: "What the problem is and why it matters.", pt: 29.75, left: 110, top: 560, width: 640 },
    { text: "What you found, with the numbers that matter.", pt: 29.75, left: 1650, top: 640, width: 620 },
  ];

  it("finds the runs of the watermark in the bottom right corner, whatever the paper and the engine", () => {
    expect([...tikzposterWatermarkRuns([...A0_CONTENT, ...A0_WATERMARK], A0_PAGE)]).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect([...tikzposterWatermarkRuns(A2_WATERMARK, A2_PAGE)]).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("keeps the same words when they are not in the bottom right corner, and text that only mentions the class", () => {
    const inABlock = A0_WATERMARK.map((run) => ({ ...run, left: run.left - 1200, top: run.top - 1500 }));
    expect(tikzposterWatermarkRuns([...A0_CONTENT, ...inABlock], A0_PAGE).size).toBe(0);
    const mention: PdfTextBox[] = [{ text: "Made with LaTeX and Tikzposter", pt: 17.22, left: 2000, top: 3338.19, width: 370 }];
    expect(tikzposterWatermarkRuns(mention, A0_PAGE).size).toBe(0);
    expect(tikzposterWatermarkRuns(A0_WATERMARK.slice(0, 5), A0_PAGE).size).toBe(0);
  });

  it("never throws on malformed runs", () => {
    expect(tikzposterWatermarkRuns(null as never, A0_PAGE).size).toBe(0);
    expect(tikzposterWatermarkRuns([null, { text: 3 }] as never, null as never).size).toBe(0);
  });

  it("reports an underfilled poster as underfill and no margin issue for the watermark", () => {
    const issues = checkPosterPrint(pdfPrintCheckInput(A0_PAGE, [...A0_CONTENT, ...A0_WATERMARK], []));
    expect(issues.map((issue) => issue.kind)).toEqual(["underfill"]);
    expect(issues[0]).toMatchObject({ kind: "underfill", dimension: "height", empty: "bottom" });
  });

  it("reports nothing for a poster that fills its page, with the watermark present", () => {
    const filled: PdfTextBox[] = [...A0_CONTENT, { text: "References", pt: 29.75, left: 110, top: 3200, width: 300 }];
    expect(checkPosterPrint(pdfPrintCheckInput(A0_PAGE, [...filled, ...A0_WATERMARK], []))).toEqual([]);
  });

  it("gives boxes in mm with each run's own index, so a text entry still names its run", () => {
    const input = pdfPrintCheckInput({ width: 720, height: 1440 }, [{ text: "a", pt: 72, left: 72, top: 144, width: 36 }, { text: "b", pt: 0, left: 0, top: 0, width: 5 }, { text: "c", pt: 36, left: 0, top: 720, width: 72 }], [{ left: 72, top: 72, width: 144, height: 72, pixelWidth: 600, pixelHeight: 300 }]);
    expect(input.page).toEqual({ width: 254, height: 508 });
    expect(input.texts).toEqual([{ box: { left: 25.4, top: 50.8, width: 12.7, height: 25.4 }, block: "", index: 0 }, { box: { left: 0, top: 254, width: 25.4, height: 12.7 }, block: "", index: 2 }]);
    expect(input.images).toEqual([{ box: { left: 25.4, top: 25.4, width: 50.8, height: 25.4 }, pixelWidth: 600, pixelHeight: 300, block: "", index: 0 }]);
  });
});
