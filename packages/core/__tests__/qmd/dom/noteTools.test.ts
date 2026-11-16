/** @jest-environment jsdom */
/**
 * Tests the Tools column of a notes file (plan note-tools D4 to D9, spec 3.2) through mountNoteTools over fake editor handles: the tabs, the Run tab
 * (buttons, a session row per language, the problems of every editor and their reveal), the Outline tab, the Insert tab acting on the editor that last
 * held the focus, the view state round trip on the first editor and the resizer's width clamp.
 */
import { mountNoteTools, clampToolsWidth } from "../../../src/qmd/dom/noteTools/noteTools";
import { NO_RUNNER_TITLE, type NoteBarEditor, type NoteBarRuns } from "../../../src/qmd/dom/noteBar";
import { trackEditorRoot } from "../../../src/qmd/dom/problemNav";
import type { QmdEditorHandle } from "../../../src/qmd/dom/qmdEditor";
import type { BlockInfo, InsertItem, ProblemEntry } from "../../../src/qmd/dom/editorTools";
import { CELL_END_EVENT } from "../../../src/qmd/dom/cellRunStatus";
import type { CellLanguage, VariablesResult } from "../../../src/qmd/compute";
import type { MenuEntry } from "../../../src/ui/dom/widgets";
import type { NotebookCell } from "../../../src/qmd/noteRuns";
import type { NoteToolsState } from "../../../src/qmd/noteViewState";

interface Fake extends NoteBarEditor { root: HTMLElement; state: NoteToolsState; problems: ProblemEntry[]; inserted: string[]; listeners: Set<() => void>; mock: Record<string, jest.Mock> }

