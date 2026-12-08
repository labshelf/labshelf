// What a paste from another application needs of the source it lands in: the heading depth at the cursor, and a pasted image's name, folder and figure.
import {
  deriveHeadingContext, firstFreeAssetName, isSafeAssetName, pastedAssetFolder, pastedImageName, pathFromFile, writePastedFigure,
} from "../../../src/writing/clipboard/index";

describe("deriveHeadingContext", () => {
  it("is 0 before any heading, 1 after \\section, 2 after \\subsection", () => {
    const doc = "\\documentclass{article}\nIntro\n\\section{A}\ntext\n\\subsection*{B}\nmore";
    expect(deriveHeadingContext(doc, doc.indexOf("Intro"), "latex")).toEqual({ baseLevel: 0, documentClass: "article" });
    expect(deriveHeadingContext(doc, doc.indexOf("text"), "latex").baseLevel).toBe(1);
    expect(deriveHeadingContext(doc, doc.length, "latex").baseLevel).toBe(2);
  });

  it("counts \\chapter first in a book and ignores commented headings", () => {
    const doc = "\\documentclass[a4paper]{book}\n\\chapter{One}\n% \\section{gone}\nx";
    expect(deriveHeadingContext(doc, doc.length, "latex")).toEqual({ baseLevel: 1, documentClass: "book" });
  });

  it("reads the = count of the last Typst heading", () => {
    const doc = "= Title\n\n== Part\n\nbody";
    expect(deriveHeadingContext(doc, doc.length, "typst")).toEqual({ baseLevel: 2 });
    expect(deriveHeadingContext(doc, 0, "typst")).toEqual({ baseLevel: 0 });
  });
});

describe("pasted images", () => {
  it("names a paste by its local time and type", () => {
    expect(pastedImageName("image/jpeg", new Date(2026, 0, 2, 3, 4, 5))).toBe("pasted-20260102-030405.jpg");
  });

  it("refuses names with separators or ..", () => {
    expect(isSafeAssetName("pasted.png")).toBe(true);
    expect(isSafeAssetName("a/b.png")).toBe(false);
    expect(isSafeAssetName("..png")).toBe(false);
    expect(isSafeAssetName("a\\b.png")).toBe(false);
  });

  it("takes the first free name", () => {
    expect(firstFreeAssetName("x.png", new Set(["x.png", "x-2.png"]))).toBe("x-3.png");
    expect(firstFreeAssetName("x.png", new Set())).toBe("x.png");
  });

  it("saves beside the file and names the path from the file", () => {
    expect(pastedAssetFolder("main.tex")).toBe("figures");
    expect(pastedAssetFolder("ch/one.tex")).toBe("ch/figures");
    expect(pathFromFile("ch/one.tex", "ch/figures/x.png")).toBe("figures/x.png");
    expect(pathFromFile("main.tex", "figures/x.png")).toBe("figures/x.png");
  });

  it("writes a LaTeX figure and a Typst figure with the caret in the caption", () => {
    const latex = writePastedFigure("figures/x.png", "latex");
    expect(latex.text).toBe("\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=\\linewidth]{figures/x.png}\n  \\caption{}\n  \\label{fig:x}\n\\end{figure}");
    expect(latex.text.slice(latex.caption - 9, latex.caption + 1)).toBe("\\caption{}");
    const typst = writePastedFigure("figures/x.png", "typst");
    expect(typst.text).toBe("#figure(image(\"figures/x.png\"), caption: [])  <fig-x>");
    expect(typst.text.slice(typst.caption, typst.caption + 1)).toBe("]");
  });
});
