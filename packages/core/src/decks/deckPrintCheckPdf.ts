/** The print check of a compiled poster from its PDF: a pure module (no pdfjs import) that reads image placements from a pdf.js operator list (following the transformation matrix through save, restore, transform and form XObjects), recognises the tikzposter class watermark among the text runs, and turns the runs and the images into the input of checkPosterPrint. Never throws on malformed args. */
import type { PrintCheckInput } from "./deckPrintCheck.js";

/** The pdf.js `OPS` codes the walker needs; the caller passes them in so core does not import pdfjs. */
export interface PdfOperatorCodes { save: number; restore: number; transform: number; paintFormXObjectBegin: number; paintFormXObjectEnd: number; paintImageXObject: number; paintInlineImageXObject: number }

export interface PdfImagePlacement { left: number; top: number; width: number; height: number; pixelWidth: number; pixelHeight: number }

type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function isMatrix(value: unknown): value is Matrix {
  return Array.isArray(value) && value.length === 6 && value.every((entry) => typeof entry === "number" && Number.isFinite(entry));
}

/** current x args: the args apply first, then the current matrix. */
function multiply(current: Matrix, args: Matrix): Matrix {
  const [a, b, c, d, e, f] = current;
  const [a2, b2, c2, d2, e2, f2] = args;
  return [a * a2 + c * b2, b * a2 + d * b2, a * c2 + c * d2, b * c2 + d * d2, a * e2 + c * f2 + e, b * e2 + d * f2 + f];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function positiveNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function pixelSize(code: number, args: unknown, codes: PdfOperatorCodes): [number, number] | undefined {
  if (code === codes.paintImageXObject) {
    const list = Array.isArray(args) ? args : [];
    return positiveNumber(list[1]) && positiveNumber(list[2]) ? [list[1], list[2]] : undefined;
  }
  const image = Array.isArray(args) ? args[0] : undefined;
  if (!image || typeof image !== "object") return undefined;
  const { width, height } = image as { width?: unknown; height?: unknown };
  return positiveNumber(width) && positiveNumber(height) ? [width, height] : undefined;
}

function placement(matrix: Matrix, size: [number, number], pageHeight: number): PdfImagePlacement {
  const [a, b, c, d, e, f] = matrix;
  const xs = [e, a + e, c + e, a + c + e];
  const ys = [f, b + f, d + f, b + d + f];
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { left: round2(minX), top: round2(pageHeight - maxY), width: round2(maxX - minX), height: round2(maxY - minY), pixelWidth: size[0], pixelHeight: size[1] };
}

/** Image placements of a page's operator list, in paint order, in points from the page's top left. */
export function pdfImagePlacements(list: { fnArray: readonly number[]; argsArray: readonly unknown[] }, codes: PdfOperatorCodes, pageHeight: number): PdfImagePlacement[] {
  const placements: PdfImagePlacement[] = [];
  let matrix: Matrix = IDENTITY;
  const stack: Matrix[] = [];
  const fnArray = list?.fnArray ?? [];
  const argsArray = list?.argsArray ?? [];
  for (let i = 0; i < fnArray.length; i++) {
    const code = fnArray[i];
    const args = argsArray[i];
    if (code === codes.save) stack.push(matrix);
    else if (code === codes.restore || code === codes.paintFormXObjectEnd) matrix = stack.pop() ?? matrix;
    else if (code === codes.transform) {
      if (isMatrix(args)) matrix = multiply(matrix, args);
    } else if (code === codes.paintFormXObjectBegin) {
      stack.push(matrix);
      const form = Array.isArray(args) ? args[0] : undefined;
      if (isMatrix(form)) matrix = multiply(matrix, form);
    } else if (code === codes.paintImageXObject || code === codes.paintInlineImageXObject) {
      const size = pixelSize(code, args, codes);
      if (size) placements.push(placement(matrix, size, pageHeight));
    }
  }
  return placements;
}

/** One text run of a page in PDF points from the page's top left: `pt` is its font size, which is taken as its height. */
export interface PdfTextBox { text: string; pt: number; left: number; top: number; width: number }

// tikzposter prints "LaTeX TikZposter" 7 pt inside the bottom right corner of the text area unless \tikzposterlatexaffectionproofoff is given.
// pdf.js gives it as several runs (L, A, TEX, Ti, k, Z, poster), so the runs are matched together.
const WATERMARK_TEXT = "LATEXTikZposter";
/** The corner band the watermark lies in, in points from the page's right and bottom edges: its width (about 150 pt on an A0) and height, with room for a class `margin` of up to about 30 mm. */
const WATERMARK_BAND_PT = { width: 300, height: 150 };

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function isTextBox(run: unknown): run is PdfTextBox {
  if (!run || typeof run !== "object") return false;
  const { text, pt, left, top, width } = run as Record<string, unknown>;
  return typeof text === "string" && isFiniteNumber(pt) && isFiniteNumber(left) && isFiniteNumber(top) && isFiniteNumber(width);
}

/** The indices of the runs that draw the tikzposter watermark: consecutive runs that spell it and lie in the page's bottom right corner. The same words elsewhere on the page, or inside a longer text, are content and are not matched. */
export function tikzposterWatermarkRuns(runs: readonly PdfTextBox[], page: { width: number; height: number }): Set<number> {
  const found = new Set<number>();
  if (!Array.isArray(runs) || !page || !isFiniteNumber(page.width) || !isFiniteNumber(page.height)) return found;
  for (let start = 0; start < runs.length; start++) {
    let spelled = "";
    for (let end = start; end < runs.length; end++) {
      const run: unknown = runs[end];
      if (!isTextBox(run)) break;
      const inCorner = run.left >= page.width - WATERMARK_BAND_PT.width && run.top >= page.height - WATERMARK_BAND_PT.height && run.left + run.width <= page.width && run.top + run.pt <= page.height;
      if (!inCorner) break;
      spelled += run.text.replace(/\s+/g, "");
      if (!WATERMARK_TEXT.startsWith(spelled)) break;
      if (spelled === WATERMARK_TEXT) {
        for (let index = start; index <= end; index++) found.add(index);
        start = end;
        break;
      }
    }
  }
  return found;
}

const ptMm = (pt: number): number => (pt / 72) * 25.4;

/** The print check input of a PDF poster page, in mm: its text runs (the tikzposter watermark left out, so it is neither a margin item nor part of the content bounds) and its images. A text item's index is its run's. */
export function pdfPrintCheckInput(page: { width: number; height: number }, runs: readonly PdfTextBox[], images: readonly PdfImagePlacement[]): PrintCheckInput {
  const watermark = tikzposterWatermarkRuns(runs, page);
  const texts = (Array.isArray(runs) ? runs : []).flatMap((run: unknown, index) => (isTextBox(run) && run.pt > 0 && !watermark.has(index)
    ? [{ box: { left: ptMm(run.left), top: ptMm(run.top), width: ptMm(run.width), height: ptMm(run.pt) }, block: "", index }]
    : []));
  return {
    page: { width: ptMm(page?.width), height: ptMm(page?.height) },
    texts,
    images: (Array.isArray(images) ? images : []).map((image, index) => ({
      box: { left: ptMm(image.left), top: ptMm(image.top), width: ptMm(image.width), height: ptMm(image.height) },
      pixelWidth: image.pixelWidth, pixelHeight: image.pixelHeight, block: "", index,
    })),
  };
}
