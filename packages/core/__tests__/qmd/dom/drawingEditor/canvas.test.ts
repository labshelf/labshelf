/** @jest-environment jsdom */
import { createCanvas } from "../../../../src/qmd/dom/drawingEditor/canvas";
import { createEditorState } from "../../../../src/qmd/dom/drawingEditor/state";
import { emptyLayout, PX_PER_UNIT, type DrawingModel } from "../../../../src/drawing/index";

const PX = PX_PER_UNIT;
const model = { v: 1, points: [{ id: "p1", x: 0, y: 0, dot: true }], items: [] } as unknown as DrawingModel;
/** The drawing's own SVG covering x 0..w and y 0..h grid units (y up). */
const markup = (w: number, h: number): string => `<svg viewBox="0 ${-h * PX} ${w * PX} ${h * PX}"></svg>`;
const viewOf = (el: SVGSVGElement): number[] => (el.getAttribute("viewBox") ?? "").split(" ").map(Number);

describe("drawing canvas view", () => {
  const draw = (canvas: ReturnType<typeof createCanvas>, w: number, h: number): number[] => {
    canvas.render(createEditorState(model), emptyLayout(), markup(w, h), null, () => ({ width: 0, height: 0 }));
    return viewOf(canvas.el);
  };

  it("keeps the view while the drawing stays inside it, so objects stay under the cursor", () => {
    const canvas = createCanvas();
    const first = draw(canvas, 2, 2);
    expect(draw(canvas, 10, 3)).toEqual(first);
  });

  it("grows the view only when the drawing leaves it, keeping what was shown", () => {
    const canvas = createCanvas();
    const [x, y, w, h] = draw(canvas, 2, 2) as [number, number, number, number];
    const [x2, y2, w2, h2] = draw(canvas, 30, 3) as [number, number, number, number];
    // The attribute is rounded to 0.01 px.
    const e = 0.02;
    expect(x2 + w2).toBeGreaterThanOrEqual(30 * PX - e);
    expect(x2).toBeLessThanOrEqual(x + e);
    expect(y2).toBeLessThanOrEqual(y + e);
    expect(x2 + w2).toBeGreaterThanOrEqual(x + w - e);
    expect(y2 + h2).toBeGreaterThanOrEqual(y + h - e);
  });
});
