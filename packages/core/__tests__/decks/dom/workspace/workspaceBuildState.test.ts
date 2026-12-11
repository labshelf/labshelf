/** @jest-environment jsdom */
// What a build brings to the LaTeX workspace beyond the page: the Overflow badge of a poster block whose page-map box leaves the page
// (B18), and the build a save runs (B20). The page is 1000 x 700 pt and the fit scale 1, as in workspacePoster.test.ts.
import { readSourceDeckBlocks } from "../../../../src/decks/index";
import type { DeckBuildState } from "../../../../src/decks/dom/workspace/types";
import type { DeckPageMap } from "../../../../src/latex/index";
import { TIKZ, flush, mod, mount, press, talk, type Rig } from "./workspaceHarness";

const openPdfDeck = jest.fn();
jest.mock("../../../../src/decks/dom/pdfDeck", () => ({ ...jest.requireActual("../../../../src/decks/dom/pdfDeck"), openPdfDeck: (...args: unknown[]) => openPdfDeck(...args) }));

const PATH = "posters/demo/main.tex";
const BLOCKS = readSourceDeckBlocks("latex", "poster", TIKZ).filter((node) => node.kind === "column").map((column) => (column.children ?? []).filter((node) => node.kind === "block"));
/** A build's map: the first column's blocks, the second one ending at `bottom` pt. */
const mapWith = (bottom: number): DeckPageMap => ({
  pages: [null],
  blocks: [
    { file: "main.tex", line: BLOCKS[0]![0]!.line, page: 1, rect: { left: 100, top: 100, right: 400, bottom: 200 } },
    { file: "main.tex", line: BLOCKS[0]![1]!.line, page: 1, rect: { left: 100, top: 250, right: 400, bottom } },
  ],
});
const built = (pageMap: DeckPageMap, overflow?: DeckBuildState["overflow"]): DeckBuildState => ({ state: "succeeded", errors: 0, pageMap, ...(overflow ? { overflow } : {}) });
const building: DeckBuildState = { state: "building", errors: 0 };

beforeEach(() => {
  openPdfDeck.mockReset();
  openPdfDeck.mockImplementation(async () => ({ count: 1, labels: null, pageSize: () => ({ width: 1000, height: 700 }), render: async () => undefined, textRuns: async () => [], destroy: () => undefined }));
  jest.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1032);
  jest.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(732);
});
afterEach(() => { jest.restoreAllMocks(); });

const settle = async (): Promise<void> => { await flush(); await flush(); await flush(); };
const badges = (rig: Rig): HTMLElement[] => [...rig.root.querySelectorAll<HTMLElement>(".dw-outline.is-overflow .dw-outline-label")];
const status = (rig: Rig): string => rig.root.querySelector(".dw-status")!.textContent ?? "";

async function openPoster(map: DeckPageMap): Promise<Rig> {
  const rig = mount(PATH, TIKZ, { pageMap: map, pdf: true });
  await settle();
  return rig;
}

describe("B18 a poster block that runs off the page", () => {
  it("gets the overflow outline and an Overflow badge after a build with no Overfull mark, and the status says so", async () => {
    const rig = await openPoster(mapWith(350));
    expect(rig.root.querySelectorAll(".dw-outline.is-overflow")).toHaveLength(0);
    expect(status(rig)).not.toContain("off the page");
    rig.emitBuild(building);
    rig.emitBuild(built(mapWith(2400)));
    await settle();
    const outlines = [...rig.root.querySelectorAll<HTMLElement>(".dw-outline.is-overflow")];
    expect(outlines).toHaveLength(1);
    // The outline stops at the page's bottom edge (700 pt at scale 1).
    expect([outlines[0]!.style.top, outlines[0]!.style.height]).toEqual(["250px", "450px"]);
    expect(badges(rig).map((badge) => [badge.textContent, badge.title])).toEqual([["Overflow", "This block runs off the page"]]);
    expect(status(rig)).toContain("1 block runs off the page");
  });

  it("is flagged as soon as the file opens with such a map", async () => {
    const rig = await openPoster(mapWith(2400));
    expect(badges(rig)).toHaveLength(1);
  });

  it("loses the badge when the next build places it on the page", async () => {
    const rig = await openPoster(mapWith(2400));
    rig.emitBuild(building);
    rig.emitBuild(built(mapWith(350)));
    await settle();
    expect(badges(rig)).toHaveLength(0);
    expect(status(rig)).not.toContain("off the page");
  });

  it("a block on the page with an Overfull mark keeps its own badge and is not said to run off the page", async () => {
    const rig = await openPoster(mapWith(350));
    rig.emitBuild(building);
    rig.emitBuild(built(mapWith(350), [{ file: PATH, line: BLOCKS[0]![0]!.line }]));
    await settle();
    expect(badges(rig).map((badge) => badge.title)).toEqual(["Content overflows this block"]);
    expect(status(rig)).not.toContain("off the page");
  });
});

describe("B20 a save builds", () => {
  it("Mod+S in the editor runs a build after a failed one, and not while one runs", async () => {
    const rig = talk();
    await flush();
    rig.emitBuild(building);
    rig.emitBuild({ state: "failed", errors: 1 });
    const before = rig.calls.buildRun;
    press(rig.editor, "s", mod());
    expect(rig.calls.buildRun).toBe(before + 1);
    rig.emitBuild(building);
    press(rig.editor, "s", mod());
    expect(rig.calls.buildRun).toBe(before + 1);
  });

  it("a plain s or another shortcut does not build", async () => {
    const rig = talk();
    await flush();
    const before = rig.calls.buildRun;
    press(rig.editor, "s");
    press(rig.editor, "s", mod({ shiftKey: true }));
    press(rig.editor, "z", mod());
    expect(rig.calls.buildRun).toBe(before);
  });
});
