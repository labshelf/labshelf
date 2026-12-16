// Pins what the page's LaTeX compiler reads from a project and its logs: paths as TeX sees them, when BibTeX, Biber and another pass are due, and the problems.
import {
  asksForRerun, deriveBiberFiles, deriveBibliographyProblems, deriveLatexJob, deriveLatexProblems, missingFiles, nestedAuxFiles, readBibtexRequest, readPreamble, repairBiberText,
} from "../../../src/runtimes/latex/latexInputs";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("deriveLatexJob", () => {
  it("names every file from the main file's folder, and maps TeX's names back to the project's", () => {
    const job = deriveLatexJob("talks/x/slides.tex", new Map([["talks/x/slides.tex", bytes("a")], ["talks/x/fig/a.png", bytes("b")], ["refs.bib", bytes("c")], ["talks/shared.tex", bytes("d")]]));
    expect([job.main, job.stem]).toEqual(["slides.tex", "slides"]);
    expect([...job.files.keys()]).toEqual(["slides.tex", "fig/a.png", "../../refs.bib", "../shared.tex"]);
    expect(job.toProjectPath("../shared.tex")).toBe("talks/shared.tex");
    expect(job.toProjectPath("missing.tex")).toBe("talks/x/missing.tex");
    expect(job.toProjectPath("/texmf/tex/latex/base/article.cls")).toBe("talks/x/slides.tex");
  });

  it("keeps the paths of a project whose main file is at its root", () => {
    expect([...deriveLatexJob("main.tex", new Map([["main.tex", bytes("")], ["ch/one.tex", bytes("")]])).files.keys()]).toEqual(["main.tex", "ch/one.tex"]);
  });
});

describe("a main file TeX cannot take by its name", () => {
  it("compiles under a plain name, and problems still name the file", () => {
    const job = deriveLatexJob("a/meu artigo.tex", new Map([["a/meu artigo.tex", bytes("x")]]));
    expect([job.main, job.stem, [...job.files.keys()]]).toEqual(["labshelf-main.tex", "labshelf-main", ["meu artigo.tex", "labshelf-main.tex"]]);
    expect(job.toProjectPath("labshelf-main.tex")).toBe("a/meu artigo.tex");
  });
});

describe("the bibliography", () => {
  const aux = "\\citation{a}\n\\bibstyle{plain}\n\\bibdata{refs, more.bib}\n\\@input{ch/two.aux}\n\\newlabel{s}{{1}{1}}";

  it("reads what BibTeX needs, and ignores the rest of the .aux", () => {
    const request = readBibtexRequest(aux);
    expect(request?.databases).toEqual(["refs.bib", "more.bib"]);
    expect(readBibtexRequest(aux.replace("{{1}{1}}", "{{2}{9}}"))?.control).toBe(request?.control);
    expect(readBibtexRequest(`${aux}\n\\citation{b}`)?.control).not.toBe(request?.control);
    expect(readBibtexRequest("\\relax")).toBeUndefined();
    expect(nestedAuxFiles(aux)).toEqual(["ch/two.aux"]);
  });

  it("renames the databases above the main file's folder for Biber, in the .bcf too", () => {
    const { bcf, files } = deriveBiberFiles(bytes("<bcf:datasource>../../refs.bib</bcf:datasource><bcf:datasource>own.bib</bcf:datasource>"),
      new Map([["../../refs.bib", bytes("r")], ["own.bib", bytes("o")], ["main.tex", bytes("t")]]));
    expect(new TextDecoder().decode(bcf)).toBe("<bcf:datasource>_parent/refs.bib</bcf:datasource><bcf:datasource>own.bib</bcf:datasource>");
    expect(Object.keys(files)).toEqual(["_parent/refs.bib", "own.bib"]);
  });

  it("reports the errors of each tool's log", () => {
    expect(deriveBibliographyProblems("bibtex", "This is BibTeX\nI couldn't open database file refs.bib\n---line 3 of file main.aux")).toEqual([
      { severity: "error", kind: "bibliography", message: "I couldn't open database file refs.bib" }, { severity: "error", kind: "bibliography", message: "---line 3 of file main.aux" },
    ]);
    expect(deriveBibliographyProblems("biber", "INFO - This is Biber 2.22\nERROR - Cannot find 'refs.bib'!")).toEqual([expect.objectContaining({ severity: "error", message: expect.stringContaining("refs.bib") })]);
  });
});

