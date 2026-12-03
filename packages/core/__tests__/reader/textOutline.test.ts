import { cleanTexTitle, deriveDisplayTitle, deriveTitleKey, matchHeadingLine } from "../../src/reader/headingMatch";
import { deriveOutlineText } from "../../src/reader/outlineText";
import type { PageText } from "../../src/reader/pageText";
import { findPrintedToc } from "../../src/reader/printedToc";
import { deriveTextOutline } from "../../src/reader/textOutline";
import type { TextLine } from "../../src/reader/textLines";

// A page of lines set top to bottom 14pt apart; `gap` before a line adds space above it, `x` moves it (centred headings).
type Spec = string | { text: string; gap?: number; x?: number; height?: number };
function page(specs: Spec[], header?: string): PageText {
  const lines: TextLine[] = [];
  let y = 700;
  for (const spec of [...(header ? [{ text: header }] : []), ...specs]) {
    const s = typeof spec === "string" ? { text: spec } : spec;
    y -= 14 + (s.gap ?? 0);
    const x = s.x ?? 72;
    lines.push({ text: s.text, x, xEnd: x + s.text.length * 5, y, height: s.height ?? 12, column: 0 });
  }
  return { lines, columnSplit: null, width: 612, height: 792 };
}
const body = (n: number): string[] => Array.from({ length: n }, (_, i) => `Body text line ${i} goes on with ordinary words of the paragraph.`);
const heading = (text: string): Spec => ({ text, gap: 20, x: 256 });
const runIn = (text: string): Spec => ({ text, gap: 14 });

describe("matchHeadingLine", () => {
  const key = (title: string) => deriveTitleKey(title);
  it("matches a numbered heading in capitals", () => {
    expect(matchHeadingLine("3. LEFSCHETZ SYZYGIES", key("Lefschetz syzygies"))).toEqual({ lines: 1, number: "3" });
  });
  it("matches a run-in heading followed by its paragraph", () => {
    expect(matchHeadingLine("7.1. Faithfulness without flatness. For m ≥ 3 and r ≥ 1, the projection", key("Faithfulness without flatness"))?.number).toBe("7.1");
  });
  it("rejects a contents line ending in a page number or dot leaders", () => {
    expect(matchHeadingLine("7.1. Faithfulness without flatness 11", key("Faithfulness without flatness"))).toBeNull();
    expect(matchHeadingLine("1. Introduction . . . . . . 2", key("Introduction"))).toBeNull();
  });
  it("rejects an unnumbered line that only starts with the title", () => {
    expect(matchHeadingLine("Consequences of the main theorem are listed below.", key("Consequences"))).toBeNull();
    expect(matchHeadingLine("Acknowledgments", key("Acknowledgments"))).not.toBeNull();
  });
  it("folds TeX macros and letters NFKD leaves whole", () => {
    expect(cleanTexTitle("Closed {\\L}ojasiewicz ideals and tensor injectivity")).toBe("Closed Łojasiewicz ideals and tensor injectivity");
    expect(matchHeadingLine("APPENDIX A. CLOSED ŁOJASIEWICZ IDEALS AND TENSOR INJECTIVITY", key("Closed {\\L}ojasiewicz ideals and tensor injectivity"))).not.toBeNull();
  });
  it("matches a title that wraps onto the next line, hyphenated or not", () => {
    expect(matchHeadingLine("5. A GLOBAL ROW WITH UNBOUNDED", key("A global row with unbounded local complexity"), "LOCAL COMPLEXITY")?.lines).toBe(2);
    expect(matchHeadingLine("6. FIBER INTERPO-", key("Fiber interpolation and the Tor class"), "LATION AND THE TOR CLASS")?.lines).toBe(2);
  });
  it("refuses a heading whose printed number differs from the entry's", () => {
    expect(matchHeadingLine("4. LEFSCHETZ SYZYGIES", key("3. Lefschetz syzygies"))).toBeNull();
  });
  it("keeps the article of a title starting with A", () => {
    expect(deriveTitleKey("A fiber-evaluation map").key).toBe("afiberevaluationmap");
  });
  it("softens capitals to title case", () => {
    expect(deriveDisplayTitle("THE ALGEBRAIC FLATNESS CRITERION")).toBe("The Algebraic Flatness Criterion");
    expect(deriveDisplayTitle("Lefschetz syzygies")).toBe("Lefschetz syzygies");
  });
});

