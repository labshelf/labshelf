/** @jest-environment jsdom */
// R1.1: the strip and the status bar number a built talk's slides as Beamer's footer does, and the presenter and preview read the same
// numbers off the same page map (readTalkPages).
import { readSourceDeckBlocks, readTalkPages, talkPageLabel } from "../../../../src/decks/index.js";
import type { DeckPageMap } from "../../../../src/latex/index";
import { flush, mount, statusLeft, type Rig } from "./workspaceHarness";

const openPdfDeck = jest.fn();
jest.mock("../../../../src/decks/dom/pdfDeck", () => ({ ...jest.requireActual("../../../../src/decks/dom/pdfDeck"), openPdfDeck: (...args: unknown[]) => openPdfDeck(...args) }));

const PATH = "talks/demo/main.tex";
const MAIN = [
  "% labshelf: talk", "\\documentclass{beamer}", "\\usepackage{appendixnumberbeamer}", "\\begin{document}",
  "\\begin{frame}{One}", "\\pause", "\\end{frame}",
  "\\begin{frame}[noframenumbering]{Two}", "\\end{frame}",
  "\\appendix",
  "\\begin{frame}{Three}", "\\end{frame}",
  "\\begin{frame}{Four}", "\\end{frame}",
  "\\end{document}", "",
].join("\n");
const TREE = readSourceDeckBlocks("latex", "talk", MAIN);
const frame = (index: number) => ({ file: "main.tex", line: TREE[index]!.line, kind: "frame" as const });
/** One over two pages, the unnumbered Two, then Three and Four after the appendix restart. */
const PAGE_MAP: DeckPageMap = { pages: [frame(0), frame(0), frame(1), frame(2), frame(3)], blocks: [] };

beforeEach(() => {
  openPdfDeck.mockReset();
  openPdfDeck.mockImplementation(async () => ({ count: 5, labels: null, pageSize: () => ({ width: 480, height: 270 }), render: async () => undefined, textRuns: async () => [], destroy: () => undefined }));
});

async function open(): Promise<Rig> {
  const rig = mount(PATH, MAIN, { mode: "split", pageMap: PAGE_MAP, pdf: true });
  await flush();
  return rig;
}

const stripNumbers = (rig: Rig): string[] => [...rig.root.querySelectorAll('[aria-label="Slides"] .dw-thumb-number')].map((el) => el.textContent ?? "");

describe("one slide numbering with a page map", () => {
  it("numbers the strip as Beamer's footer: no number for noframenumbering, a fresh count after the appendix", async () => {
    const rig = await open();
    expect(stripNumbers(rig)).toEqual(["1", "–", "1", "2"]);
  });

  it("says the selected slide's frame number and its part's total in the status bar", async () => {
    const rig = await open();
    expect(statusLeft(rig)).toMatch(/^Slide 1 of 1/);
    rig.root.querySelector<HTMLElement>('[aria-label="Slides"] .dw-thumb[data-slide="3"]')!.click();
    await flush();
    expect(statusLeft(rig)).toMatch(/^Slide 2 of 2/);
    rig.root.querySelector<HTMLElement>('[aria-label="Slides"] .dw-thumb[data-slide="1"]')!.click();
    await flush();
    expect(statusLeft(rig)).toMatch(/^Unnumbered slide · 1 in all/);
  });

  it("gives the presenter and preview the same numbers for the pages of the same map", () => {
    const pages = readTalkPages(PAGE_MAP, PATH, MAIN)!;
    expect([0, 1, 2, 3, 4].map((page) => talkPageLabel(page, 5, pages))).toEqual([
      "Slide 1 of 1 · page 1 of 5", "Slide 1 of 1 · page 2 of 5", "Unnumbered slide · 1 in all · page 3 of 5", "Slide 1 of 2 · page 4 of 5", "Slide 2 of 2 · page 5 of 5",
    ]);
  });
});
