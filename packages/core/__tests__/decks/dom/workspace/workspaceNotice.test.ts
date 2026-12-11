/** @jest-environment jsdom */
// workspaceView.ts and stage.ts: a selected slide (talk) or block (poster) with no page in the preview says why, with the action that helps:
// not in the PDF yet, compiling, the last build failed, the build produced no page for it, or no page map at all.
import { readSourceDeckBlocks } from "../../../../src/decks/index";
import type { DeckPageMap } from "../../../../src/latex/index";
import { TIKZ, flush, mod, mount, press, slideRows, type Rig } from "./workspaceHarness";

const openPdfDeck = jest.fn();
jest.mock("../../../../src/decks/dom/pdfDeck", () => ({ ...jest.requireActual("../../../../src/decks/dom/pdfDeck"), openPdfDeck: (...args: unknown[]) => openPdfDeck(...args) }));

const MAIN = [
  "% labshelf: talk", "\\documentclass{beamer}", "\\begin{document}",
  "\\begin{frame}{One}", "First", "\\end{frame}",
  "\\begin{frame}{Two}", "Second", "\\end{frame}",
  "\\begin{frame}{Three}", "Third", "\\end{frame}",
  "\\end{document}", "",
].join("\n");
const TREE = readSourceDeckBlocks("latex", "talk", MAIN);
const frame = (at: number): DeckPageMap["pages"][number] => ({ file: "main.tex", line: TREE[at]!.line, kind: "frame" });
/** Every slide shipped a page. */
const ALL: DeckPageMap = { pages: [frame(0), frame(1), frame(2)], blocks: [] };
/** Slide Two shipped no page. */
const NO_TWO: DeckPageMap = { pages: [frame(0), frame(2)], blocks: [] };

beforeEach(() => {
  openPdfDeck.mockReset();
  openPdfDeck.mockImplementation(async () => ({ count: 3, labels: null, pageSize: () => ({ width: 480, height: 270 }), render: async () => undefined, textRuns: async () => [], destroy: () => undefined }));
});

/** Longer than the workspace's cursor debounce. */
const afterDebounce = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 200)); await flush(); };
const settle = async (): Promise<void> => { await flush(); await flush(); };
const notice = (rig: Rig): HTMLElement => rig.root.querySelector<HTMLElement>(".dw-stage-notice")!;
const noticeText = (rig: Rig): string => (notice(rig).hidden ? "" : notice(rig).querySelector("p")?.textContent ?? "");
const noticeButton = (rig: Rig, label: string): HTMLButtonElement =>
  [...notice(rig).querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === label)!;
const sheetHidden = (rig: Rig): boolean => rig.root.querySelector<HTMLElement>(".dw-sheet")!.hidden;

async function openTalk(pageMap?: DeckPageMap, mode: "split" | "grid" = "split"): Promise<Rig> {
  const rig = mount("talks/demo/main.tex", MAIN, { mode, pdf: true, ...(pageMap ? { pageMap } : {}) });
  await settle();
  return rig;
}

async function selectSlide(rig: Rig, at: number): Promise<void> {
  slideRows(rig)[at]!.click();
  await settle();
}

describe("a talk's selected slide with no page", () => {
  it("has no notice when its slide has a page", async () => {
    const rig = await openTalk(NO_TWO);
    await selectSlide(rig, 0);
    expect(noticeText(rig)).toBe("");
    expect(sheetHidden(rig)).toBe(false);
  });

  it("added since the last build: not in the PDF yet, with Build", async () => {
    // Grid selects slide One; its copy, selected after Mod+D, is new text the build has not seen.
    const rig = await openTalk(ALL, "grid");
    press(rig.root, "d", mod());
    await settle();
    rig.workspace.setMode("split");
    await settle();
    expect(slideRows(rig)).toHaveLength(4);
    expect(noticeText(rig)).toBe("This slide is not in the PDF yet.");
    expect(sheetHidden(rig)).toBe(true);
    const before = rig.calls.buildRun;
    noticeButton(rig, "Build").click();
    expect(rig.calls.buildRun).toBe(before + 1);
  });

  it("while a build runs: Compiling…", async () => {
    const rig = await openTalk(NO_TWO);
    await selectSlide(rig, 1);
    rig.emitBuild({ state: "building", errors: 0 });
    await settle();
    expect(noticeText(rig)).toBe("Compiling…");
    expect(notice(rig).querySelectorAll("button")).toHaveLength(0);
  });

  it("after a failed build: says so, with Show problems and Build again", async () => {
    const rig = await openTalk(NO_TWO);
    await selectSlide(rig, 1);
    rig.emitBuild({ state: "building", errors: 0 });
    rig.emitBuild({ state: "failed", errors: 1 });
    await settle();
    expect(noticeText(rig)).toBe("The last build failed, so this slide has no page yet.");
    noticeButton(rig, "Show problems").click();
    expect(rig.calls.showProblems).toBe(1);
    const before = rig.calls.buildRun;
    noticeButton(rig, "Build again").click();
    expect(rig.calls.buildRun).toBe(before + 1);
  });

  it("built but shipped no page: says so, with Show the slide's code; its strip card is marked not built", async () => {
    const rig = await openTalk(NO_TWO);
    await selectSlide(rig, 1);
    expect(noticeText(rig)).toBe("The build did not produce a page for this slide.");
    expect(sheetHidden(rig)).toBe(true);
    const card = rig.root.querySelector<HTMLElement>(`.dw-thumb[data-slide="1"]`)!;
    expect(card.dataset["built"]).toBe("false");
    expect(card.title).toContain("(not built yet)");
    rig.selects.length = 0;
    noticeButton(rig, "Show the slide's code").click();
    expect(rig.selects).toEqual([[TREE[1]!.range[0], TREE[1]!.range[1]]]);
  });

  it("with no page map at all: Build once with LabShelf, over the page", async () => {
    const rig = await openTalk();
    await selectSlide(rig, 1);
    expect(noticeText(rig)).toBe("Build once with LabShelf to link slides to pages.");
    expect(sheetHidden(rig)).toBe(false);
    const before = rig.calls.buildRun;
    noticeButton(rig, "Build").click();
    expect(rig.calls.buildRun).toBe(before + 1);
  });
});

describe("a poster's selected block with no box", () => {
  const BLOCKS = readSourceDeckBlocks("latex", "poster", TIKZ).filter((node) => node.kind === "column").map((column) => (column.children ?? []).filter((node) => node.kind === "block"));

  it("gets a small notice over the page that leaves the page in view", async () => {
    const map: DeckPageMap = { pages: [null], blocks: [{ file: "main.tex", line: BLOCKS[0]![0]!.line, page: 1, rect: { left: 100, top: 100, right: 400, bottom: 200 } }] };
    openPdfDeck.mockImplementation(async () => ({ count: 1, labels: null, pageSize: () => ({ width: 1000, height: 700 }), render: async () => undefined, textRuns: async () => [], destroy: () => undefined }));
    const rig = mount("posters/demo/main.tex", TIKZ, { pageMap: map, pdf: true });
    await settle();
    rig.moveCursor(BLOCKS[0]![0]!.range[0] + 1);
    await afterDebounce();
    expect(noticeText(rig)).toBe("");
    rig.moveCursor(BLOCKS[0]![1]!.range[0] + 1);
    await afterDebounce();
    expect(noticeText(rig)).toBe("The build did not produce a page for this block.");
    expect(notice(rig).dataset["placement"]).toBe("over");
    expect(sheetHidden(rig)).toBe(false);
  });
});
