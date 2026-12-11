import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deleteSourceDeckNode, duplicateSourceDeckNode, listSourceDeckShapes, moveSourceDeckNode, readSourceDeckBlocks, readSourceDeckOutline, scaffoldSourceDeck, type SourceDeckNode } from "../../src/decks/index.js";
import { sourceSlideSpans } from "../../src/decks/sourceSlideSpans";

const fixture = (name: string): string => readFileSync(join(__dirname, "fixtures", name), "utf8");

/** A node as `kind[:title] line-endLine {props}` with its children, for compact tree comparisons. */
type Shape = string | [string, Shape[]];
function shape(node: SourceDeckNode): Shape {
  const props = Object.entries(node.props).filter(([key]) => key !== "title").map(([key, value]) => `${key}=${value}`).join(",");
  const label = `${node.kind}${node.title !== undefined ? `:${node.title}` : ""} ${node.line}-${node.endLine}${props ? ` {${props}}` : ""}`;
  return node.children ? [label, node.children.map(shape)] : label;
}
const tree = (...args: Parameters<typeof readSourceDeckBlocks>): Shape[] => readSourceDeckBlocks(...args).map(shape);
/** The shapes with every line moved down by `by`. */
const shifted = (shapes: Shape[], by: number): Shape[] => shapes.map((item): Shape => {
  const move = (label: string) => label.replace(/ (\d+)-(\d+)/, (_all, from: string, to: string) => ` ${Number(from) + by}-${Number(to) + by}`);
  return typeof item === "string" ? move(item) : [move(item[0]), shifted(item[1], by)];
});

const TIKZ: Shape[] = [
  ["column 16-22 {columnWidth=0.5}", [["block:Introduction 17-19", ["text 18-18"]], ["block:Method 20-22", ["equation 21-21"]]]],
  ["column 24-30 {columnWidth=0.5}", [["block:Results 25-27", ["text 26-26"]], ["block:Conclusion 28-30", ["text 29-29"]]]],
];
const BEAMER: Shape[] = [
  ["slide 15-18", ["code 16-16"]],
  ["slide:Motivation 20-26", ["list 21-24"]],
  ["slide:Results 28-35", [["columns 29-34", [["column 30-31 {columnWidth=0.5}", ["text 31-31"]], ["column 32-33 {columnWidth=0.5}", ["equation 33-33"]]]]]],
  ["slide:Conclusion 37-39", ["text 38-38"]],
];
const TYPST_POSTER: Shape[] = [
  ["column 12-16", [["block:Introduction 12-13", ["text 13-13"]], ["block:Method 15-16", ["equation 16-16"]]]],
  ["column 20-24", [["block:Results 20-21", ["text 21-21"]], ["block:Conclusion 23-24", ["text 24-24"]]]],
];
const TYPST_TALK: Shape[] = [
  ["slide:Motivation 19-22", ["list 20-21"]],
  ["slide:Results 24-28", [["columns 25-28", [["column 26-26", ["text 26-26"]], ["column 27-27", ["equation 27-27"]]]]]],
  ["slide:Conclusion 30-31", ["text 31-31"]],
];