function fakeEditor(itemId: string, languages: string[], problems: ProblemEntry[] = []): Fake {
  const root = document.body.appendChild(document.createElement("div"));
  root.tabIndex = 0;
  const editor = { itemId, root, state: { tools: false, toolsTab: "run", toolsWidth: 0 }, problems, inserted: [] as string[], listeners: new Set<() => void>() } as Fake;
  const item = (label: string, group: string): InsertItem => ({ label, group, run: () => { editor.inserted.push(label); } });
  const mock = {
    notebook: jest.fn((): readonly NotebookCell[] => languages.map((language, index) => ({
      key: `${itemId}#c${index}`, itemId, language, sectionKeys: [], run: async () => "ok" as const, cancel: () => undefined, setQueue: () => undefined,
    }))),
    problems: jest.fn(() => editor.problems),
    reveal: jest.fn(),
    revealProblem: jest.fn(() => false),
    outline: jest.fn(() => [{ kind: "heading" as const, pos: 0, level: 1, label: `Heading of ${itemId}`, badges: [] }]),
    collapseAll: jest.fn(),
    expandAll: jest.fn(),
    insertItems: jest.fn(() => [item("Equation", "Math"), item("Python cell", "Code")]),
    onToolsChange: jest.fn((listener: () => void) => { editor.listeners.add(listener); return () => { editor.listeners.delete(listener); }; }),
    currentBlock: jest.fn((): BlockInfo | null => null),
    blockActions: jest.fn((): MenuEntry[] => []),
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

const tabLabels = (host: ParentNode): string[] => [...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent!);
const button = (host: ParentNode, text: string): HTMLButtonElement => {
  const hit = [...host.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent!.includes(text));
  if (!hit) throw new Error(`no button ${text}`);
  return hit;
};

describe("the column and its tabs", () => {
  it("is closed until toggled, then shows Run, Outline, Insert and Cell tabs on the Run tab", () => {
    const { tools } = setup();
    expect(tools.isOpen()).toBe(false);
    expect(tools.el.hidden).toBe(true);
    tools.toggle();
    expect(tools.isOpen()).toBe(true);
    expect(tools.el.hidden).toBe(false);
    expect(tabLabels(tools.el)).toEqual(["Run", "Outline", "Insert", "Cell"]);
    expect(tools.tab).toBe("run");
  });

  it("adds the Variables tab only when the host lists variables", () => {
    const { tools } = setup({ variables: true });
    tools.open("variables");
    expect(tabLabels(tools.el)).toEqual(["Run", "Outline", "Insert", "Cell", "Variables"]);
    expect(tools.el.querySelector(".qmd-note-tools-panel")!.textContent).toContain("Variables");
  });

  it("switches tabs from the tab list", () => {
    const { tools } = setup();
    tools.open();
    (tools.el.querySelector<HTMLElement>('[role="tab"][data-tab="outline"]')!).click();
    expect(tools.tab).toBe("outline");
  });
});

describe("the Run tab", () => {
  it("runs all, restarts and runs all, and stops only while the note runs", () => {
    const { tools, runs } = setup();
    tools.open("run");
    button(tools.el, "Run all").click();
    expect(runs.run).toHaveBeenCalledWith({ kind: "all" });
    button(tools.el, "Restart and run all").click();
    expect(runs.run).toHaveBeenCalledWith({ kind: "restartAll" });
    expect(button(tools.el, "Stop").disabled).toBe(true);
    runs.set(true, "python");
    expect(button(tools.el, "Stop").disabled).toBe(false);
    button(tools.el, "Stop").click();
    expect(runs.stop).toHaveBeenCalled();
  });

  it("lists one session row per language of every editor, Running while a run of it is in flight, with Restart", async () => {
    const { tools, runs, restart } = setup();
    tools.open("run");
    const rows = (): HTMLElement[] => [...tools.el.querySelectorAll<HTMLElement>(".qmd-note-tools-session")];
    expect(rows().map((row) => row.querySelector(".qmd-note-tools-session-name")!.textContent)).toEqual(["Python", "R"]);
    expect(rows().map((row) => row.querySelector(".qmd-note-tools-session-state")?.textContent ?? "")).toEqual(["", ""]);
    runs.set(true, "r");
    expect(rows()[1]!.textContent).toContain("Running");
    expect(rows()[0]!.textContent).not.toContain("Running");
    button(rows()[1]!, "Restart").click();
    await Promise.resolve();
    expect(restart).toHaveBeenCalledWith("r");
  });

  it("disables the run controls and the session Restart without a runner, saying why", () => {
    const { tools } = setup({ canRun: false });
    tools.open("run");
    for (const label of ["Run all", "Restart and run all"]) expect(button(tools.el, label).disabled).toBe(true);
    const restart = button(tools.el.querySelector(".qmd-note-tools-session")!, "Restart");
    expect(restart.disabled).toBe(true);
    expect(restart.title).toBe(NO_RUNNER_TITLE);
  });

  it("lists the problems of every editor with glyph and word, and a click reveals one", () => {
    const { tools, b } = setup();
    tools.open("run");
    const problems = [...tools.el.querySelectorAll<HTMLButtonElement>(".qmd-note-tools-problem")];
    expect(problems.map((problem) => problem.textContent)).toEqual(["Errorload", "Out of dateplot"]);
    expect(problems.every((problem) => problem.querySelector("svg"))).toBe(true);
    problems[1]!.click();
    expect(b.mock.reveal).toHaveBeenCalledWith(3);
  });

  it("says 'No problems' when there is none, and offers Previous and Next problem with their shortcut", () => {
    const { tools, a } = setup({ a: fakeEditor("a", ["python"]), b: fakeEditor("b", []) });
    tools.open("run");
    expect(tools.el.textContent).toContain("No problems");
    button(tools.el, "Next problem").click();
    expect(a.mock.revealProblem).toHaveBeenCalled();
    expect(button(tools.el, "Next problem").textContent).toContain("F8");
  });
});

describe("the Outline tab", () => {
  it("lists every editor's outline and collapses and expands every editor", () => {
    const { tools, a, b } = setup();
    tools.open("outline");
    expect(tools.el.textContent).toContain("Heading of a");
    expect(tools.el.textContent).toContain("Heading of b");
    button(tools.el, "Collapse all").click();
    button(tools.el, "Expand all").click();
    expect([a.mock.collapseAll, b.mock.collapseAll, a.mock.expandAll, b.mock.expandAll].map((mock) => mock.mock.calls.length)).toEqual([1, 1, 1, 1]);
  });
});

describe("the Insert tab", () => {
  it("groups the active editor's insert items and inserts at the editor that last held the focus, without taking its focus", () => {
    const { tools, a, b } = setup();
    tools.open("insert");
    expect([...tools.el.querySelectorAll(".qmd-note-tools-group-title")].map((title) => title.textContent)).toEqual(["Math", "Code"]);
    b.root.focus();
    const equation = button(tools.el, "Equation");
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    equation.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    equation.click();
    expect(b.inserted).toEqual(["Equation"]);
    expect(a.inserted).toEqual([]);
  });

  it("falls back to the first editor before any focus", () => {
    const { tools, a } = setup();
    tools.open("insert");
    button(tools.el, "Equation").click();
    expect(a.inserted).toEqual(["Equation"]);
  });
});

const panelText = (tools: { el: HTMLElement }): string => tools.el.querySelector(".qmd-note-tools-panel")!.textContent!;
const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });
const fire = (editor: Fake): void => { for (const listener of [...editor.listeners]) listener(); };

