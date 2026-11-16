/** @jest-environment jsdom */
/**
 * Tests the Tools column of a notes file (plan note-tools D4 to D9) through mountNoteTools over fake editor handles: one body without tabs holding
 * Sessions (a row per language, its state and variables from one probe, a disclosure per runnable language), Problems (only while there is one) and
 * Outline, the view state round trip on the first editor, openOutline and the resizer's width clamp.
 */
import { barToolsOf, mountNoteTools, clampToolsWidth } from "../../../src/qmd/dom/noteTools/noteTools";
import { NO_RUNNER_TITLE, type NoteBarEditor, type NoteBarRuns } from "../../../src/qmd/dom/noteBar";
import { trackEditorRoot } from "../../../src/qmd/dom/problemNav";
import type { QmdEditorHandle } from "../../../src/qmd/dom/qmdEditor";
import type { ProblemEntry } from "../../../src/qmd/dom/editorTools";
import { CELL_END_EVENT } from "../../../src/qmd/dom/cellRunStatus";
import type { CellLanguage, VariablesResult } from "../../../src/qmd/compute";
import type { NotebookCell } from "../../../src/qmd/noteRuns";
import type { NoteToolsState } from "../../../src/qmd/noteViewState";

interface Fake extends NoteBarEditor { root: HTMLElement; state: NoteToolsState; problems: ProblemEntry[]; listeners: Set<() => void>; mock: Record<string, jest.Mock> }

function fakeEditor(itemId: string, languages: string[], problems: ProblemEntry[] = []): Fake {
  const root = document.body.appendChild(document.createElement("div"));
  root.tabIndex = 0;
  const editor = { itemId, root, state: { tools: false, toolsWidth: 0 }, problems, listeners: new Set<() => void>() } as Fake;
  const mock = {
    notebook: jest.fn((): readonly NotebookCell[] => languages.map((language, index) => ({
      key: `${itemId}#c${index}`, itemId, language, sectionKeys: [], run: async () => "ok" as const, cancel: () => undefined, setQueue: () => undefined,
    }))),
    problems: jest.fn(() => editor.problems),
    reveal: jest.fn(),
    revealProblem: jest.fn(() => false),
    outline: jest.fn(() => [{ kind: "heading" as const, pos: 0, level: 1, label: `Heading of ${itemId}`, badges: [] }]),
    onToolsChange: jest.fn((listener: () => void) => { editor.listeners.add(listener); return () => { editor.listeners.delete(listener); }; }),
    toolsState: jest.fn(() => editor.state),
    setToolsState: jest.fn((next: NoteToolsState) => { editor.state = next; }),
  };
  editor.mock = mock;
  (editor as { handle: QmdEditorHandle }).handle = mock as unknown as QmdEditorHandle;
  trackEditorRoot(editor.handle, root);
  return editor;
}

