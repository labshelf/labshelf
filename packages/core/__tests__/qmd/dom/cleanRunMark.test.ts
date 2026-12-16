/** @jest-environment jsdom */
import { createCleanRunMark } from "../../../src/qmd/dom/cleanRunMark";
import type { NotebookCell } from "../../../src/qmd/noteRuns";

const cell = (key: string, code: string, language = "python"): NotebookCell =>
  ({ key, itemId: "i", language, sectionKeys: [], code, run: async () => "ok", cancel: () => undefined, setQueue: () => undefined });

function setup(initial: NotebookCell[]) {
  const state = { cells: initial };
  const onProblem = jest.fn();
  const mark = createCleanRunMark({ cells: () => state.cells, onProblem, place: (el) => document.body.append(el) });
  document.body.replaceChildren();
  const edit = (): void => { document.body.dispatchEvent(new Event("input", { bubbles: true })); jest.advanceTimersByTime(300); };
  return { state, mark, onProblem, edit };
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

describe("the clean run mark", () => {
  it("counts the cells of a run that ended ok and goes stale when code changes", () => {
    const { state, mark, edit } = setup([cell("a", "1"), cell("b", "2")]);
    mark.begin();
    mark.end({ ran: 2, end: "ok" });
    expect(mark.el.textContent).toBe("Runs from scratch 2/2");
    edit();
    expect(mark.el.textContent).toBe("Runs from scratch 2/2");
    state.cells = [cell("a", "1"), cell("b", "3")];
    edit();
    expect(mark.el.textContent).toBe("Changed since the clean run");
  });

  it.each([
    ["reordered", [cell("b", "2"), cell("a", "1")]],
    ["removed", [cell("a", "1")]],
    ["moved to another language", [cell("a", "1"), cell("b", "2", "r")]],
  ])("goes stale when a cell is %s", (_name, next) => {
    const { state, mark, edit } = setup([cell("a", "1"), cell("b", "2")]);
    mark.begin();
    mark.end({ ran: 2, end: "ok" });
    state.cells = next;
    edit();
    expect(mark.el.classList.contains("is-stale")).toBe(true);
  });

  it("never vouches for code edited while it ran", () => {
    const { state, mark } = setup([cell("a", "1")]);
    mark.begin();
    state.cells = [cell("a", "2")];
    mark.end({ ran: 1, end: "ok" });
    expect(mark.el.classList.contains("is-stale")).toBe(true);
  });

  it("says where a failed run stopped and goes there on a click", () => {
    const { mark, onProblem } = setup([cell("a", "1"), cell("b", "2"), cell("c", "3")]);
    mark.begin();
    mark.end({ ran: 2, end: "error" });
    expect(mark.el.textContent).toBe("Stopped at cell 2 of 3");
    mark.el.click();
    expect(onProblem).toHaveBeenCalledTimes(1);
  });

  it("shows nothing for a cancelled run or a note without cells", () => {
    const some = setup([cell("a", "1")]);
    some.mark.begin();
    some.mark.end({ ran: 1, end: "cancelled" });
    expect(some.mark.el.isConnected).toBe(false);
    const none = setup([]);
    none.mark.begin();
    none.mark.end({ ran: 0, end: "ok" });
    expect(none.mark.el.isConnected).toBe(false);
  });
});
