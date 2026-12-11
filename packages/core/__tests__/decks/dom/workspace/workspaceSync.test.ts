/** @jest-environment jsdom */
// Spec 7.1: Split follows the selection both ways. In a talk the editor shows only the picked slide's lines (or the preamble's): a stage pick
// selects the slide the build's page map names for the shown page and puts the cursor at its start, a panel pick focuses the slide, an included file's slide
// is selected like any other (the code shows its include's line and a notice with Open file, and nothing opens by itself), the cursor moving
// selects the slide under it, and the workspace's own moves are not echoed back.
// A talk's Split and Code always follow the cursor (the Sync toggle only matters to posters); Code by File shows the whole file.
// Acceptance ids: 7.1a, 7.1b, 7.1c, A7.
// These tests run Typst decks, which are off in the product.
jest.mock("../../../../src/decks/typstDecks", () => ({ TYPST_DECKS_ENABLED: true }));
import { findSourceDeckPathAt, readSourceDeckBlocks, type SourceDeckNode } from "../../../../src/decks/index.js";
import type { DeckPageMap } from "../../../../src/latex/index";
import type { DeckWorkspaceMode } from "../../../../src/decks/dom/workspace/types";
import { button, flush, mount, press, selectedRows, type Rig } from "./workspaceHarness";

const openPdfDeck = jest.fn();
jest.mock("../../../../src/decks/dom/pdfDeck", () => ({ ...jest.requireActual("../../../../src/decks/dom/pdfDeck"), openPdfDeck: (...args: unknown[]) => openPdfDeck(...args) }));

const MAIN = [
  "% labshelf: talk", "\\documentclass{beamer}", "\\begin{document}",
  "\\begin{frame}{One}", "Hello", "\\end{frame}",
  "\\begin{frame}{Three}", "\\begin{block}{Inner}", "Text", "\\end{block}", "\\end{frame}",
  "\\input{part}",
  "\\end{document}", "",
].join("\n");
const PART = "\\begin{frame}{Two}\nMiddle\n\\end{frame}\n";
const PART_PATH = "talks/demo/part.tex";
const MAIN_TREE = readSourceDeckBlocks("latex", "talk", MAIN);
const ONE = MAIN_TREE[0]!;
const THREE = MAIN_TREE[1]!;

/** The build's page map: page 1 shows One, page 2 the included Two, page 3 Three. */
const PAGE_MAP: DeckPageMap = {
  pages: [{ file: "main.tex", line: ONE.line, kind: "frame" }, { file: "part.tex", line: 1, kind: "frame" }, { file: "main.tex", line: THREE.line, kind: "frame" }],
  blocks: [],
};

beforeEach(() => {
  openPdfDeck.mockReset();
  openPdfDeck.mockImplementation(async () => ({ count: 3, labels: null, pageSize: () => ({ width: 480, height: 270 }), render: async () => undefined, textRuns: async () => [], destroy: () => undefined }));
});

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** Longer than the workspace's cursor debounce. */
const afterDebounce = async (): Promise<void> => { await wait(200); await flush(); };

async function open(mode: DeckWorkspaceMode = "split", files = false): Promise<Rig> {
  const rig = mount("talks/demo/main.tex", MAIN, { mode, pageMap: PAGE_MAP, pdf: true, ...(files ? { files: { [PART_PATH]: PART } } : {}) });
  await flush();
  return rig;
}

/** A click on the page the stage shows. */
async function stageClick(rig: Rig): Promise<void> {
  rig.root.querySelector<HTMLElement>(".dw-sheet")!.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 10 }));
  await flush();
}

const selectedSlide = (rig: Rig): string => selectedRows(rig, "Slides").map((row) => row.textContent ?? "").join("|");
const slideRow = (rig: Rig, title: string): HTMLElement =>
  [...rig.root.querySelectorAll<HTMLElement>('[aria-label="Slides"] [role="treeitem"]')].find((row) => row.textContent?.includes(title))!;
const syncBox = (rig: Rig): HTMLInputElement => [...rig.root.querySelectorAll<HTMLElement>(".dw-check")].find((label) => label.textContent?.includes("Sync selection"))!.querySelector("input")!;
const crumb = (rig: Rig): string => rig.root.querySelector(".dw-props-crumb")?.textContent ?? "";
const offsetIn = (node: SourceDeckNode): number => node.range[0] + 1;

