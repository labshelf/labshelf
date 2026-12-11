/** @jest-environment jsdom */
// Package P: a compiled poster's block bar on the page (move within and across columns, duplicate, delete, edit the title), its keys with the
// focus on the page, the stale outline until the next build, and the double-click that zooms to a block. The build's page map is faked as
// in workspacePoster.test.ts: block "c.b" sits at left 100 + 400c, top 100 + 150b, 300 x 100 pt, and the fit scale is 1, so a pointer at
// (x, y) is the page point (x, y). Acceptance ids: D1b.1, D1b.2, D1b.3, D1b.4, D5c.1.
import {
  deleteSourceDeckNode, duplicateSourceDeckNode, moveSourcePosterBlock, readSourceDeckBlocks, setSourceDeckProp, sourceDeckSpans, sourceDeckUnits,
  type SourceDeckNode,
} from "../../../../src/decks/index";
import type { DeckBuildState } from "../../../../src/decks/dom/workspace/types";
import type { DeckPageMap } from "../../../../src/latex/index";
import { TIKZ, button, flush, mod, mount, press, zoomLabel, type Rig } from "./workspaceHarness";

const openPdfDeck = jest.fn();
jest.mock("../../../../src/decks/dom/pdfDeck", () => ({ ...jest.requireActual("../../../../src/decks/dom/pdfDeck"), openPdfDeck: (...args: unknown[]) => openPdfDeck(...args) }));

const BEAMERPOSTER = [
  "% labshelf: poster", "\\documentclass{beamer}", "\\usepackage[size=a0]{beamerposter}", "\\begin{document}", "\\begin{frame}[t]", "\\begin{columns}[t]",
  "\\begin{column}{0.45\\textwidth}", "\\begin{block}{Introduction}", "Intro text.", "\\end{block}", "\\begin{block}{Method}", "Method text.", "More method.", "\\end{block}", "\\end{column}",
  "\\begin{column}{0.45\\textwidth}", "\\begin{block}{Results}", "Results text.", "\\end{block}", "\\begin{block}{Conclusion}", "Done.", "\\end{block}", "\\end{column}",
  "\\end{columns}", "\\end{frame}", "\\end{document}", "",
].join("\n");
const NO_COLUMNS = "% labshelf: poster\n\\documentclass{tikzposter}\n\\begin{document}\n\\maketitle\n\\block{One}{\n  Text.\n}\n\\block{Two}{\n  More.\n}\n\\end{document}\n";

const PATH = "posters/demo/main.tex";
const columnsOf = (text: string): SourceDeckNode[] => readSourceDeckBlocks("latex", "poster", text).filter((node) => node.kind === "column");
const blockOf = (text: string, column: number, index: number): SourceDeckNode => (columnsOf(text)[column]!.children ?? []).filter((node) => node.kind === "block")[index]!;

/** The page map of a build of `text`: every block of a column has its box on page 1. */
function pageMapFor(text: string): DeckPageMap {
  const blocks = columnsOf(text).flatMap((column, c) => (column.children ?? []).filter((node) => node.kind === "block").map((node, b) => (
    { file: "main.tex", line: node.line, page: 1, rect: { left: 100 + 400 * c, top: 100 + 150 * b, right: 400 + 400 * c, bottom: 200 + 150 * b } }
  )));
  return { pages: [null], blocks };
}

beforeEach(() => {
  openPdfDeck.mockReset();
  openPdfDeck.mockImplementation(async () => ({ count: 1, labels: null, pageSize: () => ({ width: 1000, height: 700 }), render: async () => undefined, textRuns: async () => [], destroy: () => undefined }));
  jest.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1032);
  jest.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(732);
});
afterEach(() => { jest.restoreAllMocks(); });

const settle = async (): Promise<void> => { await flush(); await flush(); await flush(); };
const built = (text: string): DeckBuildState => ({ state: "succeeded", errors: 0, pageMap: pageMapFor(text) });

