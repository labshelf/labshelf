import { labelLatex, labelMathJax, labelParts } from "../../src/drawing/drawingLabel";

describe("labelParts", () => {
  it("reads a dollar-free label as math unless it reads as words", () => {
    for (const math of ["A", "\\theta", "B^2", "-2", "a+b", "x + y", "H\\alpha"]) expect(labelParts(math)).toEqual([{ math: true, text: math }]);
    for (const text of ["Pendulum bob", "é", "bob é"]) expect(labelParts(text)).toEqual([{ math: false, text }]);
  });

  it("splits a label with $...$ into text and math, with \\$ and an unpaired $ as text", () => {
    expect(labelParts("Energy $E=mc^2$ é")).toEqual([{ math: false, text: "Energy " }, { math: true, text: "E=mc^2" }, { math: false, text: " é" }]);
    expect(labelParts("costs \\$5 or $x$")).toEqual([{ math: false, text: "costs $5 or " }, { math: true, text: "x" }]);
    expect(labelParts("costs $5")).toEqual([{ math: false, text: "costs $5" }]);
  });
});

describe("labelLatex", () => {
  it("escapes the text and keeps the math", () => {
    expect(labelLatex("Energy $E=\\frac{1}{2}m$ é")).toBe("Energy $E=\\frac{1}{2}m$ é");
    expect(labelLatex("costs $5 & 10%")).toBe("costs \\$5 \\& 10\\%");
    expect(labelLatex("\\alpha")).toBe("$\\alpha$");
    expect(labelLatex("Pendulum bob")).toBe("Pendulum bob");
  });
});

describe("labelMathJax", () => {
  it("passes a math label as is and wraps any other in \\text with MathJax's text escapes", () => {
    expect(labelMathJax("\\alpha")).toBe("\\alpha");
    expect(labelMathJax("Pendulum bob")).toBe("\\text{Pendulum bob}");
    expect(labelMathJax("Energy $E=mc^2$ é")).toBe("\\text{Energy $E=mc^2$ é}");
    expect(labelMathJax("a ~ b ^ c \\$ d $x$")).toBe("\\text{a $\\unicode{x7E}$ b $\\unicode{x5E}$ c \\$ d $x$}");
  });
});
