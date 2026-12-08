// Tests that Word equations (OMML) convert to the expected LaTeX, element by element.
import { ommlToLatex } from "../../../src/clipboard";

const math = (body: string): string => `<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">${body}</m:oMath>`;
const r = (text: string, props = ""): string => `<m:r>${props === "" ? "" : `<m:rPr>${props}</m:rPr>`}<m:t>${text}</m:t></m:r>`;
const e = (body: string): string => `<m:e>${body}</m:e>`;

const CASES: Array<[string, string, string]> = [
  ["run text", r("a+b"), "a+b"],
  ["E=mc^2", `${r("E=m")}<m:sSup>${e(r("c"))}<m:sup>${r("2")}</m:sup></m:sSup>`, "E=mc^{2}"],
  ["fraction", `<m:f><m:num>${r("a")}</m:num><m:den>${r("b")}</m:den></m:f>`, "\\frac{a}{b}"],
  ["linear fraction", `<m:f><m:fPr><m:type m:val="lin"/></m:fPr><m:num>${r("1")}</m:num><m:den>${r("2")}</m:den></m:f>`, "\\frac{1}{2}"],
  ["skewed fraction", `<m:f><m:fPr><m:type m:val="skw"/></m:fPr><m:num>${r("x")}</m:num><m:den>${r("y")}</m:den></m:f>`, "\\frac{x}{y}"],
  ["subscript", `<m:sSub>${e(r("x"))}<m:sub>${r("i")}</m:sub></m:sSub>`, "x_{i}"],
  ["sub-superscript", `<m:sSubSup>${e(r("x"))}<m:sub>${r("i")}</m:sub><m:sup>${r("2")}</m:sup></m:sSubSup>`, "x_{i}^{2}"],
  ["long base in braces", `<m:sSup>${e(r("ab"))}<m:sup>${r("n")}</m:sup></m:sSup>`, "{ab}^{n}"],
  ["prescript", `<m:sPre><m:sub>${r("1")}</m:sub><m:sup>${r("2")}</m:sup>${e(r("X"))}</m:sPre>`, "{}_{1}^{2}X"],
  ["square root", `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>${e(r("x"))}</m:rad>`, "\\sqrt{x}"],
  ["nth root", `<m:rad><m:deg>${r("3")}</m:deg>${e(r("x"))}</m:rad>`, "\\sqrt[3]{x}"],
  ["sum with limits", `<m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${r("i=1")}</m:sub><m:sup>${r("n")}</m:sup>${e(r("i"))}</m:nary>`, "\\sum_{i=1}^{n}i"],
  ["default integral", `<m:nary><m:sub>${r("0")}</m:sub><m:sup>${r("1")}</m:sup>${e(r("f"))}</m:nary>`, "\\int_{0}^{1}f"],
  ["product, hidden limits", `<m:nary><m:naryPr><m:chr m:val="∏"/><m:subHide m:val="1"/><m:supHide m:val="1"/></m:naryPr><m:sub/><m:sup/>${e(r("x"))}</m:nary>`, "\\prod x"],
  ["contour integral", `<m:nary><m:naryPr><m:chr m:val="∮"/></m:naryPr><m:sub>${r("C")}</m:sub><m:sup/>${e(r("F"))}</m:nary>`, "\\oint_{C}F"],
  ["double integral", `<m:nary><m:naryPr><m:chr m:val="∬"/></m:naryPr><m:sub/><m:sup/>${e(r("g"))}</m:nary>`, "\\iint g"],
  ["parentheses", `<m:d>${e(r("x+1"))}</m:d>`, "\\left(x+1\\right)"],
  ["brackets with separator", `<m:d><m:dPr><m:begChr m:val="["/><m:sepChr m:val=","/><m:endChr m:val="]"/></m:dPr>${e(r("a"))}${e(r("b"))}</m:d>`, "\\left[a,b\\right]"],
  ["braces", `<m:d><m:dPr><m:begChr m:val="{"/><m:endChr m:val="}"/></m:dPr>${e(r("x"))}</m:d>`, "\\left\\{x\\right\\}"],
  ["default separator", `<m:d>${e(r("a"))}${e(r("b"))}</m:d>`, "\\left(a\\middle|b\\right)"],
  ["angle brackets", `<m:d><m:dPr><m:begChr m:val="⟨"/><m:endChr m:val="⟩"/></m:dPr>${e(r("ψ"))}</m:d>`, "\\left\\langle\\psi\\right\\rangle"],
  ["open delimiter only", `<m:d><m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/></m:dPr>${e(r("x"))}</m:d>`, "\\left\\{x\\right."],
  ["squared group", `<m:sSup>${e(`<m:d>${e(r("a+b"))}</m:d>`)}<m:sup>${r("2")}</m:sup></m:sSup>`, "\\left(a+b\\right)^{2}"],
  ["sin", `<m:func><m:fName>${r("sin", "<m:sty m:val=\"p\"/>")}</m:fName>${e(r("x"))}</m:func>`, "\\sin x"],
  ["log with argument in parentheses", `<m:func><m:fName>${r("log")}</m:fName>${e(`<m:d>${e(r("n"))}</m:d>`)}</m:func>`, "\\log\\left(n\\right)"],
  ["unknown function name", `<m:func><m:fName>${r("sgn")}</m:fName>${e(r("x"))}</m:func>`, "\\operatorname{sgn}x"],
  ["limit", `<m:func><m:fName><m:limLow>${e(r("lim", "<m:sty m:val=\"p\"/>"))}<m:lim>${r("n→∞")}</m:lim></m:limLow></m:fName>${e(r("a"))}</m:func>`, "\\lim_{n\\to\\infty}a"],
  ["lower limit over plain text", `<m:limLow>${e(r("x"))}<m:lim>${r("0")}</m:lim></m:limLow>`, "\\underset{0}{x}"],
  ["upper limit", `<m:limUpp>${e(r("x"))}<m:lim>${r("def")}</m:lim></m:limUpp>`, "\\overset{def}{x}"],
  ["hat (default accent)", `<m:acc>${e(r("x"))}</m:acc>`, "\\hat{x}"],
  ["bar accent", `<m:acc><m:accPr><m:chr m:val="̅"/></m:accPr>${e(r("x"))}</m:acc>`, "\\bar{x}"],
  ["tilde accent", `<m:acc><m:accPr><m:chr m:val="̃"/></m:accPr>${e(r("y"))}</m:acc>`, "\\tilde{y}"],
  ["dot accent", `<m:acc><m:accPr><m:chr m:val="̇"/></m:accPr>${e(r("x"))}</m:acc>`, "\\dot{x}"],
  ["double dot accent", `<m:acc><m:accPr><m:chr m:val="̈"/></m:accPr>${e(r("x"))}</m:acc>`, "\\ddot{x}"],
  ["vector accent", `<m:acc><m:accPr><m:chr m:val="⃗"/></m:accPr>${e(r("v"))}</m:acc>`, "\\vec{v}"],
  ["overbar", `<m:bar><m:barPr><m:pos m:val="top"/></m:barPr>${e(r("AB"))}</m:bar>`, "\\overline{AB}"],
  ["underbar (default)", `<m:bar>${e(r("x"))}</m:bar>`, "\\underline{x}"],
  ["underbrace", `<m:groupChr>${e(r("a+b"))}</m:groupChr>`, "\\underbrace{a+b}"],
  ["overbrace", `<m:groupChr><m:groupChrPr><m:chr m:val="⏞"/><m:pos m:val="top"/></m:groupChrPr>${e(r("a+b"))}</m:groupChr>`, "\\overbrace{a+b}"],
  ["underbrace with label", `<m:limLow>${e(`<m:groupChr>${e(r("x+y"))}</m:groupChr>`)}<m:lim>${r("n")}</m:lim></m:limLow>`, "\\underbrace{x+y}_{n}"],
  ["matrix", `<m:m><m:mr>${e(r("a"))}${e(r("b"))}</m:mr><m:mr>${e(r("c"))}${e(r("d"))}</m:mr></m:m>`, "\\begin{matrix}a & b \\\\ c & d\\end{matrix}"],
  ["pmatrix", `<m:d>${e(`<m:m><m:mr>${e(r("1"))}${e(r("0"))}</m:mr><m:mr>${e(r("0"))}${e(r("1"))}</m:mr></m:m>`)}</m:d>`, "\\begin{pmatrix}1 & 0 \\\\ 0 & 1\\end{pmatrix}"],
  ["bmatrix", `<m:d><m:dPr><m:begChr m:val="["/><m:endChr m:val="]"/></m:dPr>${e(`<m:m><m:mr>${e(r("x"))}</m:mr></m:m>`)}</m:d>`, "\\begin{bmatrix}x\\end{bmatrix}"],
  ["equation array", `<m:eqArr>${e(r("x&=1"))}${e(r("y&=2"))}</m:eqArr>`, "\\begin{aligned}x&=1 \\\\ y&=2\\end{aligned}"],
  ["box", `<m:box>${e(r("x"))}</m:box>`, "x"],
  ["border box", `<m:borderBox>${e(r("E"))}</m:borderBox>`, "\\boxed{E}"],
  ["Greek and symbols", r("α≤β≠γ±δ×ε·∞"), "\\alpha\\le\\beta\\ne\\gamma\\pm\\delta\\times\\varepsilon\\cdot\\infty"],
  ["Greek before a letter", r("αx"), "\\alpha x"],
  ["arrows and sets", r("x→y∈A∂∇"), "x\\to y\\in A\\partial\\nabla"],
  ["math italic letters", r("𝑥+𝑦=ℎ"), "x+y=h"],
  ["upright word", r("max", "<m:sty m:val=\"p\"/>") + r("velocity", "<m:sty m:val=\"p\"/>"), "\\max\\mathrm{velocity}"],
  ["upright single letter", r("d", "<m:sty m:val=\"p\"/>") + r("x"), "dx"],
  ["normal text", r("if ", "<m:nor/>"), "\\text{if }"],
  ["double-struck", r("R", "<m:scr m:val=\"double-struck\"/><m:sty m:val=\"p\"/>"), "\\mathbb{R}"],
  ["specials escaped", r("{x}%"), "\\{x\\}\\%"],
  ["unknown element recurses", `<m:phant>${e(r("x"))}</m:phant><m:foo>${r("y")}</m:foo>`, "xy"],
];

