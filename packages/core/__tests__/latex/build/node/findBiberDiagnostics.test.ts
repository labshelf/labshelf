/** Verifies a failed biber step becomes problems that say what failed and how to fix it, instead of "see main.blg". */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { findBiberProblems } from "../../../../src/latex/node/run";

const FAILED = "Latexmk: Error return from 'biber /o/main'\nLatexmk: Errors, so I did not complete making targets";

describe("findBiberProblems diagnostics", () => {
  let outDir: string;
  beforeEach(() => { outDir = fs.mkdtempSync(path.join(os.tmpdir(), "biber-diagnostics-")); });
  afterEach(() => fs.rmSync(outDir, { recursive: true, force: true }));

  it("dg-c reports the control file version mismatch with its hint", async () => {
    fs.writeFileSync(path.join(outDir, "main.blg"), "[0] INFO - This is Biber 2.19\n[5] Biber.pm:1> ERROR - Found biblatex control file version 3.20, expected version 3.19\n");
    expect(await findBiberProblems(FAILED, outDir, "main", "/p/main.tex")).toContainEqual({
      severity: "error",
      message: "Biber: Biber and biblatex versions do not match (control file 3.20, Biber expects 3.19).",
      hint: "Update both from the same TeX Live release: `tlmgr update biber biblatex`.",
      file: "/p/main.tex",
    });
  });

  it("dg-d reports a spawn failure as Biber not being installed", async () => {
    const output = `ERROR - Biber could not run: spawn biber ENOENT\n${FAILED}`;
    expect(await findBiberProblems(output, outDir, "main", "/m.tex")).toContainEqual({
      severity: "error",
      message: "Biber: Biber is not installed.",
      hint: "Install it with `tlmgr install biber` or your system's biber package.",
      file: "/m.tex",
    });
  });

  it("dg-d reports a shell lookup failure as Biber not being installed", async () => {
    const output = `Running 'biber main'\nsh: biber: command not found\n${FAILED}`;
    const problems = await findBiberProblems(output, outDir, "main", "/m.tex");
    expect(problems).toContainEqual({
      severity: "error",
      message: "Biber: Biber is not installed.",
      hint: "Install it with `tlmgr install biber` or your system's biber package.",
      file: "/m.tex",
    });
    expect(problems.map((p) => p.message).join("\n")).not.toContain("see main.blg");
  });

  it("dg-e reports a FATAL line of the .blg", async () => {
    fs.writeFileSync(path.join(outDir, "main.blg"), "[0] INFO - This is Biber 2.19\n[7] Biber.pm:99> FATAL - Cannot read control file 'main.bcf'\n");
    const problems = await findBiberProblems(FAILED, outDir, "main", "/m.tex");
    expect(problems.map((p) => p.message)).toContain("Biber: Cannot read control file 'main.bcf'");
    expect(problems.every((p) => p.severity === "error" && p.file === "/m.tex")).toBe(true);
  });

  it("dg-e reports the last Biber output lines with the .blg hint when the .blg has no ERROR or FATAL line", async () => {
    fs.writeFileSync(path.join(outDir, "main.blg"), "[0] INFO - This is Biber 2.19\n");
    const output = `Running 'biber main'\nBiber line one\nBiber line two\nBiber line three\nBiber line four\n${FAILED}`;
    const problems = await findBiberProblems(output, outDir, "main", "/m.tex");
    const text = problems.map((p) => p.message).join("\n");
    expect(text).toContain("Biber: Biber line two");
    expect(text).toContain("Biber: Biber line four");
    expect(text).not.toContain("Biber line one");
    expect(text).not.toContain("see main.blg");
    expect(problems.some((p) => p.hint === "The full Biber log is in main.blg.")).toBe(true);
  });

  it("dg-e names the .blg only when there is no text at all", async () => {
    expect(await findBiberProblems(FAILED, outDir, "main", "/m.tex")).toEqual([{ severity: "error", message: "Biber: see main.blg", file: "/m.tex" }]);
  });

  it("dg-e still reports Biber's own error line from the output when the .blg is missing", async () => {
    const output = `ERROR - Biber could not run: boom\n${FAILED}`;
    const problems = await findBiberProblems(output, outDir, "main", "/m.tex");
    expect(problems.map((p) => p.message)).toContain("Biber: Biber could not run: boom");
    expect(problems.map((p) => p.message).join("\n")).not.toContain("see main.blg");
  });

  it("dg-e reports nothing when biber did not fail, whatever the .blg holds", async () => {
    fs.writeFileSync(path.join(outDir, "main.blg"), "FATAL - stale\n");
    expect(await findBiberProblems("Latexmk: All targets are up-to-date", outDir, "main", "/m.tex")).toEqual([]);
  });
});
