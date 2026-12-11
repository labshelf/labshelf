/** @jest-environment jsdom */
// The build's line marks on a CodeMirror view: a tinted line and a gutter marker per problem line, moved by edits, replaced by the next list.
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { deckFocus } from "../../../src/writing/dom/sourceEditor/deckFocus";
import { readDeckProblemMarks, setDeckProblemMarks } from "../../../src/writing/dom/sourceEditor/deckProblemMarks";
import { createDeckEditing } from "../../../src/writing/dom/sourceEditor/deckTools";

const DOC = ["one", "two", "three", "four"].join("\n");
const mount = (extensions = [deckFocus]): EditorView => new EditorView({ parent: document.body, state: EditorState.create({ doc: DOC, extensions }) });
const tinted = (view: EditorView): Array<[string, string]> => [...view.dom.querySelectorAll<HTMLElement>(".cm-deck-problem-line")].map((line) => [line.textContent ?? "", line.dataset["problem"] ?? ""]);

describe("deckProblemMarks", () => {
  it("marks each problem line through the deck editing, error and warning apart, with the message as the marker's tooltip", () => {
    const view = mount();
    createDeckEditing(view).marks!([{ line: 2, severity: "error", message: "Undefined control sequence." }, { line: 4, severity: "warning", message: "Overfull box" }]);
    expect(tinted(view)).toEqual([["two", "error"], ["four", "warning"]]);
    const markers = [...view.dom.querySelectorAll<HTMLElement>(".cm-deck-problems .cm-deck-problem-mark")];
    expect(markers.map((mark) => [mark.className.includes("cm-deck-problem-error"), mark.title])).toEqual([[true, "Error: Undefined control sequence."], [false, "Warning: Overfull box"]]);
    // Not by colour alone: the two markers read differently.
    expect(markers[0]!.textContent).not.toBe(markers[1]!.textContent);
  });

  it("puts one mark on a line with several problems: the error wins and the tooltip lists them all", () => {
    const view = mount();
    setDeckProblemMarks(view, [{ line: 3, severity: "warning", message: "w" }, { line: 3, severity: "error", message: "e" }, { line: 99, severity: "error", message: "beyond the file" }]);
    expect(readDeckProblemMarks(view.state)).toEqual([{ line: 3, severity: "error", message: "Warning: w\nError: e" }]);
  });

  it("moves the marks with the edits made after the build", () => {
    const view = mount();
    setDeckProblemMarks(view, [{ line: 3, severity: "error", message: "e" }]);
    view.dispatch({ changes: { from: 0, insert: "zero\nhalf\n" } });
    expect(readDeckProblemMarks(view.state).map((mark) => mark.line)).toEqual([5]);
    expect(tinted(view)).toEqual([["three", "error"]]);
  });

  it("replaces the marks with the next build's list and clears them with an empty one", () => {
    const view = mount();
    setDeckProblemMarks(view, [{ line: 1, severity: "error", message: "e" }]);
    setDeckProblemMarks(view, [{ line: 2, severity: "warning", message: "w" }]);
    expect(tinted(view)).toEqual([["two", "warning"]]);
    setDeckProblemMarks(view, []);
    expect(tinted(view)).toEqual([]);
    expect(view.dom.querySelectorAll(".cm-deck-problem-mark")).toHaveLength(0);
  });

  it("ignores the call on an editor without the extension", () => {
    const view = mount([]);
    expect(() => setDeckProblemMarks(view, [{ line: 1, severity: "error", message: "e" }])).not.toThrow();
    expect(readDeckProblemMarks(view.state)).toEqual([]);
  });
});
