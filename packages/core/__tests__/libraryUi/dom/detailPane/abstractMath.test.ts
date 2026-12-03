// Tests how an abstract is split into text and TeX before the pane typesets the math.
import { renderAbstractTextHtml, splitAbstractMath } from "../../../../src/libraryUi/dom/detailPane/abstractMath";

describe("splitAbstractMath", () => {
  it("finds inline and display math in an arXiv abstract", () => {
    expect(splitAbstractMath("Let $p:X^{m+r}\\to Y^m$ be a map and $$I\\subset C^\\infty(Y)$$ done.")).toEqual([
      { kind: "text", text: "Let " },
      { kind: "math", tex: "p:X^{m+r}\\to Y^m", display: false, source: "$p:X^{m+r}\\to Y^m$" },
      { kind: "text", text: " be a map and " },
      { kind: "math", tex: "I\\subset C^\\infty(Y)", display: true, source: "$$I\\subset C^\\infty(Y)$$" },
      { kind: "text", text: " done." },
    ]);
  });

  it("reads \\( \\) and \\[ \\] delimiters", () => {
    expect(splitAbstractMath("a \\(x\\) b \\[y\\]").filter((p) => p.kind === "math")).toEqual([
      { kind: "math", tex: "x", display: false, source: "\\(x\\)" },
      { kind: "math", tex: "y", display: true, source: "\\[y\\]" },
    ]);
  });

  it("leaves prices and escaped dollars as text", () => {
    expect(splitAbstractMath("costs $5 and $10 today")).toEqual([{ kind: "text", text: "costs $5 and $10 today" }]);
    expect(splitAbstractMath("pay \\$3")).toEqual([{ kind: "text", text: "pay $3" }]);
  });

  it("escapes the text and the TeX in the HTML", () => {
    expect(renderAbstractTextHtml("a<b $x<y$")).toBe('a&lt;b <span class="abstract-math" data-tex="x&lt;y">$x&lt;y$</span>');
  });
});
