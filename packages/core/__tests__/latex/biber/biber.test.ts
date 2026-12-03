/** Verifies a failed Biber run is explained by its real cause: version mismatch, not installed, its own error lines, or its last output. */
import { explainBiberFailure, extractBiberErrors } from "../../../src/latex/biber/biber";

const MISMATCH_BLG = [
  "[0] Config.pm:307> INFO - This is Biber 2.19",
  "[12] Biber.pm:131> ERROR - Found biblatex control file version 3.20, expected version 3.19",
].join("\n");

const MISMATCH = {
  message: "Biber and biblatex versions do not match (control file 3.20, Biber expects 3.19).",
  hint: "Update both from the same TeX Live release: `tlmgr update biber biblatex`.",
};

const NOT_INSTALLED = { message: "Biber is not installed.", hint: "Install it with `tlmgr install biber` or your system's biber package." };

describe("explainBiberFailure", () => {
  it("dg-c explains a control file version mismatch found in the .blg", () => {
    expect(explainBiberFailure(MISMATCH_BLG, "")).toContainEqual(MISMATCH);
  });

  it("dg-c explains a control file version mismatch found only in Biber's output", () => {
    const output = "Running 'biber main'\nERROR - Found biblatex control file version 3.20, expected version 3.19\nLatexmk: Error return from 'biber main'";
    expect(explainBiberFailure("", output)).toContainEqual(MISMATCH);
  });

  it("dg-c takes the versions from the line, not from a fixed pair", () => {
    const blg = "ERROR - Found biblatex control file version 3.8, expected version 3.7";
    expect(explainBiberFailure(blg, "")).toContainEqual({ ...MISMATCH, message: "Biber and biblatex versions do not match (control file 3.8, Biber expects 3.7)." });
  });

  it.each([
    ["a spawn failure", "ERROR - Biber could not run: spawn biber ENOENT"],
    ["the helper's spawn failure without the prefix", "Biber could not run: spawn biber ENOENT"],
    ["a shell lookup failure", "sh: biber: command not found"],
    ["a shell lookup failure without the shell name", "biber: command not found"],
    ["a Windows lookup failure", "'biber' is not recognized as an internal or external command,\noperable program or batch file."],
  ])("dg-d says Biber is not installed for %s", (_name, text) => {
    expect(explainBiberFailure("", `Running 'biber main'\n${text}\nLatexmk: Error return from 'biber main'`)).toContainEqual(NOT_INSTALLED);
  });

  it("dg-d does not claim Biber is missing when it ran and reported an error of its own", () => {
    const blg = "[9] Utils.pm:411> ERROR - Cannot find 'x.bib'!";
    expect(explainBiberFailure(blg, "")).not.toContainEqual(NOT_INSTALLED);
    expect(explainBiberFailure(blg, "").map((e) => e.message)).toContain("Cannot find 'x.bib'!");
  });

  it("dg-e reports a FATAL line of the .blg", () => {
    const blg = "[0] INFO - This is Biber 2.19\n[7] Biber.pm:99> FATAL - Cannot read control file 'main.bcf'";
    expect(explainBiberFailure(blg, "").map((e) => e.message)).toContain("Cannot read control file 'main.bcf'");
  });

  it("dg-e reports ERROR and FATAL lines together", () => {
    const blg = "ERROR - first problem\n[7] Biber.pm:99> FATAL - second problem";
    const messages = explainBiberFailure(blg, "").map((e) => e.message);
    expect(messages).toContain("first problem");
    expect(messages).toContain("second problem");
  });

  it("dg-e reports the last three non-empty lines of Biber's own output, with the .blg hint, when no ERROR or FATAL line exists", () => {
    const output = [
      "Latexmk: applying rule 'bibtex main'...",
      "Some latexmk noise before biber",
      "Running 'biber main'",
      "Biber line one",
      "Biber line two",
      "",
      "Biber line three",
      "Biber line four",
      "Biber line five",
      "Latexmk: Error return from 'biber main'",
      "Latexmk: Errors, so I did not complete making targets",
    ].join("\n");
    const result = explainBiberFailure("", output);
    const text = result.map((e) => e.message).join("\n");
    expect(text).toContain("Biber line three");
    expect(text).toContain("Biber line four");
    expect(text).toContain("Biber line five");
    expect(text).not.toContain("Biber line two");
    expect(text).not.toContain("Biber line one");
    expect(text).not.toContain("latexmk noise");
    expect(text).not.toContain("Latexmk:");
    expect(result.some((e) => e.hint === "The full Biber log is in main.blg.")).toBe(true);
  });

  it("names a job with a space by its whole quoted name, and a quoted path by its file", () => {
    const hint = (running: string): string | undefined =>
      explainBiberFailure("", `${running}\nBiber died\nLatexmk: Error return from 'biber x'`).find((e) => e.hint)?.hint;
    expect(hint(`Running 'biber "my paper"'`)).toBe("The full Biber log is in my paper.blg.");
    expect(hint(`Running 'biber --quiet "build/my paper"'`)).toBe("The full Biber log is in my paper.blg.");
    expect(hint(`Running 'biber build/main'`)).toBe("The full Biber log is in main.blg.");
  });

  it("dg-e keeps fewer than three lines as they are", () => {
    const output = "Running 'biber main'\nOnly line\nLatexmk: Error return from 'biber main'";
    const result = explainBiberFailure("", output);
    expect(result.map((e) => e.message).join("\n")).toContain("Only line");
  });

  it("dg-e returns nothing when there is no text at all", () => {
    expect(explainBiberFailure("", "")).toEqual([]);
  });
});

describe("extractBiberErrors with FATAL", () => {
  it("dg-e returns the message of a FATAL line next to the ERROR ones", () => {
    const blg = "[1] Biber.pm:1> FATAL - Cannot open 'main.bcf'\n[2] Utils.pm:3> ERROR - Cannot find 'x.bib'!\nFATAL - bare fatal\n[4] WARN - ignored";
    expect(extractBiberErrors(blg)).toEqual(["Cannot open 'main.bcf'", "Cannot find 'x.bib'!", "bare fatal"]);
  });
});