describe("the Cell tab", () => {
  it("shows the caret's cell with its label, language, last run and problem, runs its actions, and follows the caret and the focus", () => {
    const { tools, a, b } = setup();
    const run = jest.fn();
    a.mock.currentBlock!.mockReturnValue({ pos: 0, kind: "cell", label: "load", language: "python", lastRun: { state: "done", durationMs: 400, at: Date.now() - 120_000 }, problem: "out-of-date" });
    a.mock.blockActions!.mockReturnValue([{ label: "Run", hint: "Ctrl+Enter", onSelect: run }, "separator", { label: "Delete cell", disabled: true, onSelect: jest.fn() }]);
    tools.open("cell");
    const text = panelText(tools);
    for (const part of ["Cell", "load", "Python", "Ran 0.4 s · 2 min ago", "Out of date"]) expect(text).toContain(part);
    const panel = tools.el.querySelector(".qmd-note-tools-panel")!;
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    button(panel, "Run").dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    button(panel, "Run").click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(button(panel, "Delete cell").disabled).toBe(true);
    a.mock.currentBlock!.mockReturnValue({ pos: 9, kind: "heading", label: "Intro" });
    a.mock.blockActions!.mockReturnValue([]);
    fire(a);
    expect(panelText(tools)).toContain("Heading");
    expect(panelText(tools)).toContain("Intro");
    expect(panelText(tools)).not.toContain("load");
    b.mock.currentBlock!.mockReturnValue({ pos: 1, kind: "equation", label: "eq-energy" });
    b.root.focus();
    expect(panelText(tools)).toContain("eq-energy");
  });

  it("says Not run, Error, and the empty state without a block", () => {
    const { tools, a } = setup();
    tools.open("cell");
    expect(panelText(tools)).toContain("Place the caret in a block to see it here");
    a.mock.currentBlock!.mockReturnValue({ pos: 0, kind: "cell", label: "plot", language: "r" });
    fire(a);
    expect(panelText(tools)).toContain("Not run");
    a.mock.currentBlock!.mockReturnValue({ pos: 0, kind: "cell", label: "plot", language: "r", lastRun: { state: "error", at: Date.now() } });
    fire(a);
    expect(panelText(tools)).toContain("Error");
    expect(panelText(tools)).not.toContain("Not run");
  });
});

/** A variables port whose answers the test gives, one call at a time. */
function pendingVariables() {
  const calls: { language: CellLanguage; answer(result: VariablesResult): Promise<void> }[] = [];
  const port = jest.fn((language: CellLanguage) => new Promise<VariablesResult>((resolve) => {
    calls.push({ language, answer: async (result) => { resolve(result); await settle(); } });
  }));
  return { port, calls };
}

