/** Verifies the command line of each engine keeps every output file in the build folder. */
import { createLatexBuildCommand } from "../../../src/latex/index";

describe("createLatexBuildCommand", () => {
  it("runs latexmk with the chosen engine, file:line errors and both output folders", () => {
    const { args } = createLatexBuildCommand({ engine: "lualatex", executable: "latexmk" }, "paper.tex", "/cache/p");
    expect(args).toEqual([
      "-norc", "-lualatex", "-interaction=nonstopmode", "-file-line-error", "-synctex=1", "-auxdir=/cache/p", "-outdir=/cache/p",
      "-f", "-e", "$bibtex_fudge = 0;", "-e", "$lualatex = 'lualatex -no-shell-escape -jobname=%R %O %P';", "paper.tex",
    ]);
    expect(createLatexBuildCommand({ engine: "pdflatex", executable: "latexmk" }, "m.tex", "/o").args[1]).toBe("-pdf");
    expect(createLatexBuildCommand({ engine: "xelatex", executable: "latexmk" }, "m.tex", "/o").args[1]).toBe("-xelatex");
  });

  it("passes \\includeonly through latexmk's pretex and forces the rebuild latexmk would skip", () => {
    const { args } = createLatexBuildCommand({ engine: "pdflatex", executable: "latexmk" }, "main.tex", "/o", { includeOnly: "ch/two" });
    expect(args).toEqual([
      "-norc", "-pdf", "-interaction=nonstopmode", "-file-line-error", "-synctex=1", "-auxdir=/o", "-outdir=/o",
      "-f", "-e", "$bibtex_fudge = 0;", "-e", "$pdflatex = 'pdflatex -no-shell-escape -jobname=%R %O %P';", "-g", "-pretex=\\includeonly{ch/two}", "main.tex",
    ]);
  });

  it("forces a full rebuild after a partial one without adding the pretex", () => {
    const { args } = createLatexBuildCommand({ engine: "pdflatex", executable: "latexmk" }, "main.tex", "/o", { force: true });
    expect(args).toContain("-g");
    expect(args.some((arg) => arg.startsWith("-pretex") || arg.startsWith("-usepretex"))).toBe(false);
  });

  it("loads the section state package before the document and before \\includeonly when asked", () => {
    const { args } = createLatexBuildCommand({ engine: "pdflatex", executable: "latexmk" }, "main.tex", "/o", { includeOnly: "ch/two", capturesSectionState: true });
    expect(args).toContain("-pretex=\\RequirePackage{labshelf-state}\\includeonly{ch/two}");
    expect(createLatexBuildCommand({ engine: "pdflatex", executable: "latexmk" }, "m.tex", "/o", { capturesSectionState: true }).args)
      .toContain("-pretex=\\RequirePackage{labshelf-state}");
  });

  it("runs biber through the host's command only when the host gives one", () => {
    const toolchain = { engine: "pdflatex" as const, executable: "latexmk" };
    expect(createLatexBuildCommand(toolchain, "m.tex", "/o").args.some((arg) => arg.startsWith("$biber"))).toBe(false);
    const { args } = createLatexBuildCommand(toolchain, "m.tex", "/o", { biber: { command: ["/opt/LabShelf Helper"], root: "/p" } });
    expect(args.slice(-3)).toEqual(["-e", "$biber = '\\'/opt/LabShelf Helper\\' \\'--biber\\' \\'--root\\' \\'/p\\' %O %S';", "m.tex"]);
  });

  it("runs bibtex in the main file's folder and searches the given folders for .bib files, so relative \\bibliography paths resolve", () => {
    const toolchain = { engine: "xelatex" as const, executable: "latexmk" };
    expect(createLatexBuildCommand(toolchain, "m.tex", "/o").args).toEqual(expect.arrayContaining(["-e", "$bibtex_fudge = 0;"]));
    expect(createLatexBuildCommand(toolchain, "m.tex", "/o", { bibInputs: "/p:" }).env).toEqual({ openout_any: "p", openin_any: "p", BIBINPUTS: "/p:" });
  });

  it("finishes the PDF after a failed bibliography step instead of stopping before it", () => {
    expect(createLatexBuildCommand({ engine: "xelatex", executable: "latexmk" }, "m.tex", "/o").args).toContain("-f");
  });

  it("ignores every latexmkrc, which latexmk would run as Perl", () => {
    expect(createLatexBuildCommand({ engine: "pdflatex", executable: "latexmk" }, "m.tex", "/o").args[0]).toBe("-norc");
  });

  it("runs every engine without shell escape and with TeX file access limited to the project and output folders", () => {
    for (const engine of ["pdflatex", "xelatex", "lualatex"] as const) {
      const { args, env } = createLatexBuildCommand({ engine, executable: "latexmk" }, "m.tex", "/o");
      expect(args).toContain(`$${engine} = '${engine} -no-shell-escape -jobname=%R %O %P';`);
      expect(env).toEqual({ openout_any: "p", openin_any: "p" });
    }
  });

  it("stops the engine at the first error only when asked", () => {
    const toolchain = { engine: "xelatex" as const, executable: "latexmk" };
    expect(createLatexBuildCommand(toolchain, "m.tex", "/o", { haltOnError: true }).args)
      .toContain("$xelatex = 'xelatex -no-shell-escape -halt-on-error -jobname=%R %O %P';");
    for (const options of [{}, { haltOnError: false }]) {
      expect(createLatexBuildCommand(toolchain, "m.tex", "/o", options).args.some((arg) => arg.includes("-halt-on-error"))).toBe(false);
    }
  });
});