async function open(text: string): Promise<Rig> {
  const rig = mount(PATH, text, { pageMap: pageMapFor(text), pdf: true });
  await settle();
  rig.emitBuild(built(text));
  await settle();
  return rig;
}

const sheet = (rig: Rig): HTMLElement => rig.root.querySelector<HTMLElement>(".dw-sheet")!;
const stageOf = (rig: Rig): HTMLElement => rig.root.querySelector<HTMLElement>(".dw-stage")!;
const bar = (rig: Rig): HTMLElement => rig.root.querySelector<HTMLElement>(".dw-block-bar")!;
const act = (rig: Rig, label: string): HTMLButtonElement => button(bar(rig), label);
const at = (type: string, rig: Rig, x: number, y: number): void => void sheet(rig).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }));
/** Picks block "c.b" by a click in the middle of its box. */
const pickBlock = async (rig: Rig, c: number, b: number): Promise<void> => { at("click", rig, 250 + 400 * c, 150 + 150 * b); await settle(); };
/** The "column.block" of the block whose lines the code shows now. */
function shownBlock(rig: Rig): string | undefined {
  const units = sourceDeckUnits("poster", readSourceDeckBlocks("latex", "poster", rig.text()));
  const spans = sourceDeckSpans("latex", rig.text(), units)!;
  const shown = rig.focuses.at(-1);
  return spans.units.find((unit) => shown && unit.range[0] === shown[0] && unit.range[1] === shown[1])?.path.join(".");
}
const LABELS = ["Move up", "Move down", "Move to the previous column", "Move to the next column", "Duplicate", "Delete"];
const disabled = (rig: Rig): string[] => LABELS.filter((label) => act(rig, label).disabled);

