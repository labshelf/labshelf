/**
 * Regression (QA 0.0.4 G08 · qa_notes4 Q1, Q2): each numbered equation a paper's PDF lists gets a box of its own display
 * only, and "From paper…" inserts the LaTeX of the equation it is labelled and linked as, through the real equation
 * chain (extractor + arXiv source). The pages and TeX are a synthetic copy of the QA paper's layout.
 */
import { createEquationExtractor } from "../../src/equations/index";
import { boxToRegion, createPaperObjectService, deriveRegionLines, listPaperObjects, analysePdfPage } from "../../src/paperObjects/index";
import type { ILogger } from "../../src/ports/index.js";
import { LATEX, pendulumArxivSource, pendulumPages } from "./pendulumPaper";

const silent: ILogger = { log: async () => undefined, error: async () => undefined };

function service() {
  const equation = createEquationExtractor({
    sources: [pendulumArxivSource()],
    offers: { pix2tex: async () => "none", aiKey: () => false },
    logger: silent,
  });
  return createPaperObjectService({
    papers: async () => [],
    paperInfo: async () => ({ citeKey: "polczynski2026magnetic", title: "Magnetic pendulum" }),
    pages: async () => pendulumPages(),
    render: async () => new Uint8Array([137, 80, 78, 71]),
    equation,
    logger: silent,
  });
}

const latexOf = (markdown: string): string => /^\$\$\n([\s\S]*?)\n\$\$ \{#eq-/.exec(markdown)?.[1] ?? `(no LaTeX: ${markdown.split("\n")[0]})`;

describe("numbered equations of a paper's PDF", () => {
  it("lists every numbered equation, including one wider than 60% of the text block", () => {
    const labels = listPaperObjects(pendulumPages()).filter((o) => o.kind === "equation").map((o) => o.label);
    expect(labels).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("gives two neighbouring numbered equations each a box holding only its own number", () => {
    const pages = pendulumPages();
    const page1 = pages[0]!;
    const lines = analysePdfPage(page1).lines;
    for (const object of listPaperObjects(pages).filter((o) => o.kind === "equation" && o.page === 1)) {
      const text = deriveRegionLines(lines, boxToRegion(object.box, page1.width, page1.height)).map((l) => l.text).join("\n");
      const numbers = [...text.matchAll(/\((\d+)\)/g)].map((m) => m[1]);
      expect({ label: object.label, numbers }).toEqual({ label: object.label, numbers: [object.label] });
    }
  });

  it.each(["1", "2", "3"])("inserts its own LaTeX for Eq. (%s), not a neighbour's or an in-text reference's", async (label) => {
    const port = service();
    const object = (await port.list("paper")).find((o) => o.kind === "equation" && o.label === label)!;
    const inserted = await port.insert("paper", object, { assetName: "a1", takenLabels: [] });
    expect(inserted.via).toBe("arxiv");
    expect(inserted.markdown).toContain(`{#eq-polczynski2026magnetic-${label}}`);
    // The note holds the display alone, without the "," or "." of the paper's sentence.
    expect(latexOf(inserted.markdown)).toBe(LATEX[label]!.replace(/[,.]$/, ""));
  });
});
