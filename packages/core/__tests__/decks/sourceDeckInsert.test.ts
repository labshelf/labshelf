// Tests the workspace's whole-node edits (insert, move, duplicate, delete), the tree lookups that keep a selection and the slide layouts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  deleteSourceDeckNode, duplicateSourceDeckNode, findSourceDeckNode, findSourceDeckPathAt, findSourceDeckPathAtLine, insertSourceElement, insertSourceSlide,
  moveSourceDeckNode, readSourceDeckBlocks, readSourceSlideLayout, restoreSourceDeckPath, setSourceSlideLayout, sourceDeckBreadcrumb,
} from "../../src/decks/index.js";

const fixture = (name: string): string => readFileSync(join(__dirname, "fixtures", name), "utf8");
const titles = (text: string): string[] => readSourceDeckBlocks("latex", "poster", text).flatMap((column) => (column.children ?? []).map((block) => block.title ?? ""));

describe("whole-node edits on a tikzposter", () => {
  const text = fixture("a1-tikz.tex");
  const tree = readSourceDeckBlocks("latex", "poster", text);

  it("moves a block down and up within its column", () => {
    const down = moveSourceDeckNode(text, tree[0]!.children!, 0, 1)!;
    expect(titles(down.text)).toEqual(["Method", "Introduction", "Results", "Conclusion"]);
    expect(moveSourceDeckNode(text, tree[0]!.children!, 0, -1)).toBeNull();
  });

  it("duplicates and deletes a block with its whole lines", () => {
    const copy = duplicateSourceDeckNode(text, tree[1]!.children![0]!);
    expect(titles(copy.text)).toEqual(["Introduction", "Method", "Results", "Results", "Conclusion"]);
    const gone = deleteSourceDeckNode(text, tree[0]!.children![1]!);
    expect(titles(gone.text)).toEqual(["Introduction", "Results", "Conclusion"]);
    expect(gone.text).not.toMatch(/\n[ \t]+\n[ \t]*\n/);
  });

  it.each(["text", "figure", "equation", "table", "list"] as const)("inserts a %s at the end of a block, and the tree reads it", (kind) => {
    const block = tree[1]!.children![0]!;
    const change = insertSourceElement("latex", text, block, kind, "figures/plot.png")!;
    const after = readSourceDeckBlocks("latex", "poster", change.text);
    const children = after[1]!.children![0]!.children!;
    expect(children.length).toBe(block.children!.length + 1);
    expect(children.at(-1)!.kind).toBe(kind);
    expect(titles(change.text)).toEqual(titles(text));
  });

  it("finds paths by offset and line, restores them and names them", () => {
    const results = tree[1]!.children![0]!;
    expect(findSourceDeckPathAt(tree, results.range[0] + 3, (n) => n.kind === "block")).toEqual([1, 0]);
    expect(findSourceDeckPathAtLine(tree, results.line)).toEqual([1, 0]);
    expect(sourceDeckBreadcrumb(tree, "poster", [1, 0])).toEqual(["Poster", "Column 2", "Results"]);
    const moved = readSourceDeckBlocks("latex", "poster", deleteSourceDeckNode(text, tree[0]!.children![0]!).text);
    expect(findSourceDeckNode(moved, restoreSourceDeckPath(moved, [1, 0], results))?.title).toBe("Results");
  });
});

describe("slide layouts", () => {
  it("rewrites a scaffold body to another layout and refuses an edited one", () => {
    const start = "\\documentclass{beamer}\n\\begin{document}\n\\end{document}\n";
    const text = insertSourceSlide("latex", start, 0, "bullets").text;
    const slide = readSourceDeckBlocks("latex", "talk", text)[0]!;
    expect(readSourceSlideLayout("latex", text, slide)).toBe("bullets");
    const next = setSourceSlideLayout("latex", text, slide, "equation")!;
    const after = readSourceDeckBlocks("latex", "talk", next.text)[0]!;
    expect(readSourceSlideLayout("latex", next.text, after)).toBe("equation");
    const edited = text.replace("First point", "My own point");
    expect(setSourceSlideLayout("latex", edited, readSourceDeckBlocks("latex", "talk", edited)[0]!, "figure")).toBeNull();
  });

  it("recognises the figure layout with its placeholder and with a picked image, and still switches it (A6.3)", () => {
    const start = "\\documentclass{beamer}\n\\begin{document}\n\\end{document}\n";
    for (const src of [undefined, "figures/plot.png"]) {
      const text = insertSourceSlide("latex", start, 0, "figure", src).text;
      const slide = readSourceDeckBlocks("latex", "talk", text)[0]!;
      expect(readSourceSlideLayout("latex", text, slide)).toBe("figure");
      const next = setSourceSlideLayout("latex", text, slide, "bullets")!;
      expect(next.text).toBe(insertSourceSlide("latex", start, 0, "bullets").text);
      const back = setSourceSlideLayout("latex", next.text, readSourceDeckBlocks("latex", "talk", next.text)[0]!, "figure")!;
      expect(back.text).toBe(insertSourceSlide("latex", start, 0, "figure").text);
    }
    const edited = insertSourceSlide("latex", start, 0, "figure", "a.png").text.replace("0.8", "0.5");
    expect(readSourceSlideLayout("latex", edited, readSourceDeckBlocks("latex", "talk", edited)[0]!)).toBeUndefined();
  });
});

describe("element inserts (A6, D3.1)", () => {
  const start = "\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{One}\n  Hello.\n\\end{frame}\n\\end{document}\n";
  const slideOf = (text: string) => readSourceDeckBlocks("latex", "talk", text)[0]!;

  it.each([["text", "New text."], ["equation", "E = mc^2"], ["table", "A & B"], ["list", "First point"], ["figure", "\\fbox{"]] as const)("the cursor of a new %s is at the start of its placeholder, inside the new element", (kind, placeholder) => {
    const change = insertSourceElement("latex", start, slideOf(start), kind)!;
    expect(change.text.slice(change.cursor, change.cursor + placeholder.length)).toBe(placeholder);
    const added = slideOf(change.text).children!.at(-1)!;
    expect(change.cursor).toBeGreaterThanOrEqual(added.range[0]);
    expect(change.cursor).toBeLessThan(added.range[1]);
  });

  it("a figure without an image names no file; one with an image replaces the untouched placeholder of the slide", () => {
    const placeholder = insertSourceElement("latex", start, slideOf(start), "figure")!.text;
    expect(placeholder).not.toContain("\\includegraphics");
    const real = insertSourceElement("latex", placeholder, slideOf(placeholder), "figure", "figures/plot.png")!;
    expect(real.text).toBe(insertSourceElement("latex", start, slideOf(start), "figure", "figures/plot.png")!.text);
    expect(slideOf(real.text).children!.map((child) => child.kind)).toEqual(["text", "figure"]);
    const layout = insertSourceSlide("latex", start, 0, "figure").text;
    const dropped = insertSourceElement("latex", layout, slideOf(layout), "figure", "a.png")!.text;
    expect(dropped).toBe(insertSourceSlide("latex", start, 0, "figure", "a.png").text);
  });
});
