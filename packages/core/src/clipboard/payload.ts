// What LabShelf puts on the clipboard beside text/html and text/plain, so a LabShelf editor that receives the paste can
// write the form its file needs (a cite command in LaTeX, a page link in a note) instead of the plain text.
import { isNumber, isRecord, isString, isStringArray } from "../guards/index.js";

/** The private flavour. Chromium and Firefox carry a custom type between their own pages, VS Code webviews included. */
export const CLIP_MIME = "application/x-labshelf-clip+json";
/** The same payload, URI-encoded on the root element of the text/html flavour, for a browser that drops custom types. */
export const CLIP_HTML_ATTRIBUTE = "data-labshelf-clip";

/** The cited paper as the receiving editor needs it, without a library lookup. */
export interface ClipPaper {
  id?: string;
  citeKey: string;
  title: string;
  authors: string[];
  year?: number;
  doi?: string;
}

/** A region of a page as fractions from the top-left, as in a `labshelf:` link. */
export interface ClipBox { x: number; y: number; w: number; h: number }

export type ClipItem =
  /** A passage of a paper; `page` is the 1-based PDF page. */
  | { kind: "quote"; paper: ClipPaper; text: string; page?: number; box?: ClipBox }
  /** A whole paper, from the library. */
  | { kind: "paper"; paper: ClipPaper }
  /** Display math as LaTeX, with the label it had and the paper it came from when known. */
  | { kind: "equation"; tex: string; label?: string; paper?: ClipPaper; page?: number }
  /** A fragment of a note, as qmd Markdown. */
  | { kind: "markdown"; markdown: string }
  /** A fragment of a LaTeX or Typst source. */
  | { kind: "source"; text: string; format: "latex" | "typst" };

export interface LabshelfClip { v: 1; items: ClipItem[] }

const isBox = (value: unknown): value is ClipBox =>
  isRecord(value) && isNumber(value.x) && isNumber(value.y) && isNumber(value.w) && isNumber(value.h);

const isOptionalOf = (value: unknown, guard: (inner: unknown) => boolean): boolean => value === undefined || guard(value);

function isPaper(value: unknown): value is ClipPaper {
  return isRecord(value) && isString(value.citeKey) && value.citeKey !== "" && isString(value.title) && isStringArray(value.authors)
    && isOptionalOf(value.id, isString) && isOptionalOf(value.year, isNumber) && isOptionalOf(value.doi, isString);
}

function isItem(value: unknown): value is ClipItem {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case "quote": return isPaper(value.paper) && isString(value.text) && isOptionalOf(value.page, isNumber) && isOptionalOf(value.box, isBox);
    case "paper": return isPaper(value.paper);
    case "equation": return isString(value.tex) && isOptionalOf(value.label, isString) && isOptionalOf(value.paper, isPaper) && isOptionalOf(value.page, isNumber);
    case "markdown": return isString(value.markdown);
    case "source": return isString(value.text) && (value.format === "latex" || value.format === "typst");
    default: return false;
  }
}

/** @returns the payload, or undefined for anything that is not a well-formed version 1 payload. */
export function parseClip(text: string): LabshelfClip | undefined {
  let value: unknown;
  try { value = JSON.parse(text); } catch { return undefined; }
  if (!isRecord(value) || value.v !== 1 || !Array.isArray(value.items) || value.items.length === 0) return undefined;
  return value.items.every(isItem) ? { v: 1, items: value.items as ClipItem[] } : undefined;
}

export const serializeClip = (clip: LabshelfClip): string => JSON.stringify(clip);

/** The flavours a copy writes; `html` is a fragment, wrapped here in an element that carries the payload. */
export interface ClipFlavours { clip: LabshelfClip; html: string; plain: string }

/** The minimal DataTransfer surface, so jsdom tests and the paste side share one shape. */
export interface ClipboardDataLike {
  getData(type: string): string;
  setData(type: string, data: string): void;
}

/** Writes the three flavours into a copy event's clipboardData; the caller calls preventDefault. */
export function writeClipFlavours(data: Pick<ClipboardDataLike, "setData">, { clip, html, plain }: ClipFlavours): void {
  const payload = serializeClip(clip);
  data.setData(CLIP_MIME, payload);
  data.setData("text/html", `<div ${CLIP_HTML_ATTRIBUTE}="${encodeURIComponent(payload)}">${html}</div>`);
  data.setData("text/plain", plain);
}

const HTML_PAYLOAD = new RegExp(`${CLIP_HTML_ATTRIBUTE}="([^"]*)"`);

/** @returns the payload of a paste: the private flavour first, else the one carried on the HTML flavour. */
export function readClip(data: Pick<ClipboardDataLike, "getData">): LabshelfClip | undefined {
  const direct = data.getData(CLIP_MIME);
  if (direct) return parseClip(direct);
  const carried = HTML_PAYLOAD.exec(data.getData("text/html"))?.[1];
  if (carried === undefined) return undefined;
  try { return parseClip(decodeURIComponent(carried)); } catch { return undefined; }
}
