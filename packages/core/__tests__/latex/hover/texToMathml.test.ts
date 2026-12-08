import { texToMathml } from "../../../src/latex/hover/texToMathml.js";

describe("texToMathml", () => {
  it("converts display math to a block math element in the MathML namespace", () => {
    const mathml = texToMathml("\\frac{a}{b}", true);
    expect(mathml).toMatch(/^<math [^>]*xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML"/);
    expect(mathml).toContain("display=\"block\"");
    expect(mathml).toContain("<mfrac>");
  });

  it("converts the same labelled equation twice", () => {
    expect(() => { texToMathml("x \\label{a}", true); texToMathml("x \\label{a}", true); }).not.toThrow();
  });

  it("throws the TeX error for input that does not parse", () => {
    expect(() => texToMathml("\\frac{a", true)).toThrow(Error);
  });
});
