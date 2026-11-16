// Pins where a source's notes live (one notes/<source>.qmd per LaTeX or Typst file), how the Files tree nests them under the source,
// and that the Notes panel's requests only reach note files under notes/.
import { isNotedSource, sourceNotePath, sourceOfNotePath } from "../../src/qmd/sourceNotes";
import { nestSourceNotes } from "../../src/writing/sourceNoteTree";
import { parseSourceEditorOutbound } from "../../src/writing/protocol";
import type { SidebarTreeNode } from "../../src/libraryUi/folderModel";

const file = (key: string): SidebarTreeNode => ({ key, label: key.split("/").pop() ?? key, clickable: true });
const folder = (key: string, children: SidebarTreeNode[]): SidebarTreeNode => ({ key, label: key.split("/").pop() ?? key, children, open: false });

describe("source note paths", () => {
  test("a source's notes keep its folders and extension under notes/", () => {
    expect(sourceNotePath("introducao.tex")).toBe("notes/introducao.tex.qmd");
    expect(sourceNotePath("chapters/intro.typ")).toBe("notes/chapters/intro.typ.qmd");
  });

  test("a note file names its source, and a note of its own names none", () => {
    expect(sourceOfNotePath("notes/chapters/intro.tex.qmd")).toBe("chapters/intro.tex");
    expect(sourceOfNotePath("notes/ideas.qmd")).toBeUndefined();
    expect(sourceOfNotePath("other/intro.tex.qmd")).toBeUndefined();
  });

  test("only LaTeX and Typst sources outside notes/ carry notes", () => {
    expect(isNotedSource("main.tex")).toBe(true);
    expect(isNotedSource("paper.typ")).toBe(true);
    expect(isNotedSource("refs.bib")).toBe(false);
    expect(isNotedSource("notes/odd.tex")).toBe(false);
  });
});

describe("nestSourceNotes", () => {
  test("moves a source's note file under the source, which keeps its click, and drops a notes folder left empty", () => {
    const tree = [folder("notes", [file("notes/introducao.tex.qmd")]), file("introducao.tex"), file("refs.bib")];
    const nested = nestSourceNotes(tree);
    expect(nested.map((node) => node.key)).toEqual(["introducao.tex", "refs.bib"]);
    const source = nested[0]!;
    expect(source.clickable).toBe(true);
    expect(source.open).toBe(false);
    expect(source.children?.map((child) => child.key)).toEqual(["notes/introducao.tex.qmd"]);
  });

  test("keeps notes of their own and note files whose source is gone in notes/", () => {
    const tree = [folder("notes", [file("notes/ideas.qmd"), file("notes/gone.tex.qmd"), folder("notes/chapters", [file("notes/chapters/a.tex.qmd")])]), folder("chapters", [file("chapters/a.tex")])];
    const nested = nestSourceNotes(tree);
    expect(nested[0]?.children?.map((node) => node.key)).toEqual(["notes/ideas.qmd", "notes/gone.tex.qmd"]);
    expect(nested[1]?.children?.[0]?.children?.map((node) => node.key)).toEqual(["notes/chapters/a.tex.qmd"]);
  });
});

describe("Notes panel requests", () => {
  const request = (method: string, params: Record<string, unknown>) => parseSourceEditorOutbound({ type: "request", id: 1, method, params });

  test("writes to a note file under notes/ parse", () => {
    expect(request("sourceNotesAdd", { path: "notes/intro.tex.qmd", body: "" })).toEqual({ type: "request", id: 1, method: "sourceNotesAdd", params: { path: "notes/intro.tex.qmd", body: "" } });
    expect(request("sourceNotesEdit", { path: "notes/a/b.typ.qmd", id: "n-1", body: "x" })).toBeDefined();
    expect(request("sourceNotesList", {})).toBeDefined();
  });

  test("the project's comments.qmd can be written, since its threads are notes in the panel", () => {
    expect(request("sourceNotesEdit", { path: ".labshelf/comments.qmd", id: "n-1", body: "x" })).toBeDefined();
    expect(request("sourceNotesEdit", { path: ".labshelf/state.json", id: "n-1", body: "x" })).toBeUndefined();
  });

  test("a path outside notes/ or climbing out of it is rejected", () => {
    expect(request("sourceNotesAdd", { path: "main.tex", body: "" })).toBeUndefined();
    expect(request("sourceNotesRemove", { path: "notes/../main.qmd", id: "n-1" })).toBeUndefined();
  });
});