describe("7.1a stage and panel -> source", () => {
  it("7.1a Sync selection is checked by default", async () => {
    const rig = await open();
    expect(syncBox(rig).checked).toBe(true);
  });

  it("7.1a a stage pick of a main-file frame shows that frame and puts the cursor at its start", async () => {
    const rig = await open();
    slideRow(rig, "Three").click();
    await flush();
    rig.reveals.length = 0;
    await stageClick(rig);
    expect(rig.focuses.at(-1)).toEqual([ONE.range[1] + 1, MAIN.length]);
    expect(rig.reveals).toEqual([THREE.range[0]]);
    expect(rig.selects).toEqual([]);
    expect(selectedSlide(rig)).toContain("Three");
  });

  it("7.1a the Preamble row shows the lines up to \\begin{document} and selects no slide", async () => {
    const rig = await open();
    rig.root.querySelector<HTMLElement>(".dw-preamble")!.click();
    await flush();
    expect(rig.focuses.at(-1)).toEqual([0, MAIN.indexOf("\\begin{document}") + "\\begin{document}".length]);
    expect(selectedSlide(rig)).toBe("Preamble");
    expect(rig.root.querySelector(".dw-status")?.textContent).toContain("Preamble");
  });

  it("7.1a Code still focuses the slide; File shows the whole file and Slide focuses the slide again", async () => {
    const rig = await open();
    slideRow(rig, "One").click();
    await flush();
    rig.workspace.setMode("code");
    const slideSpan = rig.focuses.at(-1);
    expect(slideSpan).not.toBeNull();
    const group = (label: string): HTMLButtonElement => rig.root.querySelector<HTMLButtonElement>(`.dw-code-bar .dw-modes[aria-label="Code"] button[aria-label="${label}"]`)!;
    group("File").click();
    expect(rig.focuses.at(-1)).toBeNull();
    expect(group("File").getAttribute("aria-pressed")).toBe("true");
    expect(group("Slide").getAttribute("aria-pressed")).toBe("false");
    group("Slide").click();
    expect(rig.focuses.at(-1)).toEqual(slideSpan);
    expect(group("Slide").getAttribute("aria-pressed")).toBe("true");
  });

  it("7.1a a cursor inside a slide's element selects the slide, never the element", async () => {
    const typst = "// labshelf: talk\n== One\n\nHello\n\n== Two\n\nLast words\n";
    const tree = readSourceDeckBlocks("typst", "talk", typst);
    const rig = mount("talks/demo/main.typ", typst, { mode: "split" });
    await flush();
    const inner = typst.indexOf("Last words") + 2;
    expect(findSourceDeckPathAt(tree, inner, (node) => node.file === undefined).length).toBeGreaterThan(1);
    rig.moveCursor(inner);
    await afterDebounce();
    expect(selectedSlide(rig)).toContain("Two");
    // The slide itself is selected: its crumb has one level, a child's would have two.
    expect(crumb(rig)).not.toContain("›");
  });

  it("7.1a a pick in the structure panel focuses the editor on that frame without selecting its text", async () => {
    const rig = await open();
    slideRow(rig, "Three").click();
    await flush();
    expect(rig.focuses.at(-1)).toEqual([ONE.range[1] + 1, MAIN.length]);
    expect(rig.cursor()).toBe(THREE.range[0]);
    expect(rig.selects).toEqual([]);
  });

  it("7.1a a newer stage click wins over a cursor move still waiting for its debounce", async () => {
    const rig = await open();
    slideRow(rig, "Three").click();
    await flush();
    rig.moveCursor(offsetIn(ONE));
    await stageClick(rig);
    await afterDebounce();
    expect(selectedSlide(rig)).toContain("Three");
  });
});

describe("7.1b source -> stage", () => {
  it("7.1b moving the cursor into another frame selects it on the stage and in the panel after the debounce", async () => {
    const rig = await open();
    slideRow(rig, "One").click();
    await flush();
    rig.moveCursor(rig.cursor());
    await afterDebounce();
    rig.moveCursor(offsetIn(THREE));
    expect(selectedSlide(rig)).toContain("One");
    await afterDebounce();
    expect(selectedSlide(rig)).toContain("Three");
  });
});

