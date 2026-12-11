/**
 * The deck export read shared by share and the remote library mirror (deck.html, the theme.css beside it and assets resolved against the
 * deck folder, handed to exportDeckHtml with core's math renderer), and where an export is saved: the default file name of each export
 * variant and the folder each deck's last export of the session went to. The host supplies file reads and path operations.
 */
import { exportDeckHtml } from "./deckExport.js";
import type { TalkPdfLayout } from "./deckHandout.js";
import type { PrintMarksOptions } from "./deckPrintMarks.js";

export interface DeckFileIo { read(path: string): Promise<Uint8Array | undefined>; dirname(path: string): string; basename(path: string): string; resolve(folder: string, relative: string): string }

export async function exportDeckFromFiles(deckPath: string, io: DeckFileIo): Promise<{ source: string; html: string; name: string }> {
  const folder = io.dirname(deckPath);
  const decoder = new TextDecoder();
  const deckBytes = await io.read(deckPath);
  if (!deckBytes) { throw new Error(`The deck ${deckPath} could not be read.`); }
  const source = decoder.decode(deckBytes);
  const theme = decoder.decode(await io.read(io.resolve(folder, "theme.css")) ?? new Uint8Array());
  // TRAP: the math entry is about 2.5 MB of MathJax; it loads when a deck is exported, never with the core root.
  const { renderMathSvg } = await import("../latex/hover/index.js");
  const html = await exportDeckHtml(source, { theme, readAsset: (assetPath) => io.read(io.resolve(folder, assetPath)), renderMath: renderMathSvg });
  return { source, html, name: io.basename(folder) };
}

/** What one export writes: the single HTML file, or the PDF of one talk choice (`layout`) or one poster choice (`marks`). */
export type DeckExportVariant = { format: "html" } | { format: "pdf"; layout?: TalkPdfLayout | null | undefined; marks?: PrintMarksOptions | null | undefined };

/** The default file name of an export: one per variant, so no two choices of a deck share a file. */
export function deckExportFileName(name: string, variant: DeckExportVariant): string {
  if (variant.format === "html") return `${name}.html`;
  const { layout, marks } = variant;
  if (layout) return layout.kind === "handout" ? `${name}-handout-${layout.perPage}.pdf` : `${name}-notes.pdf`;
  if (marks) return marks.cropMarks ? `${name}-bleed-marks.pdf` : `${name}-bleed.pdf`;
  return `${name}.pdf`;
}

const GENERIC_MAIN_NAMES = new Set(["main", "deck", "talk", "poster", "slides"]);

/**
 * The name a deck's exports carry, from the path of its main file ('/' or '\' separated): an HTML deck's folder; a source deck's main
 * file, or its folder when the file's name says nothing (main, deck, talk, poster, slides). Never taken from the build's output path.
 */
export function deckExportName(mainFile: string): string {
  const parts = mainFile.split(/[\\/]+/).filter(Boolean);
  const file = parts.pop() ?? "";
  const base = file.replace(/\.[^.]+$/, "");
  const parent = parts.pop();
  const folder = parent && !parent.endsWith(":") ? parent : undefined;
  const fromFolder = /\.html?$/i.test(file) || GENERIC_MAIN_NAMES.has(base.toLowerCase());
  return (fromFolder ? folder : undefined) ?? (base || "deck");
}

const lastFolders = new Map<string, string>();

/** The folder the deck's last export of this session was saved to; undefined before the first. `deck` is the path of its main file. */
export function lastDeckExportFolder(deck: string): string | undefined {
  return lastFolders.get(deck);
}

/** Remembers where an export of the deck was saved: its next save dialog opens there. */
export function keepDeckExportFolder(deck: string, folder: string): void {
  lastFolders.set(deck, folder);
}
