/** Embeds a paper's highlights into a copy of its PDF as standard /Highlight and /Underline annotations that Zotero shows and imports. */
import { PDFDocument, PDFHexString, PDFName, PDFString, type PDFObject } from "pdf-lib";
import type { Annotation, AnnotationColor } from "../../model/index.js";
import { readPageGeometry, ZOTERO_COLOR_RGB, type PageGeometry } from "../zotero/annotations.js";

/** @returns the Zotero palette entry of a LabShelf colour as 0..1 RGB, so that mapZoteroColor of it gives the colour back */
function pdfColor(color: AnnotationColor): [number, number, number] {
  const [r, g, b] = ZOTERO_COLOR_RGB[color];
  return [r / 255, g / 255, b / 255];
}

/** @returns the point (u', v') of the displayed page, as fractions from its top-left, on the unrotated page (the inverse of the import's rotation) */
function unrotatePoint(u: number, v: number, rotation: PageGeometry["rotation"]): [number, number] {
  switch (rotation) {
    case 90: return [v, 1 - u];
    case 180: return [1 - u, 1 - v];
    case 270: return [1 - v, u];
    default: return [u, v];
  }
}

/** @returns the box (0..1 fractions from the top-left of the displayed page) in PDF points on the page's CropBox, as [min x, min y, max x, max y] */
export function derivePdfRect(box: { x: number; y: number; width: number; height: number }, page: PageGeometry): [number, number, number, number] {
  const toPoint = (du: number, dv: number): [number, number] => {
    const [u, v] = unrotatePoint(du, dv, page.rotation);
    return [page.x + u * page.width, page.y + page.height - v * page.height];
  };
  const [ax, ay] = toPoint(box.x, box.y);
  const [bx, by] = toPoint(box.x + box.width, box.y + box.height);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}

/** @returns the PDF date of an ISO timestamp, or undefined when it is not a valid date */
function pdfDate(iso: string): PDFString | undefined {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? undefined : PDFString.fromDate(date);
}

/** @returns a copy of the PDF with each positioned highlight on an existing page added to its /Annots; an encrypted PDF comes back as an unchanged copy */
export async function embedAnnotations(pdf: Uint8Array, annotations: readonly Annotation[], comments?: ReadonlyMap<string, string> | undefined): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf.slice(), { ignoreEncryption: true, updateMetadata: false });
  if (doc.isEncrypted) { return pdf.slice(); }
  const geometry = await readPageGeometry(pdf);
  const pages = doc.getPages();
  for (const annotation of annotations) {
    const box = annotation.position;
    if (annotation.type !== "highlight" || !box || box.width <= 0 || box.height <= 0) { continue; }
    const page = pages[annotation.pageNumber - 1];
    const pageGeometry = geometry[annotation.pageNumber - 1];
    if (!page || !pageGeometry) { continue; }
    const [x1, y1, x2, y2] = derivePdfRect(box, pageGeometry);
    const dict: Record<string, PDFObject | number[] | number | PDFName> = {
      Type: PDFName.of("Annot"),
      Subtype: PDFName.of(annotation.style === "underline" ? "Underline" : "Highlight"),
      Rect: [x1, y1, x2, y2],
      QuadPoints: [x1, y2, x2, y2, x1, y1, x2, y1],
      C: pdfColor(annotation.color ?? "yellow"),
      CA: 1,
      F: 4,
      T: PDFHexString.fromText("LabShelf"),
      Contents: PDFHexString.fromText(comments?.get(annotation.id) ?? annotation.content),
      NM: PDFString.of(annotation.id),
    };
    const modified = pdfDate(annotation.updatedAt);
    const created = pdfDate(annotation.createdAt);
    if (modified) { dict.M = modified; }
    if (created) { dict.CreationDate = created; }
    page.node.addAnnot(doc.context.register(doc.context.obj(dict)));
  }
  return doc.save({ useObjectStreams: false });
}
