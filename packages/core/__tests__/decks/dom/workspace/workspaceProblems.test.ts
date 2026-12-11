/** @jest-environment jsdom */
// The last build's problems in the LaTeX workspace (package Q): the list at the foot of the code's window, which opens on a failed build,
// collapses, and whose rows go to the slide and line, the preamble or an included file's slide; Errors (n) toggles it.
import type { DeckBuildProblem, DeckBuildState } from "../../../../src/decks/dom/workspace/types";
import { flush, mount, selectedRows, type Rig } from "./workspaceHarness";

const MAIN = [
  "% labshelf: talk", "\\documentclass{beamer}", "\\usepackage{nope}", "\\begin{document}",
  "\\begin{frame}{One}", "  \\badmacro", "\\end{frame}",
  "\\input{parts/extra}",
  "\\begin{frame}{Two}", "  Text", "\\end{frame}",
  "\\end{document}", "",
].join("\n");
const EXTRA = "talks/demo/parts/extra.tex";
const FILES = { [EXTRA]: "\\begin{frame}{Extra}\n  \\oops\n\\end{frame}\n" };
const lineStart = (line: number): number => MAIN.split("\n").slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);

const PROBLEMS: DeckBuildProblem[] = [
  { severity: "warning", line: 10, message: "Overfull \\hbox (3.0pt too wide) in paragraph at lines 10--10" },
  { severity: "error", line: 6, message: "! Undefined control sequence.", hint: "Check the spelling." },
  { severity: "error", line: 3, message: "Package \"nope\" is not installed" },
];
const failed = (problems: DeckBuildProblem[] | undefined, errors = 2): DeckBuildState => ({ state: "failed", errors, ...(problems ? { problems } : {}) });

async function open(): Promise<Rig> {
  const rig = mount("talks/demo/main.tex", MAIN, { files: FILES });
  await flush();
  return rig;
}
const panel = (rig: Rig): HTMLElement => rig.editor.querySelector<HTMLElement>(".dw-problems")!;
const list = (rig: Rig): HTMLElement => panel(rig).querySelector<HTMLElement>(".dw-problems-list")!;
const toggle = (rig: Rig): HTMLButtonElement => panel(rig).querySelector<HTMLButtonElement>(".dw-problems-toggle")!;
const rows = (rig: Rig): HTMLButtonElement[] => [...panel(rig).querySelectorAll<HTMLButtonElement>(".dw-problem-go")];
const rowAt = (rig: Rig, where: string): HTMLButtonElement => rows(rig).find((row) => row.querySelector(".dw-problem-where")!.textContent === where)!;
const selectedTitle = (rig: Rig): string | undefined => selectedRows(rig, "Slides").map((row) => row.querySelector(".dw-thumb-title")?.textContent ?? "preamble")[0];
const errorsButton = (rig: Rig): HTMLButtonElement => rig.root.querySelector<HTMLButtonElement>(".dw-build-problems")!;

