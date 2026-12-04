/** Verifies selection wrapping, table sizes and table snippets, and image placement in LaTeX and Typst sources. */
import { posixPathOps } from "../../src/path/index";
import { deriveSelectionWrap, parseTableSize, createTableSnippet, createFilledTableSnippet, parseDelimitedTable, findFreeImageName, deriveImageBaseFolder, createImageSnippet, slugLabel } from "../../src/writing/snippets";
import { expandSnippet } from "./snippetExpansion";

describe("deriveSelectionWrap", () => {
  it.each([
    ["latex", "bold", "\\textbf{word}"],
    ["latex", "italic", "\\emph{word}"],
    ["typst", "bold", "*word*"],
    ["typst", "italic", "_word_"],
  ] as const)("wraps a selection in %s %s", (language, style, expected) => {
    expect(deriveSelectionWrap(language, style, "word")).toEqual({ text: expected });
  });

  it("inserts empty markers and puts the cursor between them", () => {
    expect(deriveSelectionWrap("latex", "bold", "")).toEqual({ text: "\\textbf{}", cursor: 8 });
    expect(deriveSelectionWrap("typst", "italic", "")).toEqual({ text: "__", cursor: 1 });
  });

  it("unwraps a selection that is exactly wrapped", () => {
    expect(deriveSelectionWrap("latex", "italic", "\\emph{a b}")).toEqual({ text: "a b" });
    expect(deriveSelectionWrap("typst", "bold", "*a b*")).toEqual({ text: "a b" });
  });

  it("wraps only the selection when it sits inside other markup", () => {
    expect(deriveSelectionWrap("latex", "bold", "a b")).toEqual({ text: "\\textbf{a b}" });
  });

  it("wraps text that merely starts and ends with the markers of separate spans", () => {
    expect(deriveSelectionWrap("latex", "bold", "\\textbf{a} and \\textbf{b}"))
      .toEqual({ text: "\\textbf{\\textbf{a} and \\textbf{b}}" });
    expect(deriveSelectionWrap("typst", "bold", "*a* and *b*")).toEqual({ text: "**a* and *b**" });
  });

  it("wraps a different style instead of unwrapping it", () => {
    expect(deriveSelectionWrap("latex", "bold", "\\emph{a}")).toEqual({ text: "\\textbf{\\emph{a}}" });
  });
});

describe("parseTableSize", () => {
  it.each([["3x2", { columns: 3, rows: 2 }], [" 4 × 1 ", { columns: 4, rows: 1 }], ["20X20", { columns: 20, rows: 20 }]])("reads %s", (input, size) => {
    expect(parseTableSize(input)).toEqual(size);
  });

  it.each(["", "3", "0x2", "21x1", "3x-1", "ax2"])("rejects %j", (input) => {
    expect(parseTableSize(input)).toBeUndefined();
  });
});

describe("createTableSnippet", () => {
  it("builds a LaTeX tabular with one row per table row and a tab stop per cell", () => {
    expect(expandSnippet(createTableSnippet("latex", { columns: 2, rows: 1 }))).toBe([
      "\\begin{table}[h]",
      "\t\\centering",
      "\t\\begin{tabular}{|c|c|}",
      "\t\t\\hline",
      "\t\tx & x \\\\",
      "\t\t\\hline",
      "\t\\end{tabular}",
      "\t\\caption{Caption}",
      "\t\\label{tab:label}",
      "\\end{table}",
      "",
    ].join("\n"));
  });

  it("numbers the caption and label after the last cell", () => {
    const snippet = createTableSnippet("typst", { columns: 2, rows: 2 });
    expect(snippet).toContain("[${4}],");
    expect(snippet).toContain("caption: [${5:Caption}]");
    expect(snippet).toContain("<tab:${6:label}>");
  });
});

describe("findFreeImageName", () => {
  it("keeps the name when it is free", async () => {
    expect(await findFreeImageName(posixPathOps, "/p/images", "fig.png", async () => false)).toBe("/p/images/fig.png");
  });

  it("appends the first free number when the name is taken", async () => {
    const taken = new Set(["/p/images/fig.png", "/p/images/fig-2.png"]);
    expect(await findFreeImageName(posixPathOps, "/p/images", "fig.png", async (path) => taken.has(path))).toBe("/p/images/fig-3.png");
  });
});

