// The problems of the last build, listed at the foot of the code's window: a header with the counts that collapses the list, and one row
// per problem that goes to its line. It is hidden while the last build has no problems.
import { renderElement } from "../../../ui/dom/index.js";
import type { DeckBuildProblem } from "./types.js";

export interface ProblemsPanelHooks {
  /** The name the main file's problems are listed under. */
  mainName: string;
  /**
   * Where a row's click can go: "unit" when the workspace has the problem's line (the main file's, or an included file's slide), "file"
   * when only the host can open its file, undefined when neither.
   */
  target(problem: DeckBuildProblem): "unit" | "file" | undefined;
  /** Selects the slide or block (or the preamble) holding the problem and puts the cursor on its line. */
  go(problem: DeckBuildProblem): void;
  /** Opens a project file at a 1-based line in the host's editor. */
  openFile(file: string, line: number): void;
  /** Opens the host's own problems list. */
  openInHost(): void;
}

export interface ProblemsPanel {
  element: HTMLElement;
  /** Lists the problems of a build in place of the ones before; none hides the panel. */
  set(problems: readonly DeckBuildProblem[]): void;
  /** Draws the rows again: what a row can go to changes when an included file is read. */
  refresh(): void;
  open(): void;
  toggle(): void;
  isOpen(): boolean;
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

/** "Problems (3 errors, 1 warning)": only the kinds the build has. */
function problemsTitle(problems: readonly DeckBuildProblem[]): string {
  const errors = problems.filter((problem) => problem.severity === "error").length;
  const warnings = problems.length - errors;
  const parts = [...(errors > 0 ? [plural(errors, "error")] : []), ...(warnings > 0 ? [plural(warnings, "warning")] : [])];
  return `Problems (${parts.join(", ")})`;
}

/** TeX's own words without what the row already says: the `! ` prefix and the trailing "on input line 12." or "at lines 3--4". */
function readableMessage(message: string): string {
  return message.replace(/^!\s*/, "").replace(/\s+(?:on input line \d+|at lines? \d+(?:--\d+)?)\.?\s*$/, "").trim();
}

function row(hooks: ProblemsPanelHooks, problem: DeckBuildProblem): HTMLElement {
  const where = `${problem.file ?? hooks.mainName}${problem.line === undefined ? "" : `:${problem.line}`}`;
  const target = hooks.target(problem);
  // The severity is a word, so the row reads without its colour.
  const go = renderElement("button", { type: "button", class: "dw-problem-go", ...(target === "unit" ? { title: "Go to this line" } : {}) },
    renderElement("span", { class: "dw-problem-severity", text: problem.severity === "error" ? "Error" : "Warning" }),
    renderElement("span", { class: "dw-problem-where", text: where }),
    renderElement("span", { class: "dw-problem-message", text: readableMessage(problem.message) }),
    ...(problem.hint ? [renderElement("span", { class: "dw-problem-hint", text: problem.hint })] : []));
  go.addEventListener("click", () => hooks.go(problem));
  const item = renderElement("li", { class: "dw-problem", "data-severity": problem.severity }, go);
  if (target === "file" && problem.file !== undefined) {
    const file = problem.file;
    const open = renderElement("button", { type: "button", class: "dw-button dw-problem-open", text: "Open file" });
    open.addEventListener("click", () => hooks.openFile(file, problem.line ?? 1));
    item.append(open);
  }
  return item;
}

export function createProblemsPanel(hooks: ProblemsPanelHooks): ProblemsPanel {
  const list = renderElement("ul", { class: "dw-problems-list", hidden: true });
  const toggle = renderElement("button", { type: "button", class: "dw-problems-toggle", "aria-expanded": "false" });
  const host = renderElement("button", { type: "button", class: "dw-problems-host", text: "Open in Problems", title: "Open the editor's own problems list" });
  const element = renderElement("section", { class: "dw-problems", "aria-label": "Problems", hidden: true }, renderElement("div", { class: "dw-problems-header" }, toggle, host), list);
  let shown: readonly DeckBuildProblem[] = [];
  let opened = false;
  const show = (next: boolean): void => {
    opened = next;
    list.hidden = !next;
    toggle.setAttribute("aria-expanded", String(next));
  };
  const draw = (): void => {
    element.hidden = shown.length === 0;
    toggle.textContent = problemsTitle(shown);
    // Errors first: they are what stops the build.
    const ordered = [...shown].sort((a, b) => Number(a.severity !== "error") - Number(b.severity !== "error"));
    list.replaceChildren(...ordered.map((problem) => row(hooks, problem)));
  };
  toggle.addEventListener("click", () => show(!opened));
  host.addEventListener("click", () => hooks.openInHost());
  return {
    element,
    set(problems) {
      shown = problems;
      if (problems.length === 0) show(false);
      draw();
    },
    refresh: draw,
    open: () => { if (shown.length > 0) show(true); },
    toggle: () => { if (shown.length > 0) show(!opened); },
    isOpen: () => opened,
  };
}