describe("the problems of the last build", () => {
  it("is hidden before a build and after one with no problems", async () => {
    const rig = await open();
    expect(panel(rig).hidden).toBe(true);
    rig.emitBuild(failed(PROBLEMS));
    expect(panel(rig).hidden).toBe(false);
    rig.emitBuild({ state: "building", errors: 0 });
    // The list of the build before stays while the next one runs.
    expect(panel(rig).hidden).toBe(false);
    rig.emitBuild({ state: "succeeded", errors: 0, problems: [] });
    expect(panel(rig).hidden).toBe(true);
    expect(rows(rig)).toHaveLength(0);
  });

  it("opens on a failed build with the counts, the errors first, each row with its severity in words, file:line, message and hint", async () => {
    const rig = await open();
    rig.emitBuild(failed(PROBLEMS));
    expect(toggle(rig).textContent).toBe("Problems (2 errors, 1 warning)");
    expect(toggle(rig).getAttribute("aria-expanded")).toBe("true");
    expect(list(rig).hidden).toBe(false);
    expect(rows(rig).map((row) => [...row.children].map((part) => part.textContent))).toEqual([
      ["Error", "main.tex:6", "Undefined control sequence.", "Check the spelling."],
      ["Error", "main.tex:3", "Package \"nope\" is not installed"],
      ["Warning", "main.tex:10", "Overfull \\hbox (3.0pt too wide) in paragraph"],
    ]);
  });

  it("collapses and opens again from its header, and stays collapsed for a build that only warns", async () => {
    const rig = await open();
    rig.emitBuild(failed(PROBLEMS));
    toggle(rig).click();
    expect(list(rig).hidden).toBe(true);
    expect(toggle(rig).getAttribute("aria-expanded")).toBe("false");
    rig.emitBuild({ state: "succeeded", errors: 0, problems: [PROBLEMS[0]!] });
    expect(panel(rig).hidden).toBe(false);
    expect(toggle(rig).textContent).toBe("Problems (1 warning)");
    expect(list(rig).hidden).toBe(true);
    toggle(rig).click();
    expect(list(rig).hidden).toBe(false);
  });

  it("goes to the slide holding a row's line and puts the cursor on it", async () => {
    const rig = await open();
    rig.emitBuild(failed(PROBLEMS));
    rowAt(rig, "main.tex:10").click();
    expect(selectedTitle(rig)).toBe("Two");
    expect(rig.reveals.at(-1)).toBe(lineStart(10));
    expect(rig.cursor()).toBe(lineStart(10));
    // The code shows that slide's lines.
    const shown = rig.focuses.at(-1)!;
    expect(shown[0]).toBeLessThanOrEqual(lineStart(10));
    expect(shown[1]).toBeGreaterThanOrEqual(lineStart(10));
  });

  it("goes to the preamble for a line before the first slide", async () => {
    const rig = await open();
    rig.emitBuild(failed(PROBLEMS));
    rowAt(rig, "main.tex:3").click();
    expect(rig.root.querySelector(".dw-preamble")!.getAttribute("aria-selected")).toBe("true");
    expect(rig.reveals.at(-1)).toBe(lineStart(3));
  });

  it("selects the slide of an included file's problem and stays in the workspace", async () => {
    const rig = await open();
    rig.emitBuild(failed([{ severity: "error", file: EXTRA, line: 2, message: "Undefined control sequence." }], 1));
    const row = rowAt(rig, `${EXTRA}:2`);
    expect(panel(rig).querySelector(".dw-problem-open")).toBeNull();
    row.click();
    expect(selectedTitle(rig)).toBe("Extra");
    expect(rig.opens).toEqual([]);
    expect(rig.editor.querySelector<HTMLElement>(".dw-included-notice")!.hidden).toBe(false);
  });

  it("offers Open file for a file with no slide, and the row's click alone opens nothing", async () => {
    const rig = await open();
    rig.emitBuild(failed([{ severity: "error", file: "talks/demo/macros.tex", line: 7, message: "Missing $ inserted." }], 1));
    const before = selectedTitle(rig);
    rowAt(rig, "talks/demo/macros.tex:7").click();
    expect(rig.opens).toEqual([]);
    expect(selectedTitle(rig)).toBe(before);
    panel(rig).querySelector<HTMLButtonElement>(".dw-problem-open")!.click();
    expect(rig.opens).toEqual([["talks/demo/macros.tex", 7]]);
  });
});

describe("Errors (n) and Open in Problems", () => {
  it("toggles the list from Errors (n) without opening the host's", async () => {
    const rig = await open();
    rig.emitBuild(failed(PROBLEMS));
    expect(errorsButton(rig).textContent).toBe("Errors (2)");
    errorsButton(rig).click();
    expect(list(rig).hidden).toBe(true);
    errorsButton(rig).click();
    expect(list(rig).hidden).toBe(false);
    expect(rig.calls.showProblems).toBe(0);
  });

  it("opens the host's list from Open in Problems, and from Errors (n) when the host sent no problems", async () => {
    const rig = await open();
    rig.emitBuild(failed(PROBLEMS));
    panel(rig).querySelector<HTMLButtonElement>(".dw-problems-host")!.click();
    expect(rig.calls.showProblems).toBe(1);
    rig.emitBuild(failed(undefined));
    expect(panel(rig).hidden).toBe(true);
    errorsButton(rig).click();
    expect(rig.calls.showProblems).toBe(2);
  });
});