// A small paper: printed contents over two pages, then centred capital sections and run-in subsections.
function paper(withContents: boolean): PageText[] {
  const contents: Spec[] = withContents
    ? [{ text: "CONTENTS", x: 276, gap: 30 }, "1. Introduction", "2. Lefschetz syzygies 3", "3. Consequences 4", "3.1. Faithfulness without flatness 4", { text: "Date: November 30, 2026.", gap: 10 }]
    : [];
  return [
    page([{ text: "NONFLATNESS OF SMOOTH SUBMERSIONS", x: 85 }, ...body(4), ...contents]),
    page([...(withContents ? ["3.2. A fiber-evaluation map 5", "References 6"] : []), heading("1. INTRODUCTION"), ...body(6)], "2 QINGYUN ZENG"),
    page([...body(5), heading("2. LEFSCHETZ SYZYGIES"), ...body(5)], "NONFLATNESS OF SMOOTH SUBMERSIONS 3"),
    page([...body(3), heading("3. CONSEQUENCES"), runIn("3.1. Faithfulness without flatness. For m ≥ 3 and r ≥ 1, the projection is"), ...body(4)], "4 QINGYUN ZENG"),
    page([...body(3), runIn("3.2. A fiber-evaluation map."), ...body(4)], "NONFLATNESS OF SMOOTH SUBMERSIONS 5"),
    page([...body(3), { text: "REFERENCES", x: 270, gap: 20 }, ...body(3)], "6 QINGYUN ZENG"),
  ];
}
const titles = (nodes: { title: string; items?: unknown[] }[]): unknown[] =>
  nodes.map((n) => (n.items && n.items.length > 0 ? [n.title, titles(n.items as typeof nodes)] : n.title));

describe("findPrintedToc", () => {
  it("reads entries across the page break and stops at the first heading", () => {
    const toc = findPrintedToc(deriveOutlineText(paper(true)));
    expect(toc?.entries.map((e) => [e.title, e.level, e.page])).toEqual([
      ["1. Introduction", 1, null], ["2. Lefschetz syzygies", 1, 3], ["3. Consequences", 1, 4],
      ["3.1. Faithfulness without flatness", 2, 4], ["3.2. A fiber-evaluation map", 2, 5], ["References", 1, 6],
    ]);
    expect(toc?.end).toEqual({ page: 1, line: 2 });
  });
  it("finds nothing without a contents heading", () => {
    expect(findPrintedToc(deriveOutlineText(paper(false)))).toBeNull();
  });
});

describe("deriveTextOutline", () => {
  it("places a printed contents list on the heading lines, not on the list itself", () => {
    const outline = deriveTextOutline(paper(true));
    expect(outline?.origin).toBe("contents");
    expect(titles(outline!.nodes)).toEqual([
      "1. Introduction", "2. Lefschetz syzygies",
      ["3. Consequences", ["3.1. Faithfulness without flatness", "3.2. A fiber-evaluation map"]], "References",
    ]);
    const intro = outline!.nodes[0]!.dest as unknown[];
    expect(intro[0]).toBe(1);
    expect(intro[1]).toEqual({ name: "XYZ" });
    expect(intro[3]).toBeGreaterThan(paper(true)[1]!.lines[3]!.y);
  });
  it("prefers section titles from the source, numbered as the PDF prints them", () => {
    const outline = deriveTextOutline(paper(true), [
      { title: "Introduction", level: 1 }, { title: "Lefschetz syzygies", level: 1 }, { title: "Consequences", level: 1 },
      { title: "Faithfulness without flatness", level: 2 }, { title: "A fiber-evaluation map", level: 2 }, { title: "Not in this PDF", level: 1 },
    ]);
    expect(outline?.origin).toBe("source");
    expect(titles(outline!.nodes)).toEqual([
      "1. Introduction", "2. Lefschetz syzygies", ["3. Consequences", ["3.1. Faithfulness without flatness", "3.2. A fiber-evaluation map"]],
    ]);
  });
  it("finds numbered headings when there is no contents list", () => {
    const outline = deriveTextOutline(paper(false));
    expect(outline?.origin).toBe("headings");
    expect(titles(outline!.nodes)).toEqual([
      "1. Introduction", "2. Lefschetz Syzygies",
      ["3. Consequences", ["3.1. Faithfulness without flatness", "3.2. A fiber-evaluation map"]], "References",
    ]);
  });
  it("gives no outline for a few numbered lines that do not run as sections", () => {
    const pages = [page([...body(3), heading("1. INTRODUCTION"), ...body(3), { text: "1. We first show the claim.", gap: 20 }, ...body(2), heading("4. RESULTS")])];
    expect(deriveTextOutline(pages)).toBeNull();
  });
});