describe.each([["tikzposter", TIKZ], ["beamerposter", BEAMERPOSTER]])("the block bar of a %s poster", (_name, SOURCE) => {
  it("D1b.1 shows the six actions at the selected block's box, disabled where they cannot apply", async () => {
    const rig = await open(SOURCE);
    expect(bar(rig).hidden).toBe(false);
    expect(LABELS.map((label) => act(rig, label))).not.toContain(null);
    expect(bar(rig).style.left).toBe("100px");
    expect(bar(rig).style.top).toBe("100px");
    expect(disabled(rig)).toEqual(["Move up", "Move to the previous column"]);
    await pickBlock(rig, 1, 1);
    expect(bar(rig).style.left).toBe("500px");
    expect(disabled(rig)).toEqual(["Move down", "Move to the next column"]);
  });

  it("D1b.2 Move down and Move up write the block move as one edit and keep the block selected", async () => {
    const rig = await open(SOURCE);
    act(rig, "Move down").click();
    const down = moveSourcePosterBlock("latex", SOURCE, { column: 0, index: 0 }, { column: 0, index: 1 })!.text;
    expect(rig.applied).toEqual([down]);
    expect(shownBlock(rig)).toBe("0.1");
    act(rig, "Move up").click();
    expect(rig.applied).toEqual([down, SOURCE]);
    expect(shownBlock(rig)).toBe("0.0");
  });

  it("D1b.2 Move to the next and the previous column write the move to the same index and keep the block selected", async () => {
    const rig = await open(SOURCE);
    await pickBlock(rig, 0, 1);
    act(rig, "Move to the next column").click();
    const right = moveSourcePosterBlock("latex", SOURCE, { column: 0, index: 1 }, { column: 1, index: 1 })!.text;
    expect(rig.applied).toEqual([right]);
    expect(shownBlock(rig)).toBe("1.1");
    act(rig, "Move to the previous column").click();
    expect(rig.applied).toEqual([right, SOURCE]);
    expect(shownBlock(rig)).toBe("0.1");
  });

  it("D1b.2 Duplicate writes the copy after the block and selects the copy", async () => {
    const rig = await open(SOURCE);
    act(rig, "Duplicate").click();
    expect(rig.applied).toEqual([duplicateSourceDeckNode(SOURCE, blockOf(SOURCE, 0, 0)).text]);
    expect(shownBlock(rig)).toBe("0.1");
    // The copy has no box in the build the page shows: the bar stays where the block is, marked as behind.
    expect(bar(rig).hidden).toBe(false);
    expect(bar(rig).style.top).toBe("100px");
    expect(bar(rig).classList.contains("is-behind")).toBe(true);
  });

  it("D1b.2 Delete removes the block and selects its neighbour: the next one, or the previous at the column's end", async () => {
    const rig = await open(SOURCE);
    act(rig, "Delete").click();
    const first = deleteSourceDeckNode(SOURCE, blockOf(SOURCE, 0, 0)).text;
    expect(rig.applied).toEqual([first]);
    expect(shownBlock(rig)).toBe("0.0");
    await pickBlock(rig, 1, 1);
    act(rig, "Delete").click();
    expect(rig.applied).toEqual([first, deleteSourceDeckNode(first, blockOf(first, 1, 1)).text]);
    expect(shownBlock(rig)).toBe("1.0");
  });

  it("D1b.2 after a move the outline is stale at the block's old place until the next build, and a click there still picks the moved block", async () => {
    const rig = await open(SOURCE);
    act(rig, "Move down").click();
    const moved = rig.text();
    expect(rig.root.querySelectorAll(".dw-outline-selected")).toHaveLength(0);
    expect(rig.root.querySelector<HTMLElement>(".dw-outline-stale")!.style.top).toBe("100px");
    expect(bar(rig).classList.contains("is-behind")).toBe(true);
    // The page still shows the old build: the other block is where it was, and so is the moved one.
    await pickBlock(rig, 0, 1);
    expect(rig.reveals.at(-1)).toBe(blockOf(moved, 0, 0).range[0]);
    await pickBlock(rig, 0, 0);
    expect(rig.reveals.at(-1)).toBe(blockOf(moved, 0, 1).range[0]);
    rig.emitBuild({ state: "building", errors: 0 });
    rig.emitBuild(built(moved));
    await settle();
    expect(rig.root.querySelectorAll(".dw-outline-stale")).toHaveLength(0);
    expect(rig.root.querySelector<HTMLElement>(".dw-outline-selected")!.style.top).toBe("250px");
    expect(bar(rig).style.top).toBe("250px");
    expect(bar(rig).classList.contains("is-behind")).toBe(false);
  });

  it("D1b.3 the keys act with the focus on the page", async () => {
    const rig = await open(SOURCE);
    const down = moveSourcePosterBlock("latex", SOURCE, { column: 0, index: 0 }, { column: 0, index: 1 })!.text;
    expect(press(stageOf(rig), "ArrowDown", { altKey: true }).defaultPrevented).toBe(true);
    expect(rig.applied).toEqual([down]);
    press(stageOf(rig), "ArrowUp", { altKey: true });
    expect(rig.applied.at(-1)).toBe(SOURCE);
    press(stageOf(rig), "ArrowRight", { altKey: true });
    const right = moveSourcePosterBlock("latex", SOURCE, { column: 0, index: 0 }, { column: 1, index: 0 })!.text;
    expect(rig.applied.at(-1)).toBe(right);
    press(stageOf(rig), "ArrowLeft", { altKey: true });
    expect(rig.applied.at(-1)).toBe(SOURCE);
    press(stageOf(rig), "d", mod());
    const copied = duplicateSourceDeckNode(SOURCE, blockOf(SOURCE, 0, 0)).text;
    expect(rig.applied.at(-1)).toBe(copied);
    press(stageOf(rig), "Backspace");
    expect(rig.applied.at(-1)).toBe(deleteSourceDeckNode(copied, blockOf(copied, 0, 1)).text);
    expect(rig.applied).toHaveLength(6);
  });

  it("D1b.3 a key that cannot apply is taken and writes nothing; a click on the page gives the page the focus", async () => {
    const rig = await open(SOURCE);
    expect(press(stageOf(rig), "ArrowUp", { altKey: true }).defaultPrevented).toBe(true);
    expect(press(stageOf(rig), "ArrowLeft", { altKey: true }).defaultPrevented).toBe(true);
    expect(rig.applied).toEqual([]);
    await pickBlock(rig, 1, 0);
    expect(document.activeElement).toBe(stageOf(rig));
  });

  it("D1b.3 the keys do nothing with the focus in the code editor", async () => {
    const rig = await open(SOURCE);
    for (const [key, init] of [["ArrowDown", { altKey: true }], ["ArrowRight", { altKey: true }], ["d", mod()], ["Delete", {}], ["Backspace", {}]] as const) {
      expect(press(rig.editor, key, init).defaultPrevented).toBe(false);
    }
    expect(rig.applied).toEqual([]);
  });

  it("D1b.4 Edit title swaps the bar for a field that writes the block's title; Escape leaves it", async () => {
    const rig = await open(SOURCE);
    const input = bar(rig).querySelector<HTMLInputElement>("input.dw-block-title")!;
    expect(input.hidden).toBe(true);
    act(rig, "Edit title").click();
    expect(input.hidden).toBe(false);
    expect(input.value).toBe("Introduction");
    expect(act(rig, "Move down").hidden).toBe(true);
    input.value = "Background";
    press(input, "Escape");
    expect(input.hidden).toBe(true);
    expect(rig.applied).toEqual([]);
    act(rig, "Edit title").click();
    input.value = "Background";
    // Text keys in the field are not block keys.
    press(input, "Backspace");
    expect(rig.applied).toEqual([]);
    press(input, "Enter");
    expect(rig.applied).toEqual([setSourceDeckProp("latex", SOURCE, blockOf(SOURCE, 0, 0), "title", "Background")!.text]);
    expect(input.hidden).toBe(true);
    expect(act(rig, "Move down").hidden).toBe(false);
    expect(shownBlock(rig)).toBe("0.0");
  });

  it("D5c.1 a double-click on a block selects it and zooms to it; on empty page it fits the page", async () => {
    const rig = await open(SOURCE);
    const fit = zoomLabel(rig);
    at("dblclick", rig, 650, 300);
    await settle();
    expect(shownBlock(rig)).toBe("1.1");
    expect(rig.reveals.at(-1)).toBe(blockOf(SOURCE, 1, 1).range[0]);
    expect(zoomLabel(rig)).not.toBe(fit);
    expect(button(rig.root, "Fit").getAttribute("aria-pressed")).not.toBe("true");
    at("dblclick", rig, 5, 5);
    await settle();
    expect(zoomLabel(rig)).toBe(fit);
    expect(shownBlock(rig)).toBe("1.1");
  });
});

describe("the block bar without a block to act on", () => {
  it("D1b.1 a poster whose blocks are in one column moves them up and down only", async () => {
    const rig = await open(NO_COLUMNS);
    expect(disabled(rig)).toEqual(["Move up", "Move to the previous column", "Move to the next column"]);
    expect(press(stageOf(rig), "ArrowRight", { altKey: true }).defaultPrevented).toBe(true);
    expect(rig.applied).toEqual([]);
    act(rig, "Move down").click();
    expect(rig.applied).toHaveLength(1);
    expect(shownBlock(rig)).toBe("0.1");
  });

  it("D1b.2 deleting a column's only block selects the nearest column's last block", async () => {
    const rig = await open(TIKZ);
    act(rig, "Delete").click();
    act(rig, "Delete").click();
    expect(rig.applied).toHaveLength(2);
    expect(shownBlock(rig)).toBe("1.1");
  });
});
