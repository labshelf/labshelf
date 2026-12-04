/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Tests the LabShelf editor's text updates: a finished block (Insert Code's listing) is placed like the editor's own block inserts.
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createSourceUpdates } from "../../../../src/writing/dom/sourceEditor/formatting";

function viewAt(doc: string, cursor: number): EditorView {
  return new EditorView({ state: EditorState.create({ doc, selection: { anchor: cursor } }), parent: document.body });
}

describe("createSourceUpdates", () => {
  describe("insertBlock", () => {
    const listing = "\\begin{lstlisting}\nx = 1\n\\end{lstlisting}";
    const doc = `\\documentclass{article}\n\\begin{document}\nText.\n${listing}\nMore.\n\\end{document}\n`;

    // G45 I10: Insert Code with the caret in a listing wrote the new listing inside it.
    it("puts a block asked for inside a listing just after \\end{lstlisting}", () => {
      const view = viewAt(doc, doc.indexOf("x = 1") + 5);
      createSourceUpdates(view, "latex").insertBlock("\\begin{lstlisting}\ny = 2\n\\end{lstlisting}");
      const text = view.state.doc.toString();
      expect(text).toContain(`${listing}\n\\begin{lstlisting}\ny = 2\n\\end{lstlisting}\nMore.`);
      expect(text.indexOf("y = 2")).toBeGreaterThan(text.indexOf("x = 1\n\\end{lstlisting}"));
      view.destroy();
    });

    it("puts a block at a caret in running text on lines of its own", () => {
      const view = viewAt(doc, doc.indexOf("Text.") + 4);
      createSourceUpdates(view, "latex").insertBlock("BLOCK");
      expect(view.state.doc.toString()).toContain("Text\nBLOCK\n.");
      view.destroy();
    });
  });
});