describe("readSourceDeckBlocks", () => {
  it("reads the dev-library fixtures", () => {
    expect(tree("latex", "poster", fixture("a1-tikz.tex"))).toEqual(TIKZ);
    expect(tree("latex", "talk", fixture("defesa-beamer.tex"))).toEqual(BEAMER);
    expect(tree("typst", "poster", fixture("typst-a0.typ"))).toEqual(TYPST_POSTER);
    expect(tree("typst", "talk", fixture("typst-relampago.typ"))).toEqual(TYPST_TALK);
  });

  it("reads the scaffolds as the same trees (a LaTeX scaffold is 5 lines longer: its engine conditional replaces inputenc and fontenc)", () => {
    const scaffold = (kind: "talk" | "poster", format: "latex" | "typst"): string => scaffoldSourceDeck(format, "T", listSourceDeckShapes(kind, format)[0]!.shape);
    // The poster scaffold has 6 more preamble lines: the watermark switch, and the title that wraps in a band following the page.
    expect(tree("latex", "poster", scaffold("poster", "latex"))).toEqual(shifted(TIKZ, 11));
    expect(tree("latex", "talk", scaffold("talk", "latex"))).toEqual(shifted(BEAMER, 5));
    expect(tree("typst", "poster", scaffold("poster", "typst"))).toEqual(TYPST_POSTER);
    expect(tree("typst", "talk", scaffold("talk", "typst"))).toEqual(TYPST_TALK);
  });

  it("reads beamerposter columns, blocks and figure properties, and skips comments", () => {
    expect(tree("latex", "poster", fixture("beamerposter.tex"))).toEqual([
      ["column 7-16 {columnWidth=0.45}", [["block:Introduction 8-15", ["text 9-9", "figure 10-14 {src=figures/plot.png,width=0.8,caption=A plot.,align=center}"]]]],
      ["column 17-25 {columnWidth=0.45}", [["block:Results 18-24", ["list 19-21", "table 22-22", "code 23-23"]]]],
    ]);
  });

  it("gives ranges into the text, titles and bodies included", () => {
    const text = fixture("a1-tikz.tex");
    const block = readSourceDeckBlocks("latex", "poster", text)[0]!.children![1]!;
    expect(text.slice(...block.range)).toBe("\\block{Method}{\n    \\[ \\min_{x} \\|Ax - b\\|_2^2 \\]\n  }");
    expect(text.slice(...block.titleRange!)).toBe("Method");
    expect(text.slice(...block.children![0]!.range)).toBe("\\[ \\min_{x} \\|Ax - b\\|_2^2 \\]");
  });

  it("reads Typst figures, slide calls and unknown calls", () => {
    const text = "#slide(title: [Intro])[\n  #figure(image(\"a.png\", width: 50%), caption: [Plot]) <fig>\n  #v(1cm)\n  // = not a heading\n  #table(columns: 2)[a][b]\n]\n";
    expect(tree("typst", "talk", text)).toEqual([["slide:Intro 1-6", ["figure 2-2 {src=a.png,width=0.5,caption=Plot}", "code 3-3", "table 5-5"]]]);
    expect(tree("typst", "poster", "#align(center)[#image(\"b.png\")]\n")).toEqual([["column 1-1", ["figure 1-1 {src=b.png,align=center}"]]]);
  });

  it("ends the tree at an unbalanced brace with one code node", () => {
    const latex = "\\begin{frame}{A}\nx\n\\end{frame}\n\\begin{frame}{B}\nok\n\n\\textbf{y\n\\end{frame}\n\\begin{frame}{C}\nz\n\\end{frame}\n";
    expect(tree("latex", "talk", latex)).toEqual([["slide:A 1-3", ["text 2-2"]], ["slide:B 4-8", ["text 5-5", "code 7-7"]], ["slide:C 9-11", ["text 10-10"]]]);
    const poster = "\\begin{document}\n\\begin{block}{A}\n\\textbf{y\n\\end{block}\n\\begin{block}{B}\nz\n\\end{block}\n\\end{document}\n";
    expect(tree("latex", "poster", poster)).toEqual([["column 2-7", [["block:A 2-4", ["code 3-3"]], ["block:B 5-7", ["text 6-6"]]]]]);
    const typst = "= One\nx\n= Two\n#box[y\n";
    expect(tree("typst", "poster", typst)).toEqual([["column 1-3", [["block:One 1-2", ["text 2-2"]], ["block:Two 3-3", []]]], "code 4-4"]);
  });
});