describe("ommlToLatex", () => {
  it.each(CASES)("D2 %s", (_name, body, expected) => { expect(ommlToLatex(math(body))).toBe(expected); });

  it("D2 reads the HTML form Word pastes (text in spans, no m:t)", () => {
    expect(ommlToLatex(`<m:oMath><i><span style='font-family:"Cambria Math"'><m:r>x</m:r></span></i><m:r><m:rPr><m:sty m:val="p"/></m:rPr><span>+1</span></m:r></m:oMath>`)).toBe("x+1");
  });
  it("D2 joins the equations of an oMathPara", () => {
    expect(ommlToLatex(`<m:oMathPara>${math(r("a=1"))}${math(r("b=2"))}</m:oMathPara>`)).toBe("a=1 \\\\ b=2");
  });
  it("D2 decodes entities in values", () => {
    expect(ommlToLatex(math(`<m:nary><m:naryPr><m:chr m:val="&#8721;"/></m:naryPr><m:sub/><m:sup/>${e(r("a&lt;b"))}</m:nary>`))).toBe("\\sum a<b");
  });
  it.each(["", "<m:oMath>", "<m:f><m:num>", "not xml at all < >"])("never throws on %j", (omml) => {
    expect(() => ommlToLatex(omml)).not.toThrow();
  });
});
