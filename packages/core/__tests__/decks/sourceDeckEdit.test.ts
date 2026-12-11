// Slide and block insertion, speaker notes and size changes on LaTeX and Typst talks and posters.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readSourceDeckBlocks } from "../../src/decks/sourceDeckBlocks.js";
import { BLOCK_LAYOUTS, insertSourceBlock, insertSourceNote, insertSourceSlide, readSourceDeckShape, setSourceDeckShape, setSourceNote, type BlockLayout } from "../../src/decks/sourceDeckEdit.js";
import { readSourceDeckNotes, readSourceDeckOutline } from "../../src/decks/sourceDeckOutline.js";
import { listSourceDeckShapes, scaffoldSourceDeck } from "../../src/decks/sourceDeckScaffold.js";

const beamer = scaffoldSourceDeck("latex", "T", { kind: "talk", aspect: "16:9" });
const typstTalk = scaffoldSourceDeck("typst", "T", { kind: "talk", aspect: "16:9" });
const titles = (format: "latex" | "typst", text: string): string[] => readSourceDeckOutline(format, "talk", text).map((s) => s.title);

describe("insertSourceSlide", () => {
  it("adds a Beamer slide after the slide at the cursor, the cursor on its title", () => {
    const at = beamer.indexOf("Motivation");
    const { text, cursor } = insertSourceSlide("latex", beamer, at, "two-columns");
    expect(titles("latex", text)).toEqual(["Title page", "Motivation", "Title", "Results", "Conclusion"]);
    expect(text.slice(cursor, cursor + 5)).toBe("Title");
    expect(text).toContain("\\begin{columns}");
  });

  it("adds a Typst heading slide after the current one", () => {
    const { text } = insertSourceSlide("typst", typstTalk, typstTalk.indexOf("== Results"), "figure");
    expect(titles("typst", text)).toEqual(["Motivation", "Results", "Title", "Conclusion"]);
  });

  it("adds a Typst #slide call in a source written with them", () => {
    const source = "#slide[\n  == One\n]\n";
    const { text } = insertSourceSlide("typst", source, 2, "bullets");
    expect(text).toContain("#slide[\n  == Title");
    expect(titles("typst", text)).toEqual(["One", "Title"]);
  });

  it("puts the first slide of an empty Beamer document before \\end{document}", () => {
    const { text } = insertSourceSlide("latex", "\\begin{document}\n\\end{document}\n", 0, "equation");
    expect(text.indexOf("\\begin{frame}")).toBeLessThan(text.indexOf("\\end{document}"));
  });
});

describe("insertSourceBlock", () => {
  it("writes a tikzposter \\block, a beamerposter block, a Typst heading block", () => {
    const tikz = scaffoldSourceDeck("latex", "T", { kind: "poster", size: { w: 841, h: 1189, unit: "mm" }, paper: "a0" });
    expect(insertSourceBlock("latex", tikz, tikz.indexOf("\\block{Method}"), "list").text).toContain("\\block{Title}{\n    \\begin{itemize}");
    const beamerPoster = "\\documentclass{beamer}\n\\usepackage{beamerposter}\n";
    expect(insertSourceBlock("latex", beamerPoster, 0, "text").text).toContain("\\begin{block}{Title}");
    expect(insertSourceBlock("typst", "= Intro\n", 0, "equation").text).toContain("= Title\n$ E = m c^2 $");
  });

  it("places the block of a poster without columns before the real \\end{document}, not one printed in a verbatim", () => {
    const text = "\\documentclass{tikzposter}\n\\begin{document}\n\\begin{verbatim}\n\\end{document}\n\\end{verbatim}\n\\end{document}\n";
    expect(insertSourceBlock("latex", text, 0, "text").text).toMatch(/\\end\{verbatim\}\n\\block\{Title\}\{[\s\S]*\}\n\\end\{document\}\n$/);
  });
});

