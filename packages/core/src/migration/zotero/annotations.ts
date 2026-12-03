/** Converts the Zotero annotations of one PDF into sidecar highlights and notes.qmd items, placed on the displayed page. */
import { PDFDocument } from "pdf-lib";
import type { AnnotationColor } from "../../model/annotation.js";
import type { ConvertedAnnotations } from "../apply/applyMigration.js";
import type { MigrationAnnotation } from "../model.js";

/** A page's CropBox in PDF points (bottom-left origin) and its /Rotate, clockwise. */
export interface PageGeometry { x: number; y: number; width: number; height: number; rotation: 0 | 90 | 180 | 270 }

interface Box { x: number; y: number; width: number; height: number }

/** @returns one entry per page: the CropBox (pdf-lib falls back to the MediaBox) and the rotation normalised to 0..270 */
export async function readPageGeometry(pdf: Uint8Array): Promise<PageGeometry[]> {
  const doc = await PDFDocument.load(pdf, { ignoreEncryption: true, updateMetadata: false });
  return doc.getPages().map((page) => {
    const { x, y, width, height } = page.getCropBox();
    const angle = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
    return { x, y, width, height, rotation: angle as PageGeometry["rotation"] };
  });
}

const round6 = (value: number): number => Number(value.toFixed(6));
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** @returns the point (u, v) of the unrotated page, as fractions from its top-left, on the page pdf.js displays (rotated clockwise) */
function rotatePoint(u: number, v: number, rotation: PageGeometry["rotation"]): [number, number] {
  switch (rotation) {
    case 90: return [1 - v, u];
    case 180: return [1 - u, 1 - v];
    case 270: return [v, 1 - u];
    default: return [u, v];
  }
}

/** @returns the union box of the rects (PDF points, [x1, y1, x2, y2]) as 0..1 fractions from the top-left of the displayed page, rounded to 6 decimals */
export function deriveSidecarBox(rects: ReadonlyArray<readonly [number, number, number, number]>, page: PageGeometry): { x: number; y: number; width: number; height: number } {
  const minX = Math.min(...rects.map((rect) => rect[0]));
  const minY = Math.min(...rects.map((rect) => rect[1]));
  const maxX = Math.max(...rects.map((rect) => rect[2]));
  const maxY = Math.max(...rects.map((rect) => rect[3]));
  const toFraction = (px: number, py: number): [number, number] =>
    rotatePoint((px - page.x) / page.width, (page.y + page.height - py) / page.height, page.rotation);
  const [ax, ay] = toFraction(minX, minY);
  const [bx, by] = toFraction(maxX, maxY);
  const left = clamp01(Math.min(ax, bx));
  const top = clamp01(Math.min(ay, by));
  const right = clamp01(Math.max(ax, bx));
  const bottom = clamp01(Math.max(ay, by));
  return { x: round6(left), y: round6(top), width: round6(right - left), height: round6(bottom - top) };
}

/** The Zotero palette colour (0..255 RGB) each LabShelf colour is written as, which mapZoteroColor maps back to it. */
export const ZOTERO_COLOR_RGB: Readonly<Record<AnnotationColor, readonly [number, number, number]>> = {
  yellow: [0xff, 0xd4, 0x00],
  red: [0xff, 0x66, 0x66],
  green: [0x5f, 0xb2, 0x36],
  blue: [0x2e, 0xa8, 0xe5],
  pink: [0xe5, 0x6e, 0xee],
};

/** Zotero's annotation palette, each with the LabShelf colour it becomes. */
const ZOTERO_PALETTE: ReadonlyArray<{ rgb: readonly [number, number, number]; color: AnnotationColor }> = [
  { rgb: ZOTERO_COLOR_RGB.yellow, color: "yellow" },
  { rgb: ZOTERO_COLOR_RGB.red, color: "red" },
  { rgb: ZOTERO_COLOR_RGB.green, color: "green" },
  { rgb: ZOTERO_COLOR_RGB.blue, color: "blue" },
  { rgb: [0xa2, 0x8a, 0xe5], color: "pink" },
  { rgb: ZOTERO_COLOR_RGB.pink, color: "pink" },
  { rgb: [0xf1, 0x98, 0x37], color: "red" },
  { rgb: [0xaa, 0xaa, 0xaa], color: "yellow" },
];

