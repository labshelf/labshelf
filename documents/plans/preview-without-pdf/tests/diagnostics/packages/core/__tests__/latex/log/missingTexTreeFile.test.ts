/** Verifies a missing TeX-tree file (an encoding definition, a font description) says how to find and install its package. */
import { parseTexLog } from "../../../src/latex/index";
import { deriveTexProblemClass } from "../../../src/latex/problems";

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