describe("insertSourceNote", () => {
  it("adds a note to the Beamer slide at the cursor, read back as that slide's notes", () => {
    const at = beamer.indexOf("Results");
    const change = insertSourceNote("latex", beamer, at)!;
    const text = change.text.slice(0, change.cursor) + "Pause here" + change.text.slice(change.cursor);
    expect(readSourceDeckNotes("latex", text)[2]).toBe("Pause here");
  });

  it("adds a Typst speaker note and gives null outside any slide", () => {
    const change = insertSourceNote("typst", typstTalk, typstTalk.indexOf("== Conclusion"))!;
    expect(change.text.slice(change.cursor - 14, change.cursor + 1)).toBe("#speaker-note[]");
    expect(insertSourceNote("latex", beamer, 0)).toBeNull();
  });

  it("puts the note before the frame's own \\end{frame}, not one printed in a comment or a verbatim", () => {
    const text = "\\begin{document}\n\\begin{frame}[fragile]{Code}\n  % \\end{frame}\n  \\verb|\\end{frame}|\n  Body\n\\end{frame}\n\\end{document}\n";
    const change = insertSourceNote("latex", text, text.indexOf("Body"))!;
    expect(change.text).toContain("  % \\end{frame}\n  \\verb|\\end{frame}|\n  Body\n  \\note{}\n\\end{frame}\n");
  });

  it("does not take a \\note printed in a verbatim for the slide's note", () => {
    const text = "\\begin{document}\n\\begin{frame}[fragile]{Code}\n\\begin{verbatim}\n\\note{printed}\n\\end{verbatim}\n\\end{frame}\n\\end{document}\n";
    const slide = readSourceDeckBlocks("latex", "talk", text)[0]!;
    const next = setSourceNote("latex", text, slide, "Spoken")!.text;
    expect(next).toContain("\\begin{verbatim}\n\\note{printed}\n\\end{verbatim}\n  \\note{Spoken}\n\\end{frame}");
    expect(setSourceNote("latex", text, slide, "")!.text).toBe(text);
  });
});

describe("source deck shapes", () => {
  it("rewrites and reads the Beamer aspect ratio", () => {
    const four = setSourceDeckShape("latex", beamer, { kind: "talk", aspect: "4:3" })!;
    expect(four).toContain("\\documentclass[aspectratio=43]{beamer}");
    expect(readSourceDeckShape("latex", "talk", four)).toBe("4:3");
    expect(readSourceDeckShape("latex", "talk", beamer)).toBe("16:9");
  });

  it("rewrites and reads a tikzposter's paper and orientation", () => {
    const tikz = scaffoldSourceDeck("latex", "T", { kind: "poster", size: { w: 841, h: 1189, unit: "mm" }, paper: "a0" });
    const a1 = listSourceDeckShapes("poster", "latex").find((c) => c.label === "A1 landscape")!.shape;
    const next = setSourceDeckShape("latex", tikz, a1)!;
    expect(next).toContain("a1paper");
    expect(next).toContain("landscape");
    expect(next).not.toContain("a0paper");
    expect(readSourceDeckShape("latex", "poster", next)).toBe("A1 landscape");
  });

  it("moves a tikzposter's type with its paper while it is the scaffold's, and leaves a hand-chosen option alone", () => {
    const shape = (label: string) => listSourceDeckShapes("poster", "latex").find((c) => c.label === label)!.shape;
    const a0 = scaffoldSourceDeck("latex", "T", { kind: "poster", size: { w: 841, h: 1189, unit: "mm" }, paper: "a0" });
    expect(a0).toContain("\\documentclass[25pt, a0paper, portrait]{tikzposter}");
    const a1 = setSourceDeckShape("latex", a0, shape("A1 portrait"))!;
    expect(a1).toContain("\\documentclass[17pt, a1paper, portrait]{tikzposter}");
    // The scaffold of each paper is what a switch to it gives, the 12pt title line of A2 included.
    const a2 = setSourceDeckShape("latex", a1, shape("A2 landscape"))!;
    expect(a2).toBe(scaffoldSourceDeck("latex", "T", { kind: "poster", size: { w: 594, h: 420, unit: "mm" }, paper: "a2", landscape: true }));
    expect(setSourceDeckShape("latex", a2, shape("A0 portrait"))).toBe(a0);
    const chosen = a0.replace("25pt", "20pt");
    expect(setSourceDeckShape("latex", chosen, shape("A1 portrait"))).toContain("\\documentclass[20pt, a1paper, portrait]{tikzposter}");
    expect(setSourceDeckShape("latex", "\\documentclass[a0paper, portrait]{tikzposter}\n", shape("A1 portrait"))).toBe("\\documentclass[a1paper, portrait]{tikzposter}\n");
  });

  it("rewrites beamerposter options", () => {
    const text = "\\documentclass{beamer}\n\\usepackage[orientation=portrait,size=a0,scale=1.4]{beamerposter}\n";
    const a2 = listSourceDeckShapes("poster", "latex").find((c) => c.label === "A2 landscape")!.shape;
    const next = setSourceDeckShape("latex", text, a2)!;
    expect(next).toContain("\\usepackage[scale=1.4, size=a2, orientation=landscape]{beamerposter}");
    expect(readSourceDeckShape("latex", "poster", next)).toBe("A2 landscape");
  });

  it("rewrites and reads a Typst page", () => {
    const poster = scaffoldSourceDeck("typst", "T", { kind: "poster", size: { w: 841, h: 1189, unit: "mm" } });
    expect(readSourceDeckShape("typst", "poster", poster)).toBe("A0 portrait");
    const arch = listSourceDeckShapes("poster", "typst").find((c) => c.label === "ARCH E landscape")!.shape;
    const next = setSourceDeckShape("typst", poster, arch)!;
    expect(next).toContain("#set page(width: 48in, height: 36in, margin: 3cm)");
    expect(readSourceDeckShape("typst", "talk", setSourceDeckShape("typst", typstTalk, { kind: "talk", aspect: "4:3" })!)).toBe("4:3");
  });
});

