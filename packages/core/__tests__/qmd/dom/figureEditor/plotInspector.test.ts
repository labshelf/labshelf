/** @jest-environment jsdom */
// Tests the functions mode's inspector: the expression field draws each valid keystroke on the stage and keeps the change on blur.
import { emptyFigure, type FigureModel } from "../../../../src/qmd/chart/index";
import { renderPlotInspector, type PlotInspectorActions } from "../../../../src/qmd/dom/figureEditor/plotInspector";
import { createWsInspector } from "../../../../src/ui/dom/index";

const model: FigureModel = { ...emptyFigure("plot", "0a1b2c3d"), fns: [{ kind: "y", expr: ["sin(x)"] }] };

function setup() {
  const inspector = createWsInspector();
  document.body.append(inspector.element);
  const actions: { [K in keyof PlotInspectorActions]: jest.Mock } = { change: jest.fn(), preview: jest.fn(), tab: jest.fn(), deselect: jest.fn(), newPanelFor: jest.fn() };
  renderPlotInspector(inspector, { model, selected: 0, tab: "function", loadMath: async () => { throw new Error("no math in tests"); } }, actions);
  const field = inspector.element.querySelector<HTMLInputElement>('input[aria-label="Expression 1"]')!;
  const type = (value: string): void => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
  return { actions, field, type };
}

afterEach(() => { document.body.replaceChildren(); });

describe("plot inspector expression field", () => {
  it("draws each valid keystroke without rebuilding the inspector, and keeps the last valid curve over an invalid draft", () => {
    const { actions, type } = setup();
    type("tan(x)");
    expect(actions.preview).toHaveBeenLastCalledWith(expect.objectContaining({ fns: [{ kind: "y", expr: ["tan(x)"] }] }));
    type("tan(");
    expect(actions.preview).toHaveBeenCalledTimes(1);
    expect(actions.change).not.toHaveBeenCalled();
  });

  it("keeps the change when the field commits", () => {
    const { actions, field, type } = setup();
    type("1/x");
    field.dispatchEvent(new Event("change"));
    expect(actions.change).toHaveBeenCalledWith(expect.objectContaining({ fns: [{ kind: "y", expr: ["1/x"] }] }));
  });
});