describe("B15 a slide of an included file is selected inside the workspace", () => {
  const INCLUDE = MAIN.indexOf("\\input{part}");
  const INCLUDE_LINE: [number, number] = [INCLUDE, INCLUDE + "\\input{part}".length];
  const notice = (rig: Rig): HTMLElement => rig.root.querySelector<HTMLElement>(".dw-included-notice")!;
  const shownPage = (rig: Rig): string | undefined => rig.root.querySelector<HTMLElement>(".dw-canvas")!.dataset["page"];
  const gridCell = (rig: Rig, title: string): HTMLElement =>
    [...rig.root.querySelectorAll<HTMLElement>('.dw-slide-grid [role="option"]')].find((cell) => cell.textContent?.includes(title))!;

  it("B15.1 a strip pick highlights it, shows its page and the include's line in the code, and opens nothing", async () => {
    const rig = await open("split", true);
    slideRow(rig, "Two").click();
    await flush();
    expect(rig.opens).toEqual([]);
    expect(selectedSlide(rig)).toContain("Two");
    expect(shownPage(rig)).toBe("2");
    expect(rig.focuses.at(-1)).toEqual(INCLUDE_LINE);
    expect(rig.cursor()).toBe(INCLUDE);
  });

  it("B15.1 a click on its page selects it and opens nothing", async () => {
    const rig = await open("split", true);
    slideRow(rig, "Two").click();
    await flush();
    await stageClick(rig);
    expect(rig.opens).toEqual([]);
    expect(rig.selects).toEqual([]);
    expect(rig.reveals).toEqual([]);
    expect(selectedSlide(rig)).toContain("Two");
    expect(shownPage(rig)).toBe("2");
  });

  it("B15.1 a Grid click, an arrow key and opening its cell select it and open nothing", async () => {
    const rig = await open("grid", true);
    gridCell(rig, "Two").click();
    await flush();
    expect(gridCell(rig, "Two").getAttribute("aria-selected")).toBe("true");
    gridCell(rig, "One").click();
    press(gridCell(rig, "One"), "ArrowRight");
    await flush();
    expect(gridCell(rig, "Two").getAttribute("aria-selected")).toBe("true");
    press(gridCell(rig, "Two"), "Enter");
    await flush();
    expect(rig.workspace.mode()).toBe("split");
    expect(selectedSlide(rig)).toContain("Two");
    expect(shownPage(rig)).toBe("2");
    expect(rig.opens).toEqual([]);
  });

  it("B15.1 a cursor on the include's line keeps the included slide selected", async () => {
    const rig = await open("split", true);
    slideRow(rig, "Two").click();
    await flush();
    rig.moveCursor(INCLUDE + 3);
    await afterDebounce();
    expect(selectedSlide(rig)).toContain("Two");
  });

  it("B15.2 the code shows where the slide is, and only Open file opens it", async () => {
    const rig = await open("split", true);
    expect(notice(rig).hidden).toBe(true);
    slideRow(rig, "Two").click();
    await flush();
    expect(notice(rig).hidden).toBe(false);
    expect(notice(rig).textContent).toContain(`This slide is in ${PART_PATH}.`);
    const openFile = [...notice(rig).querySelectorAll("button")].find((action) => action.textContent === "Open file")!;
    expect(rig.opens).toEqual([]);
    openFile.click();
    expect(rig.opens).toEqual([[PART_PATH, 1]]);
    slideRow(rig, "One").click();
    await flush();
    expect(notice(rig).hidden).toBe(true);
    expect(rig.opens).toHaveLength(1);
  });

  it("B15.2 the Preamble hides the notice of the included slide it replaces in the code", async () => {
    const rig = await open("split", true);
    slideRow(rig, "Two").click();
    await flush();
    rig.root.querySelector<HTMLElement>(".dw-preamble")!.click();
    await flush();
    expect(notice(rig).hidden).toBe(true);
  });
});

