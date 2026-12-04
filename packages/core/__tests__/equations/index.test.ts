/**
 * Regression (QA 0.0.4 G08 · qa_onb E1, E2): what the arXiv equation source answers for a box the reader drags, with the
 * box text built as the reader builds it (`textInRegion` over the page's pdf.js items). A "(n)" cross-reference in prose
 * is not an equation number, and a box over a numbered equation and the unnumbered display under it keeps both.
 * The source is built through the module index, as hosts build it.
 */
import { textInRegion, type TextItemLike } from "../../src/reader/dom/equationCrop.js";
import type { PdfRegion } from "../../src/reader/geometry.js";
import { LATEX, PAGE3_ITEMS, SCALES_LATEX, pendulumArxivSource } from "../paperObjects/pendulumPaper";

const items: TextItemLike[] = PAGE3_ITEMS.map((i) => ({ str: i.str, transform: [1, 0, 0, i.height, i.x, i.y], width: i.width, height: i.height }));

const request = (rect: PdfRegion) => ({ paperId: "polczynski2026magnetic", pageNumber: 3, rect, text: textInRegion(items, rect), png: new Uint8Array([1]) });

describe("the arXiv equation source on boxes dragged over a page", () => {
  it("E1 finds no equation in a box over two prose lines that cite Eq. (4) of another page", async () => {
    const rect = { x0: 50, x1: 545, yTop: 772, yBottom: 742 };
    expect(request(rect).text).toContain("Eq. (4) is transformed");
    const found = await pendulumArxivSource().read(request(rect), () => undefined);
    expect(found).toBeUndefined();
  });

  it("E2 keeps both equations of a box over Eq. (5) and the unnumbered display under it", async () => {
    const rect = { x0: 230, x1: 545, yTop: 718, yBottom: 658 };
    const found = await pendulumArxivSource().read(request(rect), () => undefined);
    expect(found?.latex).toContain(LATEX["5"]!.replace(/,$/, ""));
    expect(found?.latex).toContain(SCALES_LATEX.replace(/\.$/, ""));
  });
});