/** @returns the LabShelf colour of the Zotero palette colour nearest to the hex by squared RGB distance; yellow for a missing or invalid hex */
export function mapZoteroColor(hex: string | undefined): AnnotationColor {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? "");
  if (!match) { return "yellow"; }
  const [r, g, b] = [match[1]!, match[2]!, match[3]!].map((part) => parseInt(part, 16)) as [number, number, number];
  let best = ZOTERO_PALETTE[0]!;
  let bestDistance = Infinity;
  for (const entry of ZOTERO_PALETTE) {
    const distance = (entry.rgb[0] - r) ** 2 + (entry.rgb[1] - g) ** 2 + (entry.rgb[2] - b) ** 2;
    if (distance < bestDistance) { best = entry; bestDistance = distance; }
  }
  return best.color;
}

/** @returns the number with at most 4 decimals and no trailing zeros, as anchors write it */
const anchorNumber = (value: number): string => String(Number(value.toFixed(4)));

type Highlight = ConvertedAnnotations["highlights"][number];
type Item = ConvertedAnnotations["items"][number];

/** @returns the sidecar highlight of a highlight or underline, or undefined when its box has no area */
function toHighlight(annotation: MigrationAnnotation, box: Box): Highlight | undefined {
  if (box.width <= 0 || box.height <= 0) { return undefined; }
  const createdAt = annotation.created ?? new Date().toISOString();
  return {
    pageNumber: annotation.pageIndex + 1,
    content: annotation.text || annotation.comment || "Highlight",
    color: mapZoteroColor(annotation.color),
    position: box,
    ...(annotation.kind === "underline" ? { style: "underline" as const } : {}),
    createdAt,
    updatedAt: annotation.modified ?? createdAt,
    ...(annotation.comment ? { comment: annotation.comment } : {}),
  };
}

/** @returns the notes.qmd item of a note (a point) or an image area (a box), or undefined when an image box has no area */
function toItem(annotation: MigrationAnnotation, box: Box): Item | undefined {
  const page = annotation.pageIndex + 1;
  if (annotation.kind === "note") {
    return {
      anchor: `p${page} point ${anchorNumber(box.x)} ${anchorNumber(box.y)}`,
      body: annotation.comment || annotation.text || "Note",
      ...(annotation.created ? { created: annotation.created } : {}),
    };
  }
  const width = Number(box.width.toFixed(4));
  const height = Number(box.height.toFixed(4));
  if (width <= 0 || height <= 0) { return undefined; }
  return { anchor: `p${page} box ${anchorNumber(box.x)} ${anchorNumber(box.y)} ${width} ${height}`, body: annotation.comment || "Image area" };
}

/**
 * Converts the annotations of one PDF: highlights and underlines become sidecar highlights (comments kept on them),
 * notes and image areas notes.qmd items anchored on the page; ink, text, annotations on a page the PDF lacks and
 * boxes without area are counted as skipped. Both lists are in page order, then from the top of the box down.
 */
export async function convertZoteroAnnotations(annotations: readonly MigrationAnnotation[], pdf: Uint8Array): Promise<ConvertedAnnotations> {
  if (annotations.length === 0) { return { highlights: [], items: [], skipped: 0 }; }
  const pages = await readPageGeometry(pdf);
  const placed: Array<{ annotation: MigrationAnnotation; box: Box }> = [];
  let skipped = 0;
  for (const annotation of annotations) {
    const page = pages[annotation.pageIndex];
    if (annotation.kind === "ink" || annotation.kind === "text" || !page || annotation.rects.length === 0) { skipped++; continue; }
    placed.push({ annotation, box: deriveSidecarBox(annotation.rects, page) });
  }
  placed.sort((a, b) => a.annotation.pageIndex - b.annotation.pageIndex || a.box.y - b.box.y);
  const highlights: Highlight[] = [];
  const items: Item[] = [];
  for (const { annotation, box } of placed) {
    const isHighlight = annotation.kind === "highlight" || annotation.kind === "underline";
    const converted = isHighlight ? toHighlight(annotation, box) : toItem(annotation, box);
    if (!converted) { skipped++; } else if (isHighlight) { highlights.push(converted as Highlight); } else { items.push(converted as Item); }
  }
  return { highlights, items, skipped };
}
