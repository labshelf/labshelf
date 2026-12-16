import { assignCellNames, findCellFences, findOutputs, splitLines } from "../../../src/qmd/item";
import { writeCellOutput } from "../../../src/qmd/compute";

const cell = (code: string, label?: string): string => `\`\`\`{python}\n${label ? `#| label: ${label}\n` : ""}${code}\n\`\`\`\n`;

describe("naming cells without a label", () => {
  it("never gives a cell the label of another", () => {
    expect(assignCellNames([undefined, "cell-1", undefined])).toEqual(["cell-2", "cell-1", "cell-3"]);
    expect(assignCellNames([undefined, undefined, undefined])).toEqual(["cell-1", "cell-2", "cell-3"]);
    expect(assignCellNames([undefined, undefined, "cell-1", "cell-2"])).toEqual(["cell-3", "cell-4", "cell-1", "cell-2"]);
    expect(assignCellNames(["", "cell-1"])).toEqual(["cell-2", "cell-1"]);
  });

  it("writes the result of a cell inserted above a labelled one into the inserted cell", async () => {
    const body = `${cell("new")}\n${cell("old", "cell-1")}`;
    const name = findCellFences(splitLines(body))[0]!.name;
    const written = await writeCellOutput(body, name, { status: "ok", language: "python", text: "NEW", durationMs: 1 }, { ran: "2026-01-01T00:00:00.000Z" });
    expect(written.indexOf("NEW")).toBeLessThan(written.indexOf("old"));
    expect(findOutputs(written).map((output) => output.cell)).toEqual([name]);
    const labels = findCellFences(splitLines(written)).map((fence) => fence.label);
    expect(new Set(labels).size).toBe(2);
  });
});
