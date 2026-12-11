// Prints a single-file deck HTML to a PDF with headless Chromium, or falls back to the HTML for the host to open with #print.
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { runCancellable } from "../../latex/node/index.js";
import type { ILogger } from "../../ports/index.js";
import { layoutTalkPdf, type TalkPdfLayout, type TalkPdfNotes } from "../deckHandout.js";
import { addPrintMarks, type PrintMarksOptions } from "../deckPrintMarks.js";
import { findSystemChromium, type ChromiumCandidate } from "./findChromium.js";

const MODULE_PRINT = "decks/printPdf";
const DEFAULT_TIMEOUT_MS = 120000;
const OUTPUT_TAIL_CHARS = 2000;

export interface PrintPdfOptions {
  chromium: string;
  run?: typeof runCancellable;
  signal?: AbortSignal;
  timeoutMs?: number;
  logger?: ILogger;
}

/** Runs Chromium headless on a temp copy of `html` (the single-file export, which carries its @page rule, styles and assets); keeps a written PDF whatever the exit code. */
export async function printDeckPdf(html: string, options: PrintPdfOptions): Promise<Uint8Array> {
  const run = options.run ?? runCancellable;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "labshelf-deck-"));
  try {
    const htmlPath = path.join(dir, "deck.html");
    const pdfPath = path.join(dir, "deck.pdf");
    await fs.writeFile(htmlPath, html, "utf8");
    const args = [
      "--headless",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--no-pdf-header-footer",
      `--user-data-dir=${path.join(dir, "profile")}`,
      `--print-to-pdf=${pdfPath}`,
      pathToFileURL(htmlPath).href,
    ];
    const outcome = await run(options.chromium, args, dir, options.signal ?? new AbortController().signal, {
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(options.logger ? { logger: options.logger } : {}),
    });
    // Chrome can write the whole PDF and still exit non-zero (e.g. "Teardown watchdog expired" under a non-standard HOME): the file decides.
    const bytes = await readOptional(pdfPath);
    if (!bytes || !isPdf(bytes)) {
      throw new Error(`Chromium could not print the deck (exit code ${String(outcome.code)}): ${outcome.output.slice(-OUTPUT_TAIL_CHARS).trim()}`);
    }
    if (outcome.code !== 0) {
      await options.logger?.log("WARN", MODULE_PRINT, "Chromium wrote the PDF but exited non-zero", { code: outcome.code, output: outcome.output.slice(-OUTPUT_TAIL_CHARS).trim() }).catch(() => undefined);
    }
    return bytes;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** A non-empty file that starts with the %PDF- signature. */
function isPdf(bytes: Uint8Array): boolean {
  return bytes.length > 5 && String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";
}

async function readOptional(file: string): Promise<Uint8Array | undefined> {
  try {
    return await fs.readFile(file);
  } catch {
    return undefined;
  }
}

/** `chromiumFound` says whether a fallback came from a Chromium that failed to print (true) or from none being found. */
export type DeckPdfResult = { kind: "pdf"; path: string } | { kind: "fallback"; htmlPath: string; message: string; chromiumFound: boolean }

export interface ExportDeckPdfOptions {
  out: string;
  find?: () => Promise<ChromiumCandidate | undefined>;
  run?: typeof runCancellable;
  signal?: AbortSignal;
  logger: ILogger;
  /** Bleed and crop marks added to the printed PDF; the HTML fallback ignores them. */
  marks?: PrintMarksOptions | undefined;
  /** A talk's handout or notes-pages layout applied to the printed PDF with its notes; the HTML fallback ignores it. */
  talk?: { layout: TalkPdfLayout; notes: TalkPdfNotes } | undefined;
}

const INSTALL_HINT = "Install Chrome or Chromium to save the PDF automatically.";
const notFoundMessage = (file: string): string => `No Chromium was found, so the deck opened for printing from ${file}. ${INSTALL_HINT}`;
const printFailedMessage = (file: string): string => `Chromium could not print the deck, so the deck opened for printing from ${file}.`;
const MARKS_LOST = "The printed copy has no bleed or crop marks.";
const LAYOUT_LOST = "The printed copy has one slide per page, not the handout or notes pages.";

/** What went wrong in one short sentence: the exit code and the last line Chromium printed, or the error itself. */
function failureDetail(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const printed = /^Chromium could not print the deck \(exit code ([^)]*)\):\s*([\s\S]*)$/.exec(text);
  const lastLine = (value: string): string => {
    const line = value.split("\n").map((part) => part.trim()).filter(Boolean).pop() ?? "";
    return line.length > 200 ? `${line.slice(0, 199)}…` : line;
  };
  if (!printed) return lastLine(text);
  const line = lastLine(printed[2] ?? "");
  return `Chromium exited with code ${printed[1]}${line ? `: ${line}` : ""}`;
}

/** A name of its own beside `out`: `<out>.html` is where an HTML export of the same deck goes, and the fallback is written without asking. */
function fallbackHtmlPath(out: string): string {
  return `${out.replace(/\.pdf$/i, "")}-print.html`;
}

/** Gives a PDF at `out` (with bleed and crop marks when `marks` is set, laid out as a handout or notes pages when `talk` is), or with no Chromium (or a failed print) the HTML beside it (`<out base>-print.html`) for the host to open with #print. */
export async function exportDeckPdf(html: string, options: ExportDeckPdfOptions): Promise<DeckPdfResult> {
  const { out, logger } = options;
  const chromium = await (options.find ?? (() => findSystemChromium()))();
  const htmlPath = fallbackHtmlPath(out);
  const file = path.basename(htmlPath);
  let message = notFoundMessage(file);
  if (chromium) {
    let bytes: Uint8Array | undefined;
    try {
      bytes = await printDeckPdf(html, {
        chromium: chromium.path,
        logger,
        ...(options.run ? { run: options.run } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (error) {
      if (options.signal?.aborted) { throw error; }
      const detail = failureDetail(error);
      message = detail ? `${printFailedMessage(file)} ${detail.replace(/[.\s]*$/, ".")}` : printFailedMessage(file);
      await logger.log("WARN", MODULE_PRINT, "Chromium could not print the deck", { error: error instanceof Error ? error.message : String(error) }).catch(() => undefined);
    }
    if (bytes) {
      const marked = options.marks ? await addPrintMarks(bytes, options.marks) : bytes;
      await fs.writeFile(out, options.talk ? await layoutTalkPdf(marked, options.talk.layout, options.talk.notes) : marked);
      return { kind: "pdf", path: out };
    }
  }
  await fs.writeFile(htmlPath, html, "utf8");
  const lost = [options.marks ? MARKS_LOST : "", options.talk ? LAYOUT_LOST : ""].filter(Boolean);
  return { kind: "fallback", htmlPath, message: [message, ...lost].join(" "), chromiumFound: chromium !== undefined };
}