function fakeRuns(): NoteBarRuns & { run: jest.Mock; stop: jest.Mock; set(running: boolean, language: string | null): void } {
  const listeners = new Set<() => void>();
  const state = { running: false, language: null as string | null };
  return {
    run: jest.fn(async () => ({ ran: 0, stoppedAt: null, end: "ok" as const })),
    stop: jest.fn(),
    get running() { return state.running; },
    get language() { return state.language; },
    onChange(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    set(running: boolean, language: string | null) { state.running = running; state.language = language; for (const listener of listeners) listener(); },
  };
}

type VariablesPort = (language: CellLanguage) => Promise<VariablesResult>;

function setup(opts: { canRun?: boolean; variables?: boolean | VariablesPort; a?: Fake; b?: Fake } = {}) {
  const container = document.body.appendChild(document.createElement("div"));
  const a = opts.a ?? fakeEditor("a", ["python", "r"], [{ pos: 7, label: "load", problem: "error" }]);
  const b = opts.b ?? fakeEditor("b", ["python"], [{ pos: 3, label: "plot", problem: "out-of-date" }]);
  const runs = fakeRuns();
  const restart = jest.fn(async () => undefined);
  const flush = jest.fn();
  const tools = mountNoteTools(container, {
    editors: () => [a, b], runs, flush, restart, canRun: () => opts.canRun ?? true,
    ...(opts.variables ? { variables: opts.variables === true ? async () => ({ state: "none" as const }) : opts.variables } : {}),
  });
  return { container, a, b, runs, restart, tools };
}

afterEach(() => { document.body.replaceChildren(); });

const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });
const fire = (editor: Fake): void => { for (const listener of [...editor.listeners]) listener(); };
const sectionTitles = (host: ParentNode): string[] => [...host.querySelectorAll(".qmd-note-tools-section-title")].map((title) => title.textContent!);
const rows = (host: ParentNode): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(".qmd-note-tools-session-item")];
const states = (host: ParentNode): string[] => rows(host).map((row) => row.querySelector(".qmd-note-tools-session-state")?.textContent ?? "");
const restartOf = (row: HTMLElement): HTMLButtonElement => row.querySelector<HTMLButtonElement>(".qmd-note-tools-restart")!;
const toggleOf = (row: HTMLElement): HTMLButtonElement | null => row.querySelector<HTMLButtonElement>("button.qmd-note-tools-disclosure");

/** A variables port whose answers the test gives, one call at a time. */
function pendingVariables() {
  const calls: { language: CellLanguage; answer(result: VariablesResult): Promise<void> }[] = [];
  const port = jest.fn((language: CellLanguage) => new Promise<VariablesResult>((resolve) => {
    calls.push({ language, answer: async (result) => { resolve(result); await settle(); } });
  }));
  return { port, calls };
}

describe("the column", () => {
  it("is closed until toggled, then shows Sessions, Problems and Outline in one body without tabs", () => {
    const { tools } = setup();
    expect(tools.isOpen()).toBe(false);
    expect(tools.el.hidden).toBe(true);
    tools.toggle();
    expect(tools.isOpen()).toBe(true);
    expect(tools.el.hidden).toBe(false);
    expect(tools.el.querySelectorAll('[role="tab"], [role="tablist"], .ls-page-tabs')).toHaveLength(0);
    expect(sectionTitles(tools.el)).toEqual(["Sessions", "Problems", "Outline"]);
  });

  it("offers no run, insert or cell buttons: only each session's Restart, its disclosure and the problems", () => {
    const { tools } = setup({ variables: true });
    tools.open();
    const labels = [...tools.el.querySelectorAll<HTMLButtonElement>(".qmd-note-tools-panel button")].map((button) => button.getAttribute("aria-label") ?? button.className);
    for (const word of ["Run all", "Stop", "Collapse all", "Expand all", "Next problem", "Refresh"]) expect(labels.join("|")).not.toContain(word);
  });
});

