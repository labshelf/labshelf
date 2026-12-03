// Verifies that Overfull \vbox problems get their own kind, apart from the \hbox ones (D10 overflow badges), and that a missing TeX-tree file says how to find and install its package.
import { parseTexLog } from "../../src/latex/index";
import { deriveTexProblemClass } from "../../src/latex/problems";

const head = "This is pdfTeX, Version 3.141592653-2.6-1.40.29 (TeX Live 2026)\n entering extended mode\n file:line:error style messages enabled.\n**talk.tex\n(./talk.tex\n";
const log = (...body: string[]): string => `${head}${body.join("\n")}\n)\nOutput written on talk.pdf (2 pages, 1000 bytes).\n`;

describe("parseTexLog Overfull boxes", () => {
  it("7.2a gives an Overfull \\vbox the kind overfullPage and the line it was detected at", () => {
    const problems = parseTexLog(log("", "Overfull \\vbox (12.3pt too high) detected at line 42", "[]", "", "[1]"), "pdflatex");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: "overfullPage", line: 42, file: "talk.tex", severity: "info" });
  });

  it("7.2a keeps the message of an Overfull \\vbox", () => {
    const problems = parseTexLog(log("", "Overfull \\vbox (12.3pt too high) detected at line 42", "[]", ""), "pdflatex");
    expect(problems[0]?.message).toBe("Content is 12.3pt too tall for the page.");
  });

  it("7.2a keeps the kind overfull for an Overfull \\hbox", () => {
    const problems = parseTexLog(log("", "Overfull \\hbox (109.55663pt too wide) in paragraph at lines 3--4", "[] ", " []", ""), "pdflatex");
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: "overfull", line: 3, file: "talk.tex", severity: "info", message: "A line sticks 109.6pt into the margin." });
  });

  it("7.2a tells a \\vbox and an \\hbox of the same log apart", () => {
    const problems = parseTexLog(log("", "Overfull \\hbox (10.0pt too wide) in paragraph at lines 3--4", "[] ", "", "Overfull \\vbox (12.3pt too high) detected at line 42", "[]", ""), "pdflatex");
    expect(problems.map((p) => [p.kind, p.line])).toEqual([["overfull", 3], ["overfullPage", 42]]);
  });

  it("7.2a takes the file of an Overfull \\vbox from the file stack", () => {
    const text = `${head}(./part.tex\n\nOverfull \\vbox (5.0pt too high) detected at line 7\n[]\n\n)\n)\nOutput written on talk.pdf (1 page, 1000 bytes).\n`;
    expect(parseTexLog(text, "pdflatex")[0]).toMatchObject({ kind: "overfullPage", line: 7, file: "part.tex" });
  });
});

const logWith = (lines: string[]): string => ["This is pdfTeX, Version 3.141592653", "(./main.tex", ...lines, ""].join("\n");

const FONTENC = [
  "! Package fontenc Error: Encoding file `ly1enc.def' not found.",
  "(fontenc)                You might have misspelt the name of the encoding.",
  "",
  "See the fontenc package documentation for explanation.",
  "Type  H <return>  for immediate help.",
  " ...                                              ",
  "",
  "l.5 \\usepackage[LY1]{fontenc}",
];

const tlmgrHint = (name: string): string =>
  `It ships with a TeX Live package that is not installed. Find it with \`tlmgr search --global --file /${name}\` and install that package, or install the full TeX Live scheme.`;

describe("missing TeX-tree files in a log", () => {
  it("dg-a names the missing encoding file with the tlmgr search hint", () => {
    const [problem] = parseTexLog(logWith(FONTENC), "pdflatex");
    expect(problem).toMatchObject({ severity: "error", message: 'File "ly1enc.def" not found.', hint: tlmgrHint("ly1enc.def") });
  });

  it("dg-a lets deriveTexProblemClass find ly1enc.def so the build can install it", () => {
    expect(deriveTexProblemClass(parseTexLog(logWith(FONTENC), "pdflatex"))).toEqual({ missingFile: "ly1enc.def" });
  });

  it("dg-a also accepts the straight-quote spelling of the encoding message", () => {
    const log = logWith(["! Package fontenc Error: Encoding file 't5enc.def' not found.", "", "l.5 \\usepackage[T5]{fontenc}"]);
    expect(parseTexLog(log, "pdflatex")[0]).toMatchObject({ message: 'File "t5enc.def" not found.', hint: tlmgrHint("t5enc.def") });
  });

  it.each(["lmodern.fd", "geometry.cfg", "article.clo", "babel-english.ldf", "cmr10.tfm", "8r.enc", "pdftex.map", "ptmr8a.pfb", "t1cmr.def"])(
    "dg-a gives %s the tlmgr search hint and keeps the message the build installer reads", (name) => {
      const log = logWith([`! LaTeX Error: File \`${name}' not found.`, "", "l.3 \\input{x}"]);
      const [problem] = parseTexLog(log, "pdflatex");
      expect(problem).toMatchObject({ message: `File "${name}" not found.`, hint: tlmgrHint(name) });
      expect(deriveTexProblemClass(parseTexLog(log, "pdflatex"))).toEqual({ missingFile: name });
    });

  it("dg-b keeps the package wording for a missing .sty", () => {
    const log = logWith(["! LaTeX Error: File `foo.sty' not found.", "", "Type X to quit or <RETURN> to proceed,", "", "l.3 \\usepackage{foo}"]);
    expect(parseTexLog(log, "pdflatex")[0]).toMatchObject({
      message: 'Package "foo" is not installed.',
      hint: "Install it with `tlmgr install foo`. The TeX Live package name is usually the file name.",
    });
  });

  it("dg-b keeps the document class wording for a missing .cls", () => {
    const log = logWith(["! LaTeX Error: File `ieeetran.cls' not found.", "", "l.1 \\documentclass{ieeetran}"]);
    expect(parseTexLog(log, "pdflatex")[0]).toMatchObject({
      message: 'Document class "ieeetran" is not installed.',
      hint: "Install it with `tlmgr install ieeetran`. The TeX Live package name is usually the file name.",
    });
  });

  it("dg-b keeps the folder hint for a file that is not part of the TeX tree", () => {
    const log = logWith(["! LaTeX Error: File `logo.png' not found.", "", "l.8 \\includegraphics{logo.png}"]);
    expect(parseTexLog(log, "pdflatex")[0]).toMatchObject({ message: 'File "logo.png" not found.', hint: "Paths are relative to the folder of the main file." });
  });

  it("dg-b keeps deriveTexProblemClass reading a missing .sty as <name>.sty", () => {
    const log = logWith(["! LaTeX Error: File `foo.sty' not found.", "", "l.3 \\usepackage{foo}"]);
    expect(deriveTexProblemClass(parseTexLog(log, "pdflatex"))).toEqual({ missingFile: "foo.sty" });
  });
});
