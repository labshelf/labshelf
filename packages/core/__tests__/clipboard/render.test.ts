import { combineFlavours, equationFlavours, paperFlavours, quoteFlavours, readClip, writeClipFlavours, type ClipPaper } from "../../src/clipboard/index.js";

const paper: ClipPaper = { id: "p1", citeKey: "vaswani2017", title: "Attention Is All You Need", authors: ["Ashish Vaswani", "Noam Shazeer", "Niki Parmar"], year: 2017, doi: "10.5555/3295222" };

describe("quoteFlavours", () => {
  it("writes the quote with its linked author-year citation and page, and the passage alone as plain text", () => {
    const flavours = quoteFlavours({ kind: "quote", paper, text: "be-\ntween <b>two</b> & more", page: 4 });
    expect(flavours.plain).toBe("between <b>two</b> & more");
    expect(flavours.html).toBe(
      "<p>“between &lt;b&gt;two&lt;/b&gt; &amp; more” (<a href=\"https://doi.org/10.5555/3295222\">Vaswani et al., 2017</a>, p. 4)</p>",
    );
  });

  it("keeps the citation plain without a DOI and omits the page when there is none", () => {
    const { doi: _doi, ...bare } = paper;
    const flavours = quoteFlavours({ kind: "quote", paper: bare, text: "x" });
    expect(flavours.html).toBe("<p>“x” (Vaswani et al., 2017)</p>");
  });

  it("escapes quotes in the DOI link and in the citation", () => {
    const flavours = quoteFlavours({ kind: "quote", paper: { ...paper, doi: "10.1/\"x\"", authors: [], title: "A <T>" }, text: "x", page: 1 });
    expect(flavours.html).toContain("href=\"https://doi.org/10.1/&quot;x&quot;\"");
    expect(flavours.html).toContain("A &lt;T&gt;, 2017");
  });

  it("normalizes the quote in the payload and keeps the page and box", () => {
    const box = { x: 0.1, y: 0.2, w: 0.3, h: 0.1 };
    const { clip } = quoteFlavours({ kind: "quote", paper, text: "a\n  b", page: 2, box });
    expect(clip.items).toEqual([{ kind: "quote", paper, text: "a b", page: 2, box }]);
  });
});

describe("equationFlavours", () => {
  const item = { kind: "equation" as const, tex: "a < b & c", paper, page: 3 };

  it("uses the MathML element as the html and the TeX as plain text", () => {
    const mathml = "<math display=\"block\" xmlns=\"http://www.w3.org/1998/Math/MathML\"><mi>a</mi></math>";
    const flavours = equationFlavours(item, mathml);
    expect(flavours.html).toBe(mathml);
    expect(flavours.plain).toBe("a < b & c");
    expect(flavours.clip.items).toEqual([item]);
  });

  it("falls back to an escaped pre without MathML", () => {
    expect(equationFlavours(item).html).toBe("<pre>a &lt; b &amp; c</pre>");
  });
});

describe("paperFlavours", () => {
  it("writes the APA reference with the title in italics, and the reference as plain text", () => {
    const flavours = paperFlavours({ kind: "paper", paper });
    expect(flavours.plain).toBe("Vaswani, A., Shazeer, N., & Parmar, N. (2017). Attention Is All You Need. https://doi.org/10.5555/3295222");
    expect(flavours.html).toBe("<p>Vaswani, A., Shazeer, N., &amp; Parmar, N. (2017). <i>Attention Is All You Need</i>. https://doi.org/10.5555/3295222</p>");
  });

  it("takes a full reference and italicizes its venue", () => {
    const flavours = paperFlavours({ kind: "paper", paper }, "Vaswani, A. (2017). Attention. Nature, 12(3), 1–9.", "Nature");
    expect(flavours.html).toBe("<p>Vaswani, A. (2017). Attention. <i>Nature</i>, 12(3), 1–9.</p>");
  });
});

describe("combineFlavours", () => {
  it("joins items in order and survives a write and read round trip", () => {
    const a = paperFlavours({ kind: "paper", paper });
    const b = paperFlavours({ kind: "paper", paper: { ...paper, citeKey: "other2020", title: "Other" } }, "Other ref.");
    const combined = combineFlavours([a, b]);
    expect(combined.clip.items).toHaveLength(2);
    expect(combined.plain).toBe(`${a.plain}\nOther ref.`);
    expect(combined.html).toBe(a.html + b.html);
    const store = new Map<string, string>();
    const data = { getData: (type: string) => store.get(type) ?? "", setData: (type: string, value: string) => { store.set(type, value); } };
    writeClipFlavours(data, combined);
    expect(readClip(data)).toEqual(combined.clip);
  });
});