describe("the Sessions section", () => {
  it("lists one row per language of every editor, Running while a run of it is in flight, with an icon Restart", async () => {
    const { tools, runs, restart } = setup();
    tools.open();
    expect(rows(tools.el).map((row) => row.querySelector(".qmd-note-tools-session-name")!.textContent)).toEqual(["Python", "R"]);
    expect(states(tools.el)).toEqual(["", ""]);
    runs.set(true, "r");
    expect(states(tools.el)).toEqual(["", "Running"]);
    const button = restartOf(rows(tools.el)[1]!);
    expect(button.getAttribute("aria-label")).toBe("Restart the R session");
    expect(button.title).toBe("Restart the R session");
    expect(button.textContent).toBe("");
    button.click();
    await Promise.resolve();
    expect(restart).toHaveBeenCalledWith("r");
  });

  it("disables Restart without a runner, saying why", () => {
    const { tools } = setup({ canRun: false });
    tools.open();
    const button = restartOf(rows(tools.el)[0]!);
    expect(button.disabled).toBe(true);
    expect(button.title).toBe(NO_RUNNER_TITLE);
  });

  it("serves state and variables from one request per runnable language", async () => {
    const { port, calls } = pendingVariables();
    const { tools } = setup({ variables: port, a: fakeEditor("a", ["python", "bash"]), b: fakeEditor("b", ["r"]) });
    tools.open();
    expect(calls.map((call) => call.language)).toEqual(["python", "r"]);
    const long = "x".repeat(80);
    await calls[0]!.answer({ state: "ok", variables: [{ name: "n", type: "int", summary: "3" }, { name: "df", type: "DataFrame", summary: long }], truncated: true });
    await calls[1]!.answer({ state: "none" });
    expect(port).toHaveBeenCalledTimes(2);
    expect(states(tools.el)).toEqual(["Ready", "", "Not started"]);
    const variables = [...rows(tools.el)[0]!.querySelectorAll<HTMLElement>(".qmd-note-tools-variable")];
    expect(variables.map((row) => [row.querySelector(".qmd-note-tools-variable-name")!.textContent, row.querySelector(".qmd-note-tools-variable-value")!.textContent]))
      .toEqual([["n", "3"], ["df", long]]);
    expect(variables[1]!.title).toBe(`df · DataFrame · ${long}`);
    expect(rows(tools.el)[0]!.textContent).toContain("Showing the first 200");
    expect(rows(tools.el)[2]!.querySelector(".qmd-note-tools-variables")).toBeNull();
    expect(toggleOf(rows(tools.el)[1]!)).toBeNull();
    expect(tools.el.querySelector("select")).toBeNull();
  });

  it("says No variables and the failed text under the row", async () => {
    const { port, calls } = pendingVariables();
    const { tools, runs } = setup({ variables: port, a: fakeEditor("a", ["python"]), b: fakeEditor("b", []) });
    tools.open();
    await calls[0]!.answer({ state: "ok", variables: [], truncated: false });
    expect(rows(tools.el)[0]!.textContent).toContain("No variables");
    runs.set(true, "python");
    runs.set(false, null);
    await calls[1]!.answer({ state: "failed", error: "boom" });
    expect(rows(tools.el)[0]!.textContent).toContain("Could not list variables: boom");
    expect(states(tools.el)).toEqual([""]);
  });

  it("folds and unfolds a session's variables, kept while the column lives", async () => {
    const port = jest.fn(async (): Promise<VariablesResult> => ({ state: "ok", variables: [{ name: "n", type: "int", summary: "3" }], truncated: false }));
    const { tools } = setup({ variables: port, a: fakeEditor("a", ["python"]), b: fakeEditor("b", []) });
    tools.open();
    await settle();
    const toggle = (): HTMLButtonElement => toggleOf(rows(tools.el)[0]!)!;
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(tools.el.querySelectorAll(".qmd-note-tools-variable")).toHaveLength(1);
    toggle().click();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(tools.el.querySelectorAll(".qmd-note-tools-variable")).toHaveLength(0);
    tools.toggle();
    tools.toggle();
    await settle();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    toggle().click();
    expect(tools.el.querySelectorAll(".qmd-note-tools-variable")).toHaveLength(1);
    expect(port).toHaveBeenCalledTimes(2);
  });

  it("asks again after a run ends or a restart only while open, without a second request in flight", async () => {
    const { port, calls } = pendingVariables();
    const { tools, runs, container } = setup({ variables: port, a: fakeEditor("a", ["python"]), b: fakeEditor("b", []) });
    tools.open();
    await calls[0]!.answer({ state: "none" });
    runs.set(true, "python");
    runs.set(false, null);
    expect(port).toHaveBeenCalledTimes(2);
    container.appendChild(document.createElement("div")).dispatchEvent(new CustomEvent(CELL_END_EVENT, { detail: "ok" }));
    expect(port).toHaveBeenCalledTimes(2);
    await calls[1]!.answer({ state: "none" });
    expect(port).toHaveBeenCalledTimes(3);
    await calls[2]!.answer({ state: "none" });
    restartOf(rows(tools.el)[0]!).click();
    await settle();
    expect(port).toHaveBeenCalledTimes(4);
    await calls[3]!.answer({ state: "ok", variables: [], truncated: false });
    tools.toggle();
    runs.set(true, "python");
    runs.set(false, null);
    expect(port).toHaveBeenCalledTimes(4);
  });
});

