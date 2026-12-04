/** Verifies the transcript reader on the shapes real logs take: wrapped lines, nested files, unknown messages. */
import { parseTexLog } from "../../../src/latex/index";

const wrapped = (text: string): string => text.match(/.{1,79}/g)!.join("\n");

describe("TeX log reading", () => {
  it("joins lines TeX broke at 79 characters", () => {
    const warning = "LaTeX Warning: Reference `a-very-long-label-name-that-goes-past-the-wrap-width' on page 1 undefined on input line 42.";
    const fixed = `(./main.tex\n${wrapped(warning)}\n`;
    expect(fixed.split("\n")[1]).toHaveLength(79);
    expect(parseTexLog(fixed, "pdflatex")[0]).toMatchObject({ file: "main.tex", line: 42 });
  });

  it("ignores parentheses that are not files and returns to the outer file after a nested one closes", () => {
    const log = ["(./main.tex (HO) (./chapters/a.tex", ")", "! Undefined control sequence.", "l.9 \\oops", ""].join("\n");
    expect(parseTexLog(log, "xelatex")[0]).toMatchObject({ file: "main.tex", line: 9, message: "Unknown command \\oops." });
  });

  it("does not let parentheses inside an overfull box's text move the file stack", () => {
    const log = ["(./main.tex", "Overfull \\hbox (1.0pt too wide) in paragraph at lines 3--4", "[]\\OT1/cmr/m/n/10 text (open", "", "! Undefined control sequence.", "l.6 \\x", ""].join("\n");
    expect(parseTexLog(log, "xelatex").map((p) => p.file)).toEqual(["main.tex", "main.tex"]);
  });

  it("keeps TeX's words for an error it has no explanation for", () => {
    const log = ["(./main.tex", "! Package babel Error: Unknown option `klingon'.", "(babel)                The possible reason is a typo.", "l.4 \\begin{document}", ""].join("\n");
    expect(parseTexLog(log, "pdflatex")).toEqual([{
      severity: "error", message: "Package babel: Unknown option `klingon'. The possible reason is a typo.", file: "main.tex", line: 4,
    }]);
  });

  it("tells a pdfLaTeX user that \\directlua needs LuaLaTeX", () => {
    const log = ["(main.tex", "! Undefined control sequence.", "l.5 \\directlua", "              {tex.print(1)}", ""].join("\n");
    expect(parseTexLog(log, "pdflatex")[0]!.hint).toBe("\\directlua needs LuaLaTeX. Switch the compiler to LuaLaTeX.");
  });

  it("keeps the emergency stop when it is the only error", () => {
    expect(parseTexLog("./main.tex:3: Emergency stop.\n", "pdflatex")).toEqual([
      { severity: "error", message: "Emergency stop.", file: "main.tex", line: 3 },
    ]);
  });
  it("counts a pdfLaTeX missing character it cannot name and keeps each font apart", () => {
    const log = ["(./main.tex", "Missing character: There is no \uFFFD in font cmr10!", "Missing character: There is no \uFFFD in font cmr10!", "Missing character: There is no 😀 (U+1F600) in font [lmroman10-regular]:mapping=tex-text;!", ")"].join("\n");
    expect(parseTexLog(log, "pdflatex").map((p) => [p.message, p.subject])).toEqual([
      ["2 characters are not in font cmr10 and are missing from the PDF.", ""],
      ["1 character is not in font lmroman10-regular and is missing from the PDF: 😀", "😀"],
    ]);
  });

  it("ignores characters TeX drops in nullfont, which is no real font (tikzposter's preamble typesets some there)", () => {
    const log = ["(./main.tex", "Missing character: There is no 1 in font nullfont!", "Missing character: There is no = in font nullfont!", "Missing character: There is no 1 in font nullfont!", ")"].join("\n");
    expect(parseTexLog(log, "xelatex")).toEqual([]);
  });

  it("joins a missing-character line XeTeX wrapped at 79 characters, an astral character counting once", () => {
    const line = "Missing character: There is no 😀 (U+1F600) in font [lmroman10-regular]:mapping=tex-text;!";
    const chars = Array.from(line);
    const log = `(./main.tex\n${chars.slice(0, 79).join("")}\n${chars.slice(79).join("")}\n)`;
    expect(parseTexLog(log, "xelatex")).toMatchObject([{ kind: "missingCharacter", subject: "😀", file: "main.tex" }]);
  });

  it("explains the error \\tracinglostchars=3 makes of a missing character", () => {
    const log = ["(./main.tex", "./main.tex:4: Missing character: There is no α (U+03B1) in font [lmroman10-regu", "lar]:mapping=tex-text;.", "l.4 α", ""].join("\n");
    expect(parseTexLog(log, "xelatex")[0]).toMatchObject({ severity: "error", line: 4, message: "Character α (U+03B1) is not in font lmroman10-regular." });
  });
});