describe("insertSourceBlock never nests (A5)", () => {
  const TIKZ = readFileSync(join(__dirname, "fixtures", "a1-tikz.tex"), "utf8");
  const BEAMERPOSTER = [
    "\\documentclass[final]{beamer}", "\\usepackage[size=a0]{beamerposter}", "\\begin{document}", "\\begin{frame}[t]", "  \\begin{columns}[t]",
    "    \\begin{column}{0.48\\textwidth}", "      \\begin{block}{Introduction}", "        What the problem is.", "      \\end{block}", "",
    "      \\begin{block}{Method}", "        Steps.", "      \\end{block}", "    \\end{column}", "    \\begin{column}{0.48\\textwidth}",
    "      \\begin{block}{Results}", "        Numbers.", "      \\end{block}", "      \\begin{block}{Conclusion}", "        The take-away.", "      \\end{block}",
    "    \\end{column}", "  \\end{columns}", "\\end{frame}", "\\end{document}", "",
  ].join("\n");
  const columns = (text: string): string[][] => readSourceDeckBlocks("latex", "poster", text).map((column) => (column.children ?? []).filter((node) => node.kind === "block").map((block) => block.title ?? ""));
  const nested = (text: string): boolean => readSourceDeckBlocks("latex", "poster", text).some((column) => (column.children ?? []).some((block) => /\\block\b|\\begin\s*\{block\}/.test(text.slice(block.bodyRange?.[0] ?? 0, block.bodyRange?.[1] ?? 0))));
  /** Inserts at `cursor` and checks the rest of the file is untouched and the cursor is on the new block's placeholder body. */
  const insert = (source: string, cursor: number, layout: BlockLayout = "text"): string[][] => {
    const { text, cursor: at } = insertSourceBlock("latex", source, cursor, layout);
    const added = text.length - source.length;
    let start = 0;
    while (start < source.length && source[start] === text[start]) start++;
    // The common start may run into the insertion (shared indentation or line break): the insertion starts at or before it.
    while (start > 0 && text.slice(0, start) + text.slice(start + added) !== source) start--;
    expect(text.slice(0, start) + text.slice(start + added)).toBe(source);
    expect(nested(text)).toBe(false);
    const block = readSourceDeckBlocks("latex", "poster", text).flatMap((column) => column.children ?? []).find((node) => node.title === "Title")!;
    expect(at).toBeGreaterThanOrEqual(block.bodyRange![0]);
    expect(at).toBeLessThan(block.bodyRange![1]);
    if (layout === "text") expect(text.slice(at, at + 18)).toBe("Text of the block.");
    return columns(text);
  };

  describe.each([["tikzposter", TIKZ, "What the problem"], ["beamerposter", BEAMERPOSTER, "What the problem"]])("%s", (_name, source, bodyText) => {
    const body = source.indexOf(bodyText);
    const after = [["Introduction", "Title", "Method"], ["Results", "Conclusion"]];

    it.each([
      ["at the start of a block's body", source.indexOf("Introduction}") + "Introduction}".length + 1],
      ["in the middle of its body", body + 8],
      ["at the end of its body", source.indexOf("\n", body)],
      ["on its closing line", source.indexOf("\n", source.indexOf("\n", body) + 1)],
      ["in its title", source.indexOf("Introduction}") + 4],
      ["in the indentation of its first line", source.lastIndexOf("\n", source.indexOf("Introduction}")) + 1],
    ])("with the cursor %s the new block follows that block", (_where, cursor) => {
      expect(insert(source, cursor)).toEqual(after);
    });

    it("from the preamble it ends the first column; between columns, the column the cursor is after; in a later column, that column", () => {
      expect(insert(source, 5)).toEqual([["Introduction", "Method", "Title"], ["Results", "Conclusion"]]);
      const secondColumn = source.lastIndexOf("\n", source.indexOf("Results}"));
      const marker = source.lastIndexOf("\n", secondColumn - 1);
      expect(insert(source, source.lastIndexOf("\n", marker - 1) + 1)).toEqual([["Introduction", "Method", "Title"], ["Results", "Conclusion"]]);
      expect(insert(source, source.indexOf("\\end{columns}") + 2)).toEqual([["Introduction", "Method"], ["Results", "Conclusion", "Title"]]);
      expect(insert(source, source.length)).toEqual([["Introduction", "Method"], ["Results", "Conclusion", "Title"]]);
    });

    it.each(BLOCK_LAYOUTS.map((layout) => layout.id))("a %s block inside the last block's body becomes its sibling, indented as it", (layout) => {
      const cursor = source.indexOf("take-away");
      expect(insert(source, cursor, layout)).toEqual([["Introduction", "Method"], ["Results", "Conclusion", "Title"]]);
      const { text } = insertSourceBlock("latex", source, cursor, layout);
      const indent = (title: string): string => /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", text.indexOf(`{${title}}`)) + 1))![0];
      expect(indent("Title")).toBe(indent("Conclusion"));
    });
  });

  it("sets the new block apart with a blank line where its siblings are", () => {
    const { text } = insertSourceBlock("latex", BEAMERPOSTER, BEAMERPOSTER.indexOf("What the problem"), "text");
    expect(text).toContain("      \\end{block}\n\n      \\begin{block}{Title}\n        Text of the block.\n      \\end{block}\n\n      \\begin{block}{Method}");
  });

  it("a poster without blocks gets its first one before \\end{document}, an empty column after its marker", () => {
    const empty = "\\documentclass{tikzposter}\n\\begin{document}\n\\maketitle\n\\end{document}\n";
    expect(insertSourceBlock("latex", empty, 3, "text").text).toBe("\\documentclass{tikzposter}\n\\begin{document}\n\\maketitle\n\\block{Title}{\n  Text of the block.\n}\n\\end{document}\n");
    const column = "\\documentclass{tikzposter}\n\\begin{document}\n\\begin{columns}\n  \\column{0.5}\n\\end{columns}\n\\end{document}\n";
    expect(insertSourceBlock("latex", column, 0, "text").text).toContain("  \\column{0.5}\n  \\block{Title}{\n    Text of the block.\n  }\n\\end{columns}");
  });

  it("the figure block is a placeholder without an image and the image with one", () => {
    expect(insertSourceBlock("latex", TIKZ, 0, "figure").text).not.toContain("\\includegraphics");
    expect(insertSourceBlock("latex", TIKZ, 0, "figure", "figures/a.png").text).toContain("\\includegraphics[width=0.9\\linewidth]{figures/a.png}");
  });
});

describe("insertSourceSlide never nests (A5.4)", () => {
  it.each([["in a frame's body", "First point"], ["inside an environment of the frame", "\\item"], ["on its \\end{frame}", "\\end{frame}"]])("with the cursor %s the slide goes after that frame", (_where, needle) => {
    const source = "\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{One}\n  \\begin{itemize}\n    \\item First point\n  \\end{itemize}\n\\end{frame}\n\\begin{frame}{Two}\n  Hi\n\\end{frame}\n\\end{document}\n";
    const { text, cursor } = insertSourceSlide("latex", source, source.indexOf(needle) + 2, "figure");
    expect(titles("latex", text)).toEqual(["One", "Title", "Two"]);
    expect(text.replace(/\\begin\{frame\}\{Title\}[\s\S]*?\\end\{frame\}\n/, "")).toBe(source);
    expect(text.slice(cursor, cursor + 5)).toBe("Title");
    expect(text).not.toContain("\\includegraphics");
  });

  it("the figure layout writes the picked image", () => {
    expect(insertSourceSlide("latex", beamer, 0, "figure", "figures/plot.png").text).toContain("\\includegraphics[width=0.8\\linewidth]{figures/plot.png}");
  });
});