describe("B17 Present starts on the selected slide's first page", () => {
  /** One ships pages 1 and 2 (an overlay), a section divider page 3, the included Two page 4, Three page 5. */
  const OVERLAYS: DeckPageMap = {
    pages: [
      { file: "main.tex", line: ONE.line, kind: "frame" }, { file: "main.tex", line: ONE.line, kind: "frame" }, { file: "main.tex", line: 3, kind: "section" },
      { file: "part.tex", line: 1, kind: "frame" }, { file: "main.tex", line: THREE.line, kind: "frame" },
    ],
    blocks: [],
  };
  const pdfOf = (count: number): void => {
    openPdfDeck.mockImplementation(async () => ({ count, labels: null, pageSize: () => ({ width: 480, height: 270 }), render: async () => undefined, textRuns: async () => [], destroy: () => undefined }));
  };
  async function openWith(pageMap: DeckPageMap | undefined, pages: number): Promise<Rig> {
    pdfOf(pages);
    const rig = mount("talks/demo/main.tex", MAIN, { mode: "split", pdf: true, files: { [PART_PATH]: PART }, ...(pageMap ? { pageMap } : {}) });
    await flush();
    return rig;
  }
  const present = (rig: Rig): number => { button(rig.root, "Present").click(); return rig.presents.at(-1)!; };

  it("B17.1 a slide starts on the page the map links it to", async () => {
    const rig = await openWith(OVERLAYS, 5);
    slideRow(rig, "Two").click();
    await flush();
    expect(present(rig)).toBe(4);
  });

  it("B17.1 a slide with overlay pages starts on the first of them", async () => {
    const rig = await openWith(OVERLAYS, 5);
    slideRow(rig, "Three").click();
    slideRow(rig, "One").click();
    await flush();
    expect(present(rig)).toBe(1);
    slideRow(rig, "Three").click();
    await flush();
    expect(present(rig)).toBe(5);
  });

  it("B17.1 a section divider starts on its page", async () => {
    const rig = await openWith(OVERLAYS, 5);
    rig.root.querySelector<HTMLElement>('[aria-label="Slides"] .dw-section-card')!.click();
    await flush();
    expect(present(rig)).toBe(3);
  });

  it("B17.1 the preamble starts on page 1", async () => {
    const rig = await openWith(OVERLAYS, 5);
    slideRow(rig, "Three").click();
    rig.root.querySelector<HTMLElement>(".dw-preamble")!.click();
    await flush();
    expect(present(rig)).toBe(1);
  });

  it("B17.1 without a map, a PDF with one page per slide starts on the slide's place", async () => {
    const rig = await openWith(undefined, 3);
    slideRow(rig, "Three").click();
    await flush();
    expect(present(rig)).toBe(2);
  });

  it("B17.1 without a map, a PDF with another page count starts on page 1", async () => {
    const rig = await openWith(undefined, 5);
    slideRow(rig, "Three").click();
    await flush();
    expect(present(rig)).toBe(1);
  });
});

describe("7.1c included files", () => {

  it("7.1c a cursor in the included file selects the slide under it, and never opens or selects back", async () => {
    const rig = await open("split", true);
    slideRow(rig, "One").click();
    await flush();
    const selects = rig.selects.length;
    expect(rig.fileCursor(PART_PATH, 2)).toBe(true);
    await flush();
    expect(selectedSlide(rig)).toContain("Two");
    expect(rig.opens).toEqual([]);
    expect(rig.selects).toHaveLength(selects);
    expect(rig.reveals).toEqual([]);
  });

  it("7.1c a cursor in another file, or outside any slide, selects nothing", async () => {
    const rig = await open("split", true);
    slideRow(rig, "One").click();
    await flush();
    rig.fileCursor("talks/demo/other.tex", 2);
    rig.fileCursor(PART_PATH, 40);
    await flush();
    expect(selectedSlide(rig)).toContain("One");
  });

  it("7.1c dispose stops listening to the file cursor", async () => {
    const rig = await open("split", true);
    expect(rig.fileCursorSubscribed()).toBe(true);
    rig.workspace.dispose();
    expect(rig.fileCursorSubscribed()).toBe(false);
  });
});
