/** @jest-environment jsdom */
// Inserting from the code bar of a LaTeX talk or poster: a new block is a sibling of the selected one and becomes the selection, a Figure
// slide asks the host for its image and gets a placeholder without one, and each insert leaves the cursor on its placeholder.
import { insertSourceBlock, insertSourceSlide, readSourceDeckBlocks, sourceDeckSpans, sourceDeckUnits } from "../../../../src/decks/index";
import { BEAMER, TIKZ, flush, mount, type MountOptions, type Rig } from "./workspaceHarness";

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** Picks `item` in the menu of the code bar's `label` button. */
async function choose(rig: Rig, label: string, item: string): Promise<void> {
  rig.root.querySelector<HTMLButtonElement>(`.dw-insert-group button[aria-label="${label}"]`)!.click();
  await flush();
  [...document.querySelectorAll<HTMLButtonElement>(".ls-menu .ls-menu-item")].find((entry) => entry.textContent?.includes(item))!.click();
  await flush();
}
const blockTitles = (text: string): string[][] => readSourceDeckBlocks("latex", "poster", text).map((column) => (column.children ?? []).map((block) => block.title ?? ""));
/** The span the code shows for the poster block at `path`. */
const blockSpan = (text: string, path: number[]): [number, number] => {
  const spans = sourceDeckSpans("latex", text, sourceDeckUnits("poster", readSourceDeckBlocks("latex", "poster", text)))!;
  return spans.units.find((unit) => unit.path.join() === path.join())!.range;
};

describe("Block → Text block on a poster (A5.2)", () => {
  const poster = (): Rig => mount("posters/demo/main.tex", TIKZ, { mode: "split" });

  it("adds a sibling after the selected block, selects it and shows its lines", async () => {
    const rig = poster();
    await flush();
    // The cursor inside the first block's body, as the code shows it.
    rig.moveCursor(TIKZ.indexOf("What the problem") + 5);
    await wait(200);
    await choose(rig, "Block", "Text block");
    expect(rig.applied).toHaveLength(1);
    expect(blockTitles(rig.text())).toEqual([["Introduction", "Title", "Method"], ["Results", "Conclusion"]]);
    expect(rig.text()).toContain("What the problem is and why it matters.\n  }\n  \\block{Title}{\n    Text of the block.\n  }\n  \\block{Method}{");
    expect(rig.focuses.at(-1)).toEqual(blockSpan(rig.text(), [0, 1]));
  });

  it("follows the selection into another column", async () => {
    const rig = poster();
    await flush();
    rig.moveCursor(TIKZ.indexOf("A figure goes here.") + 2);
    await wait(200);
    await choose(rig, "Block", "List block");
    expect(blockTitles(rig.text())).toEqual([["Introduction", "Method"], ["Results", "Title", "Conclusion"]]);
    expect(rig.focuses.at(-1)).toEqual(blockSpan(rig.text(), [1, 1]));
  });

  it("the change is insertSourceBlock's, whose cursor is on the placeholder body", async () => {
    const rig = poster();
    await flush();
    await choose(rig, "Block", "Text block");
    const change = insertSourceBlock("latex", TIKZ, TIKZ.indexOf("\\block{Introduction}"), "text");
    expect(rig.text()).toBe(change.text);
    expect(change.text.slice(change.cursor, change.cursor + 18)).toBe("Text of the block.");
  });
});

describe("New slide → Figure on a talk (A6.1)", () => {
  const talk = (options: MountOptions = {}): Rig => mount("talks/demo/main.tex", BEAMER, { mode: "split", ...options });
  const added = (rig: Rig): string => rig.text().slice(rig.text().indexOf("\\begin{frame}{Title}"), rig.text().indexOf("\\end{frame}", rig.text().indexOf("\\begin{frame}{Title}")));

  it("asks for the image first and writes the picked path", async () => {
    const pickImage = jest.fn(async () => "figures/plot.png");
    const rig = talk({ pickImage });
    await flush();
    await choose(rig, "New slide", "Figure");
    expect(pickImage).toHaveBeenCalledTimes(1);
    expect(added(rig)).toContain("\\includegraphics[width=0.8\\linewidth]{figures/plot.png}");
  });

  it("a cancelled pick still creates the slide, with the placeholder", async () => {
    const rig = talk({ pickImage: async () => undefined });
    await flush();
    await choose(rig, "New slide", "Figure");
    expect(rig.applied).toHaveLength(1);
    expect(added(rig)).toContain("\\centering Figure");
    expect(added(rig)).not.toContain("\\includegraphics");
  });

  it("without the port the slide gets the placeholder, and another layout never asks", async () => {
    const rig = talk();
    await flush();
    await choose(rig, "New slide", "Figure");
    expect(added(rig)).not.toContain("\\includegraphics");
    expect(rig.text()).toBe(insertSourceSlide("latex", BEAMER, rig.cursor(), "figure").text);
    const pickImage = jest.fn(async () => "a.png");
    const other = talk({ pickImage });
    await flush();
    await choose(other, "New slide", "Equation");
    expect(pickImage).not.toHaveBeenCalled();
    expect(other.applied).toHaveLength(1);
  });
});