describe("deriveImageBaseFolder", () => {
  it("uses the main file's folder for LaTeX", () => {
    expect(deriveImageBaseFolder("latex", "/p", "paper/main.tex", "/p/paper/sec/a.tex", posixPathOps)).toBe("/p/paper");
  });

  it("uses the document's folder for Typst, or for LaTeX without a main file", () => {
    expect(deriveImageBaseFolder("typst", "/p", "main.typ", "/p/sec/a.typ", posixPathOps)).toBe("/p/sec");
    expect(deriveImageBaseFolder("latex", "/p", undefined, "/p/sec/a.tex", posixPathOps)).toBe("/p/sec");
  });
});

describe("createFilledTableSnippet", () => {
  it("writes filled cells as escaped text, empty ones as tab stops, and bolds a header row", () => {
    const text = expandSnippet(createFilledTableSnippet("latex", { cells: [["Name", "Cost"], ["a_b & c", ""], ["$x_1$", "50%"]], header: true }));
    expect(text).toContain("\\textbf{Name} & \\textbf{Cost} \\\\");
    expect(text).toContain("a\\_b \\& c & x \\\\");
    expect(text).toContain("\\$x\\_1\\$ & 50\\% \\\\");
    expect(text).toContain("\\caption{Caption}");
  });

  it("writes Typst cells in brackets with the header in table.header", () => {
    const text = expandSnippet(createFilledTableSnippet("typst", { cells: [["A", "B"], ["1", ""]], header: true }));
    expect(text).toContain("table.header([*A*], [*B*]),");
    expect(text).toContain("[1], [x],");
  });
});

describe("createFilledTableSnippet LaTeX cell escaping", () => {
  const latexTable = (cells: string[][], header = false): string => expandSnippet(createFilledTableSnippet("latex", { cells, header }));

  it("escapes every LaTeX special character in a cell so it prints as typed", () => {
    const text = latexTable([["$ & % # _ { } ~ ^ \\"]]);
    expect(text).toContain(String.raw`\$ \& \% \# \_ \{ \} \textasciitilde{} \textasciicircum{} \textbackslash{} \\`);
  });

  it("escapes a lone $ in a header and a data cell instead of opening math (qa_tikz4 T1)", () => {
    const text = latexTable([["Method", "Cost ($)"], ["RK4", "$5"]], true);
    expect(text).toContain(String.raw`\textbf{Method} & \textbf{Cost (\$)} \\`);
    expect(text).toContain(String.raw`RK4 & \$5 \\`);
  });

  it("keeps backslashes, braces, tildes and carets of pasted CSV cells (qa_tikz4 T2 part 1)", () => {
    const text = latexTable([["x^2 ~ y", "{a} \\ b"]]);
    expect(text).toContain(String.raw`x\textasciicircum{}2 \textasciitilde{} y & \{a\} \textbackslash{} b \\`);
  });
});

describe("parseDelimitedTable", () => {
  it("reads quoted fields, picks the separator from the first line and drops trailing blank lines", () => {
    expect(parseDelimitedTable('a,"b, c"\n"say ""hi""",2\n\n')).toEqual([["a", "b, c"], ['say "hi"', "2"]]);
    expect(parseDelimitedTable("x;y\r\n1;2")).toEqual([["x", "y"], ["1", "2"]]);
    expect(parseDelimitedTable("x\ty\n1\t2")).toEqual([["x", "y"], ["1", "2"]]);
  });
});

describe("createImageSnippet labels", () => {
  it("labels each image from its file name and lets LaTeX place it anywhere", () => {
    const phase = expandSnippet(createImageSnippet("latex", "images/phase plot.png"));
    expect(phase).toContain("\\begin{figure}[htbp]");
    expect(phase).toContain("\\label{fig:phase-plot}");
    expect(expandSnippet(createImageSnippet("latex", "figs/\u00e9nergie_\u00fc.pdf"))).toContain("\\label{fig:energie-u}");
    expect(expandSnippet(createImageSnippet("typst", "images/sine.svg"))).toContain("<fig:sine>");
  });

  it("never repeats a figure label the file already has", () => {
    expect(expandSnippet(createImageSnippet("typst", "images/plot.png", "#figure(image(\"images/plot.png\")) <fig:plot>"))).toContain("<fig:plot-2>");
    expect(expandSnippet(createImageSnippet("typst", "images/plot.png", "<fig:plot> <fig:plot-2>"))).toContain("<fig:plot-3>");
    expect(expandSnippet(createImageSnippet("latex", "images/plot.png", "\\label{fig:plot}"))).toContain("\\label{fig:plot-2}");
    expect(expandSnippet(createImageSnippet("latex", "images/plot.png", "\\label{fig:plotting}"))).toContain("\\label{fig:plot}");
  });

  it("slugs free text into a label key", () => {
    expect(slugLabel("  Phase plot (v2) ")).toBe("phase-plot-v2");
    expect(slugLabel("___")).toBe("");
  });
});