describe("repairBiberText", () => {
  // What Biber's WebAssembly build writes for a character it decoded from a macro: its UTF-8 bytes, each taken for a character.
  const twice = (text: string): string => String.fromCharCode(...bytes(text));

  it("restores the characters Biber decoded from macros, accents joined to their letters", () => {
    expect(repairBiberText(`family={Brand{a${twice("\u0303")}}o}, given={Zo{e${twice("\u0308")}}}`)).toBe("family={Brand{\u00e3}o}, given={Zo{\u00eb}}");
    expect(repairBiberText(["\u00f8", "\u00df", "\u0142", "\u00c6", "\u0131", "\u2013"].map(twice).join(" "))).toBe("\u00f8 \u00df \u0142 \u00c6 \u0131 \u2013");
  });

  it("leaves text that is already right alone", () => {
    const right = "Jo\u00e3o M\u00fcller, IRM\u00c3 \u00c9COLE\u00bb, CAF\u00c9\u00a0NOIR, \u6f22\u5b57 \u2014 \u0141ukasz";
    expect(repairBiberText(right)).toBe(right);
  });
});

describe("asksForRerun", () => {
  it.each([
    "LaTeX Warning: Label(s) may have changed. Rerun to get cross-references right.",
    "(rerunfilecheck)                Rerun to get outlines right",
    "(biblatex)                and rerun LaTeX afterwards.",
    "Package longtable Warning: Table widths have changed. Rerun\nLaTeX.",
  ])("hears %j", (log) => { expect(asksForRerun(log)).toBe(true); });

  it("does not take a package's name for a request", () => {
    expect(asksForRerun("Package: rerunfilecheck 2022-07-10 v1.10 Rerun checks for auxiliary files (HO)")).toBe(false);
  });
});

describe("deriveLatexProblems", () => {
  it("reads errors and warnings from the log, located in the source", () => {
    const log = ["(./main.tex", "./main.tex:5: Undefined control sequence.", "l.5 \\foo", "", "LaTeX Warning: Reference `sec:x' on page 1 undefined on input line 7.", ")"].join("\n");
    const problems = deriveLatexProblems(log, "pdflatex", true);
    expect(problems).toContainEqual(expect.objectContaining({ severity: "error", message: expect.stringMatching(/^Unknown command \\foo\./), file: "main.tex", line: 5 }));
    expect(problems.some((problem) => problem.severity === "warning")).toBe(true);
  });

  it("says a missing package or class is not in TeX Live, with no word of installing it", () => {
    const log = ["(./main.tex", "! LaTeX Error: File `nosuch.sty' not found.", "", "! LaTeX Error: File `nosuch.cls' not found.", ")"].join("\n");
    const problems = deriveLatexProblems(log, "pdflatex", false);
    expect(problems.map((problem) => problem.message)).toEqual(expect.arrayContaining(['Package "nosuch" is not in TeX Live.', 'Document class "nosuch" is not in TeX Live.']));
    expect(JSON.stringify(problems)).not.toMatch(/tlmgr|not installed/);
  });

  it("says a package TeX Live has could not be downloaded", () => {
    const log = "(./main.tex\n! LaTeX Error: File `tikz.sty' not found.\n)";
    expect(missingFiles(log, "pdflatex")).toEqual(["tikz.sty"]);
    expect(deriveLatexProblems(log, "pdflatex", false, new Set(["tikz.sty"]))[0]).toMatchObject({ message: 'Package "tikz" could not be downloaded.', hint: expect.stringContaining("connection") });
  });

  it("answers one error when the run made no PDF and the log names no problem", () => {
    expect(deriveLatexProblems("", "pdflatex", false)).toEqual([{ severity: "error", message: "LaTeX stopped without a PDF and its log names no error." }]);
    expect(deriveLatexProblems("", "pdflatex", true)).toEqual([]);
  });
});

it("reads the preamble, the whole file when it has no body", () => {
  expect(readPreamble("\\usepackage{a}\\begin{document}b")).toBe("\\usepackage{a}");
  expect(readPreamble("only")).toBe("only");
});