describe("LaTeX frames: verbatim, unbalanced braces, frames outside the document body", () => {
  const doc = (...lines: string[]): string => ["\\documentclass{beamer}", "\\begin{document}", ...lines, "\\end{document}", ""].join("\n");
  /** The slides as the outline, the tree and the spans see them; throws unless the three agree and every range is a whole frame. */
  function slides(text: string): Array<[string | undefined, number, number]> {
    const nodes = readSourceDeckBlocks("latex", "talk", text);
    expect(nodes.every((node) => node.kind === "slide")).toBe(true);
    for (const node of nodes) expect(text.slice(...node.range)).toMatch(/^\\begin\{frame\}[\s\S]*\\end\{frame\}$/);
    expect(readSourceDeckOutline("latex", "talk", text).map((item) => item.line)).toEqual(nodes.map((node) => node.line));
    expect([...(sourceSlideSpans("latex", text, nodes)?.slides.keys() ?? [])]).toEqual(nodes.map((_, index) => index));
    return nodes.map((node) => [node.title, node.line, node.endLine]);
  }

  it("B13.1 scans nothing inside verbatim environments and inline verbatim", () => {
    const text = doc(
      "\\begin{frame}[fragile]{Brace}", "\\begin{verbatim}{\\end{verbatim}", "\\end{frame}",
      "\\begin{frame}[fragile]{Listing}", "\\begin{lstlisting}[language=TeX]", "\\begin{frame}{Fake} % {{", "\\frametitle{No}", "}}}\\end{frame}", "\\end{lstlisting}", "\\end{frame}",
      "\\begin{frame}[fragile]{Inline}", "\\verb|{| and \\lstinline!\\begin{frame}! and \\mintinline{tex}|}}%|", "\\end{frame}",
      "\\begin{frame}{Last}", "x", "\\end{frame}",
    );
    expect(slides(text)).toEqual([["Brace", 3, 5], ["Listing", 6, 12], ["Inline", 13, 15], ["Last", 16, 18]]);
    expect(readSourceDeckOutline("latex", "talk", text).map((item) => item.title)).toEqual(["Brace", "Listing", "Inline", "Last"]);
    const inline = readSourceDeckBlocks("latex", "talk", text)[2]!.children!;
    expect(inline.map((node) => [node.kind, text.slice(...node.range)])).toEqual([["text", "\\verb|{| and \\lstinline!\\begin{frame}! and \\mintinline{tex}|}}%|"]]);
  });

  it("B13.2 keeps the frames after a truly unbalanced brace, each one movable alone", () => {
    const frame = (title: string, body: string): string => `\\begin{frame}{${title}}\n${body}\n\\end{frame}`;
    const [bad, a, b, c] = [frame("Bad", "\\textbf{oops"), frame("A", "a"), frame("B", "b"), frame("C", "c")];
    const text = doc(bad, a, "\\section{S}", b, c);
    expect(slides(text)).toEqual([["Bad", 3, 5], ["A", 6, 8], ["B", 10, 12], ["C", 13, 15]]);
    const nodes = readSourceDeckBlocks("latex", "talk", text);
    expect(nodes[0]!.children!.map((node) => node.kind)).toEqual(["code"]);
    expect(nodes.slice(1).map((node) => text.slice(...node.range))).toEqual([a, b, c]);
    expect(deleteSourceDeckNode(text, nodes[2]!).text).toBe(doc(bad, a, "\\section{S}", c));
    expect(duplicateSourceDeckNode(text, nodes[2]!).text.replace(/\n+/g, "\n")).toBe(doc(bad, a, "\\section{S}", b, b, c));
    expect(moveSourceDeckNode(text, nodes, 2, 1).text).toBe(doc(bad, a, "\\section{S}", c, b));
  });

  it("B13.2 ends a frame without \\end{frame} at the next frame that starts a line", () => {
    const text = doc("\\begin{frame}{Open", "text {", "", "\\begin{frame}{Next}", "x", "\\end{frame}");
    const nodes = readSourceDeckBlocks("latex", "talk", text);
    expect(nodes.map((node) => [node.title, node.line, node.endLine, text.slice(...node.range).split("\n")[0]])).toEqual([["Open", 3, 4, "\\begin{frame}{Open"], ["Next", 6, 8, "\\begin{frame}{Next}"]]);
    expect(readSourceDeckOutline("latex", "talk", text).map((item) => [item.title, item.line])).toEqual([["Open", 3], ["Next", 6]]);
  });

  it("B14.1 gives no slide to a frame in the preamble's \\AtBeginSection", () => {
    const text = ["\\documentclass{beamer}", "\\AtBeginSection[]{\\begin{frame}\\frametitle{Outline}\\tableofcontents[currentsection]\\end{frame}}", "\\begin{document}", "\\section{One}", "\\begin{frame}{First}", "x", "\\end{frame}", "\\end{document}", ""].join("\n");
    expect(slides(text)).toEqual([["First", 5, 7]]);
    const spans = sourceSlideSpans("latex", text, readSourceDeckBlocks("latex", "talk", text))!;
    expect(text.slice(...spans.preamble).split("\n").pop()).toBe("\\begin{document}");
  });

  it("B14 lists no frame of a definition or hook in the body, and every frame of a bare group", () => {
    const text = doc(
      "\\AtBeginSubsection[]", "{", "\\begin{frame}{Divider}\\end{frame}", "}",
      "\\newenvironment{slide}[1]{\\begin{frame}{#1}}{\\end{frame}}", "\\def\\x#1{\\begin{frame}{#1}\\end{frame}}",
      "\\section{One}", "{", "\\setbeamertemplate{footline}{}", "\\begin{frame}{Grouped}", "x", "\\end{frame}", "}",
      "\\begin{frame}{Plain}", "y", "\\end{frame}",
    );
    expect(slides(text)).toEqual([["Grouped", 12, 14], ["Plain", 16, 18]]);
  });
});
