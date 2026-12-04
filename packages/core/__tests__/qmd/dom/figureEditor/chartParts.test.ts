// Tests figureCode: the pgfplots picture of a figure with one chart to draw, or the reason it has none.
import { emptyFigure, emptyLayout } from "../../../../src/qmd/chart/figureModel";
import { figureCode } from "../../../../src/qmd/dom/figureEditor/chartParts";

const plot = { ...emptyFigure("plot", "0a1b2c3d"), fns: [{ kind: "y" as const, expr: ["sin(x)"] }] };

describe("figureCode", () => {
  it("writes the picture of a new plot with one function on its one 2D panel", () => {
    expect(figureCode(plot, null)).toMatch(/^\\begin\{tikzpicture\}[\s\S]*\\addplot/);
  });

  it("names the cause when there is no picture instead of always blaming several panels", () => {
    expect(figureCode({ ...plot, fns: [] }, null)).toMatch(/^% No pgfplots picture: the figure has no visible function\./);
    expect(figureCode({ ...plot, panels: [...plot.panels!, { dims: 2, layout: emptyLayout(2) }] }, null)).toMatch(/^% No pgfplots picture: a figure of several panels/);
    const pie = { ...emptyFigure("data", "1a2b3c4d"), traces: [{ type: "pie" as const, x: "A", y: "B" }] };
    expect(figureCode(pie, { cols: [{ name: "k", values: ["a"] }, { name: "n", values: [1] }] })).toMatch(/^% No pgfplots picture: a pie series has no pgfplots form; use Line, Scatter, Area or Bar\./);
  });
});
