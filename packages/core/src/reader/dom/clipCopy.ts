// What the reader puts on the clipboard: a text-layer selection as a quote with its citation, and an equation as MathML with its TeX.
import { equationFlavours, quoteFlavours, writeClipFlavours, type ClipBox, type ClipPaper } from "../../clipboard/index.js";
import { copyFlavoursNow } from "../../clipboard/dom/copyNow.js";
import { normalizePdfText } from "../../text/index.js";
import type { ReaderStartupParams } from "../protocol/messages.js";
import { deriveBoxInPage, derivePageFrame } from "./pageHighlights.js";
import type { EquationCopyMeta } from "./equationPopover.js";
import type { ReaderContext } from "./readerSession.js";

/** @returns the paper as a clip carries it, or undefined for a build preview or a paper without a cite key. */
function deriveClipPaper(boot: ReaderStartupParams): ClipPaper | undefined {
  if (boot.preview || !boot.citeKey) { return undefined; }
  return {
    id: boot.paperId,
    citeKey: boot.citeKey,
    title: boot.paperTitle,
    authors: boot.paperAuthors ?? [],
    ...(boot.paperYear !== undefined ? { year: boot.paperYear } : {}),
    ...(boot.paperDoi ? { doi: boot.paperDoi } : {}),
  };
}

const elementOf = (node: Node): Element | null => (node instanceof Element ? node : node.parentElement);
const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;

/** @returns the selection's bounding box in its page's 0..1 frame; undefined when it spans pages or the page has no size. */
function deriveSelectionBox(range: Range, page: HTMLElement): ClipBox | undefined {
  if (elementOf(range.endContainer)?.closest(".page") !== page) { return undefined; }
  const frame = derivePageFrame(page);
  const box = frame && deriveBoxInPage(range.getBoundingClientRect(), frame);
  return box ? { x: round4(box.x), y: round4(box.y), w: round4(box.width), h: round4(box.height) } : undefined;
}

/** A longer selection (select-all, several pages) is not a quote: a payload that size would swamp the destination, so it is copied as prose alone. */
const MAX_QUOTE_CHARS = 2000;

/**
 * Copying a selection of the pages' text layer puts it on the clipboard as prose, with the PDF's line breaks and hyphenation undone;
 * for a paper with a cite key it also carries the quote with its page and box, and an html form with the citation.
 */
export function bindReaderCopy(ctx: ReaderContext): void {
  const { container } = ctx;
  const paper = deriveClipPaper(ctx.boot);
  // INVARIANT: bound in the capture phase. pdf.js binds a copy listener on every text layer div that sets text/plain and stops the event
  // (TextLayerBuilder, pdf_viewer.mjs), so a bubble listener on the document never hears a copy of the text layer.
  container.ownerDocument.addEventListener("copy", (event) => {
    const selection = container.ownerDocument.getSelection();
    const anchor = selection?.anchorNode;
    const start = anchor instanceof Element ? anchor : anchor?.parentElement;
    if (!selection || selection.isCollapsed || !event.clipboardData || !start?.closest(".textLayer") || !container.contains(start)) { return; }
    const text = normalizePdfText(selection.toString());
    const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : undefined;
    const startPage = elementOf(range?.startContainer ?? start)?.closest<HTMLElement>(".page");
    const pageNumber = Number(startPage?.dataset["pageNumber"]) || undefined;
    if (paper && text && text.length <= MAX_QUOTE_CHARS) {
      const box = range && startPage ? deriveSelectionBox(range, startPage) : undefined;
      writeClipFlavours(event.clipboardData, quoteFlavours({
        kind: "quote", paper, text,
        ...(pageNumber !== undefined ? { page: pageNumber } : {}),
        ...(box ? { box } : {}),
      }));
    } else {
      event.clipboardData.setData("text/plain", text);
    }
    event.preventDefault();
    // The text layer's own pdf.js handler would overwrite text/plain with the raw selection if the event reached it.
    event.stopPropagation();
  }, true);
}

/** Starts the MathML of `tex` loading, so a later copy, which must run inside the click, has it ready. */
export function createEquationMathml(loadMath: () => Promise<{ texToMathml: (tex: string, display: boolean) => string }>): { prepare: (tex: string) => void; get: (tex: string) => string | undefined } {
  const ready = new Map<string, string | undefined>();
  return {
    prepare: (tex) => {
      if (ready.has(tex)) { return; }
      ready.set(tex, undefined);
      loadMath().then((math) => { ready.set(tex, math.texToMathml(tex, true)); }, () => undefined).catch(() => undefined);
    },
    get: (tex) => ready.get(tex),
  };
}

/**
 * Copies an equation as its payload, MathML and TeX from the click that asked for it.
 * @returns whether the flavours were written; false leaves the clipboard for the host's text write.
 */
export function copyEquationClip(ctx: ReaderContext, tex: string, meta: EquationCopyMeta | undefined, mathml: string | undefined): boolean {
  const paper = deriveClipPaper(ctx.boot);
  const flavours = equationFlavours({
    kind: "equation", tex,
    ...(meta?.label ? { label: meta.label } : {}),
    ...(paper ? { paper } : {}),
    ...(meta?.page !== undefined ? { page: meta.page } : {}),
  }, mathml);
  return copyFlavoursNow(ctx.container.ownerDocument, flavours);
}
