// Source talks and posters: recognition.
// These tests run Typst decks, which are off in the product.
jest.mock("../../src/decks/typstDecks", () => ({ TYPST_DECKS_ENABLED: true }));
import { detectSourceDeckKind, readTalkPages } from "../../src/decks/sourceDecks.js";

describe("detectSourceDeckKind", () => {
  it("reads the labshelf marker first, in either comment syntax", () => {
    expect(detectSourceDeckKind("latex", "% labshelf: poster\n\\documentclass{beamer}")).toBe("poster");
    expect(detectSourceDeckKind("typst", "// labshelf: talk\n#set page(width: 10cm)")).toBe("talk");
  });

  it("knows beamer as a talk and poster classes and packages as posters", () => {
    expect(detectSourceDeckKind("latex", "\\documentclass[aspectratio=169]{beamer}")).toBe("talk");
    expect(detectSourceDeckKind("latex", "\\documentclass[25pt]{tikzposter}")).toBe("poster");
    expect(detectSourceDeckKind("latex", "\\documentclass{beamer}\n\\usepackage[size=a0]{beamerposter}")).toBe("poster");
    expect(detectSourceDeckKind("latex", "\\documentclass{article}")).toBeNull();
  });

  it("ignores a commented-out document class", () => {
    expect(detectSourceDeckKind("latex", "% \\documentclass{beamer}\n\\documentclass{article}")).toBeNull();
  });

  it("knows Typst slide and poster packages by their import", () => {
    expect(detectSourceDeckKind("typst", '#import "@preview/touying:0.5.2": *')).toBe("talk");
    expect(detectSourceDeckKind("typst", '#import "@preview/peace-of-posters:0.5.0" as pop')).toBe("poster");
    expect(detectSourceDeckKind("typst", '#import "@preview/cetz:0.3.0"')).toBeNull();
  });
});

describe("readTalkPages", () => {
  it("B14.3 maps frames to outline slides past the divider pages of a preamble \\AtBeginSection", () => {
    const text = ["\\documentclass{beamer}", "\\AtBeginSection[]{\\begin{frame}\\frametitle{Outline}\\tableofcontents[currentsection]\\end{frame}}", "\\begin{document}",
      "\\section{One}", "\\begin{frame}{A}", "\\pause", "\\end{frame}", "\\section{Two}", "\\begin{frame}{B}", "\\end{frame}", "\\end{document}", ""].join("\n");
    const unit = (kind: "frame" | "section", line: number) => ({ kind, line, file: "./main.tex" });
    const pages = readTalkPages({ pages: [unit("section", 4), unit("frame", 5), unit("frame", 5), unit("section", 8), unit("frame", 9)], blocks: [] }, "talks/t/main.tex", text)!;
    expect(pages.slideOfPage).toEqual([-1, 0, 0, -1, 1]);
    expect(new Set(pages.unitOfPage).size).toBe(4);
  });

  it("numbers the pages as Beamer does: dividers count, noframenumbering frames do not, appendixnumberbeamer starts again", () => {
    const text = ["\\documentclass{beamer}", "\\usepackage{appendixnumberbeamer}", "\\begin{document}",
      "\\section{One}", "\\begin{frame}{A}", "\\pause", "\\end{frame}", "\\begin{frame}[noframenumbering]{B}", "\\end{frame}",
      "\\appendix", "\\begin{frame}{C}", "\\end{frame}", "\\begin{frame}{D}", "\\end{frame}", "\\end{document}", ""].join("\n");
    const unit = (kind: "frame" | "section", line: number) => ({ kind, line, file: "./main.tex" });
    const pages = readTalkPages({ pages: [unit("section", 4), unit("frame", 5), unit("frame", 5), unit("frame", 8), unit("frame", 11), unit("frame", 13)], blocks: [] }, "talks/t/main.tex", text)!;
    expect(pages.numberOfPage).toEqual([1, 2, 2, 0, 1, 2]);
    expect(pages.totalOfPage).toEqual([2, 2, 2, 2, 2, 2]);
  });
});
