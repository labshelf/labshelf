// What a paste from outside LabShelf needs to know of the LaTeX or Typst source it lands in: the heading depth at the
// cursor (so pasted headings nest under it) and, for a pasted image, the file name, where it is saved and the figure written.
import type { PasteFormat } from "./labels.js";

/** The sectioning commands in depth order; `\chapter` only counts in a class that has chapters. */
const LATEX_SECTIONS = ["section", "subsection", "subsubsection", "paragraph", "subparagraph"];
const CHAPTER_CLASSES = /^(?:book|report|scrbook|scrreprt|memoir)$/;
const DOCUMENT_CLASS = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{\s*([^}\s]+)\s*\}/;
const LATEX_HEADING = /\\(chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*[[{]/g;
const TYPST_HEADING = /^[ \t]*(=+)[ \t]/gm;

/** What a pasted document's headings are placed under: their offset, and the LaTeX class (chapters or not). */
export interface PasteHeadingContext { baseLevel: number; documentClass?: string }

/** Drops LaTeX comments so a commented-out heading does not count; `\%` stays. */
const stripLatexComments = (text: string): string => text.replace(/(^|[^\\])%.*$/gm, "$1");

/**
 * The depth of the last heading before `pos`: in LaTeX the index after the last sectioning command (none 0, `\section`
 * 1, `\subsection` 2, one more under `\chapter` documents), in Typst the `=` count of the last heading line.
 */
export function deriveHeadingContext(doc: string, pos: number, format: PasteFormat): PasteHeadingContext {
  const before = doc.slice(0, pos);
  if (format === "typst") {
    let level = 0;
    for (const match of before.matchAll(TYPST_HEADING)) level = match[1]!.length;
    return { baseLevel: level };
  }
  const documentClass = DOCUMENT_CLASS.exec(stripLatexComments(doc))?.[1];
  const sections = documentClass !== undefined && CHAPTER_CLASSES.test(documentClass) ? ["chapter", ...LATEX_SECTIONS] : LATEX_SECTIONS;
  let baseLevel = 0;
  for (const match of stripLatexComments(before).matchAll(LATEX_HEADING)) {
    const index = sections.indexOf(match[1]!);
    if (index >= 0) baseLevel = index + 1;
  }
  return { baseLevel, ...(documentClass === undefined ? {} : { documentClass }) };
}

/** The largest image a paste saves into the project. */
export const MAX_PASTED_IMAGE_BYTES = 20 * 1024 * 1024;

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg" };

/** The image types a paste saves as a figure. */
export const isPastedImageType = (type: string): boolean => Object.hasOwn(IMAGE_EXTENSIONS, type);

const pad = (value: number): string => String(value).padStart(2, "0");

/** The suggested name of a pasted image of `type`: `pasted-<yyyymmdd-hhmmss>.<ext>` in local time. */
export function pastedImageName(type: string, now: Date): string {
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `pasted-${stamp}.${IMAGE_EXTENSIONS[type] ?? "png"}`;
}

/** A plain file name: no path separator, no `..`, no control character, not hidden, at most 200 characters. */
export function isSafeAssetName(name: string): boolean {
  // eslint-disable-next-line no-control-regex -- control characters are what this rejects
  return name.length > 0 && name.length <= 200 && !/[\\/\u0000-\u001f]/.test(name) && !name.includes("..") && !name.startsWith(".");
}

/** `name`, or the first of `name-2.ext`, `name-3.ext`… that `taken` lacks. */
export function firstFreeAssetName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let n = 2;
  while (taken.has(`${stem}-${n}${ext}`)) n++;
  return `${stem}-${n}${ext}`;
}

/** The project-relative folder a pasted image of the project-relative source `file` goes to: `figures/` beside it. */
export function pastedAssetFolder(file: string): string {
  const slash = file.lastIndexOf("/");
  return slash < 0 ? "figures" : `${file.slice(0, slash)}/figures`;
}

/** The project-relative `path` as the source `file` names it (relative to its folder). */
export function pathFromFile(file: string, path: string): string {
  const from = file.split("/").slice(0, -1);
  const to = path.split("/");
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
}

/**
 * The figure that shows the image at `path` (relative to the source), labelled after the file name, with the offset of
 * its empty caption, where the cursor goes.
 */
export function writePastedFigure(path: string, format: PasteFormat): { text: string; caption: number } {
  const stem = (path.split("/").pop() ?? path).replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9_-]+/g, "-") || "figure";
  if (format === "latex") {
    const head = `\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=\\linewidth]{${path}}\n  \\caption{`;
    return { text: `${head}}\n  \\label{fig:${stem}}\n\\end{figure}`, caption: head.length };
  }
  const head = `#figure(image("${path}"), caption: [`;
  return { text: `${head}])  <fig-${stem}>`, caption: head.length };
}