describe("the Variables tab", () => {
  it("shows Listing…, then the Name / Type / Value table with the full value in its title, and the truncated line", async () => {
    const { port, calls } = pendingVariables();
    const { tools } = setup({ variables: port });
    tools.open("variables");
    expect(panelText(tools)).toContain("Listing…");
    const long = "x".repeat(80);
    await calls[0]!.answer({ state: "ok", variables: [{ name: "n", type: "int", summary: "3" }, { name: "df", type: "DataFrame", summary: long }], truncated: true });
    expect(panelText(tools)).not.toContain("Listing…");
    expect([...tools.el.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Name", "Type", "Value"]);
    const rows = [...tools.el.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((td) => td.textContent));
    expect(rows).toEqual([["n", "int", "3"], ["df", "DataFrame", long]]);
    expect(tools.el.querySelectorAll("tbody td")[5]!.getAttribute("title")).toBe(long);
    expect(panelText(tools)).toContain("Showing the first 200");
  });

  it("says the none wording, No variables and the failed text, refreshing on Refresh", async () => {
    const { port, calls } = pendingVariables();
    const { tools } = setup({ variables: port });
    tools.open("variables");
    await calls[0]!.answer({ state: "none" });
    expect(panelText(tools)).toContain("No running Python session. Run a cell to see its variables.");
    button(tools.el, "Refresh").click();
    await calls[1]!.answer({ state: "ok", variables: [], truncated: false });
    expect(panelText(tools)).toContain("No variables");
    button(tools.el, "Refresh").click();
    await calls[2]!.answer({ state: "failed", error: "boom" });
    expect(panelText(tools)).toContain("Could not list variables: boom");
  });

  it("offers a picker of the runnable languages in order of first use only for two or more, and lists the chosen one", async () => {
    const { port, calls } = pendingVariables();
    const { tools } = setup({ variables: port, a: fakeEditor("a", ["r", "bash"]), b: fakeEditor("b", ["python", "r"]) });
    tools.open("variables");
    const picker = tools.el.querySelector<HTMLSelectElement>("select")!;
    expect([...picker.options].map((option) => option.textContent)).toEqual(["R", "Python"]);
    expect(calls[0]!.language).toBe("r");
    await calls[0]!.answer({ state: "none" });
    picker.value = "python";
    picker.dispatchEvent(new Event("change"));
    expect(calls[1]!.language).toBe("python");
    const single = setup({ variables: port, a: fakeEditor("a", ["python"]), b: fakeEditor("b", []) });
    single.tools.open("variables");
    expect(single.tools.el.querySelector("select")).toBeNull();
  });

  it("refetches after a run ends only while shown, without a second request in flight", async () => {
    const { port, calls } = pendingVariables();
    const { tools, runs, container } = setup({ variables: port, a: fakeEditor("a", ["python"]), b: fakeEditor("b", []) });
    tools.open("variables");
    await calls[0]!.answer({ state: "none" });
    runs.set(true, "python");
    runs.set(false, null);
    expect(port).toHaveBeenCalledTimes(2);
    container.appendChild(document.createElement("div")).dispatchEvent(new CustomEvent(CELL_END_EVENT, { detail: "ok" }));
    expect(port).toHaveBeenCalledTimes(2);
    await calls[1]!.answer({ state: "none" });
    expect(port).toHaveBeenCalledTimes(3);
    await calls[2]!.answer({ state: "none" });
    tools.toggle();
    runs.set(true, "python");
    runs.set(false, null);
    expect(port).toHaveBeenCalledTimes(3);
  });
});

describe("the Run tab's sessions with the variables probe", () => {
  it("says Ready for a live session and Not started for none, Running over both", async () => {
    const port = jest.fn(async (language: CellLanguage): Promise<VariablesResult> => (language === "python" ? { state: "ok", variables: [], truncated: false } : { state: "none" }));
    const { tools, runs } = setup({ variables: port });
    tools.open("run");
    await settle();
    const states = (): string[] => [...tools.el.querySelectorAll(".qmd-note-tools-session")].map((row) => row.querySelector(".qmd-note-tools-session-state")?.textContent ?? "");
    expect(states()).toEqual(["Ready", "Not started"]);
    runs.set(true, "r");
    expect(states()).toEqual(["Ready", "Running"]);
  });
});

describe("view state", () => {
  it("saves open, tab and width on the first editor and restores them on a new mount", () => {
    const { tools, a, b } = setup();
    tools.open("outline");
    expect(a.state).toEqual({ tools: true, toolsTab: "outline", toolsWidth: 0 });
    expect(b.mock.setToolsState).not.toHaveBeenCalled();
    a.state = { tools: true, toolsTab: "insert", toolsWidth: 360 };
    const again = setup({ a, b });
    expect(again.tools.isOpen()).toBe(true);
    expect(again.tools.tab).toBe("insert");
    expect(again.tools.el.style.width).toBe("360px");
  });

  it("falls back to the Run tab for a saved Variables tab without the host port", () => {
    const a = fakeEditor("a", ["python"]);
    a.state = { tools: true, toolsTab: "variables", toolsWidth: 0 };
    const { tools } = setup({ a });
    expect(tools.tab).toBe("run");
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