describe("the Problems section", () => {
  it("lists the problems of every editor with glyph and word and a count, and a click reveals one", () => {
    const { tools, b } = setup();
    tools.open();
    const problems = [...tools.el.querySelectorAll<HTMLButtonElement>(".qmd-note-tools-problem")];
    expect(problems.map((problem) => problem.textContent)).toEqual(["Errorload", "Out of dateplot"]);
    expect(problems.every((problem) => problem.querySelector("svg"))).toBe(true);
    expect(tools.el.querySelector(".qmd-note-tools-count")!.textContent).toBe("2");
    problems[1]!.click();
    expect(b.mock.reveal).toHaveBeenCalledWith(3);
  });

  it("is not rendered without a problem, and appears before the outline when one comes", () => {
    const { tools, a } = setup({ a: fakeEditor("a", ["python"]), b: fakeEditor("b", []) });
    tools.open();
    expect(sectionTitles(tools.el)).toEqual(["Sessions", "Outline"]);
    a.problems = [{ pos: 1, label: "load", problem: "error" }];
    fire(a);
    expect(sectionTitles(tools.el)).toEqual(["Sessions", "Problems", "Outline"]);
    a.problems = [];
    fire(a);
    expect(sectionTitles(tools.el)).toEqual(["Sessions", "Outline"]);
  });
});

describe("the Outline section", () => {
  it("lists every editor's outline without Collapse or Expand buttons", () => {
    const { tools } = setup();
    tools.open();
    expect(tools.el.textContent).toContain("Heading of a");
    expect(tools.el.textContent).toContain("Heading of b");
    expect(tools.el.textContent).not.toContain("Collapse all");
  });

  it("openOutline opens the column, and the bar's Outline is shown while the column is open", () => {
    const { tools } = setup();
    const bar = barToolsOf(() => tools);
    expect(bar.outlineShown()).toBe(false);
    bar.openOutline();
    expect(tools.isOpen()).toBe(true);
    expect(bar.outlineShown()).toBe(true);
  });
});

describe("view state", () => {
  it("saves open and width on the first editor and restores them on a new mount, ignoring an old saved tab", () => {
    const { tools, a, b } = setup();
    tools.open();
    expect(a.state).toEqual({ tools: true, toolsWidth: 0 });
    expect(b.mock.setToolsState).not.toHaveBeenCalled();
    a.state = { tools: true, toolsTab: "insert", toolsWidth: 360 } as NoteToolsState;
    const again = setup({ a, b });
    expect(again.tools.isOpen()).toBe(true);
    expect(again.tools.el.style.width).toBe("360px");
  });
});

describe("the resizer", () => {
  it("clamps to 220 px and keeps 320 px for the note", () => {
    expect(clampToolsWidth(100, 1000)).toBe(220);
    expect(clampToolsWidth(900, 1000)).toBe(680);
    expect(clampToolsWidth(400, 1000)).toBe(400);
    expect(clampToolsWidth(400, 0)).toBe(400);
  });

  it("drags the width, saves it, and a double-click resets it to the default", () => {
    const { tools, container, a } = setup();
    tools.open();
    Object.defineProperty(container, "clientWidth", { value: 1000 });
    tools.el.getBoundingClientRect = () => ({ right: 1000, left: 700 }) as DOMRect;
    const resizer = container.querySelector<HTMLElement>(".qmd-note-tools-resizer")!;
    resizer.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 700 }));
    resizer.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 100 }));
    resizer.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 100 }));
    expect(tools.el.style.width).toBe("680px");
    expect(a.state.toolsWidth).toBe(680);
    resizer.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(tools.el.style.width).toBe("300px");
    expect(a.state.toolsWidth).toBe(0);
  });
});
