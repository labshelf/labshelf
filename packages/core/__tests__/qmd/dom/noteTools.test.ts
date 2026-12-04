/** @jest-environment jsdom */
/**
 * Tests the Tools column of a notes file through mountNoteTools over fake editor handles. The head and its Format | Console switch; the Format tab
 * (Style on the notes file, Review with Fix and Fix all, Structure's rows and their moves, Blocks into the editor last focused); the console (the
 * session picker and its state, running code without storing it, the transcript and its actions, the input's history, Restart and Clear, the
 * variables drawer); the view state round trip on the first editor and the resizer's width clamp.
 */
import { barToolsOf, mountNoteTools, clampToolsWidth } from "../../../src/qmd/dom/noteTools/noteTools";
import { NO_RUNNER_TITLE, type NoteBarEditor, type NoteBarRuns } from "../../../src/qmd/dom/noteBar";
import { trackEditorRoot } from "../../../src/qmd/dom/problemNav";
import type { QmdEditorHandle } from "../../../src/qmd/dom/qmdEditor";
import { CELL_END_EVENT } from "../../../src/qmd/dom/cellRunStatus";
import type { CellLanguage, CellResult, VariablesResult } from "../../../src/qmd/compute";
import type { NotebookCell } from "../../../src/qmd/noteRuns";
import type { NoteToolsState } from "../../../src/qmd/noteViewState";
import type { FormatIssue } from "../../../src/qmd/dom/formatReview";
import type { SectionEntry } from "../../../src/qmd/dom/noteStructure";

interface Fake extends NoteBarEditor { root: HTMLElement; state: NoteToolsState; issues: FormatIssue[]; sections: SectionEntry[]; listeners: Set<() => void>; mock: Record<string, jest.Mock> }

const CONSOLE_STATE: NoteToolsState = { tools: false, toolsWidth: 0, toolsTab: "console", noteStyle: "clean" };

function fakeEditor(itemId: string, languages: string[]): Fake {
  const root = document.body.appendChild(document.createElement("div"));
  root.tabIndex = 0;
  const editor = { itemId, root, state: CONSOLE_STATE, issues: [], sections: [], listeners: new Set<() => void>() } as unknown as Fake;
  const mock = {
    notebook: jest.fn((): readonly NotebookCell[] => languages.map((language, index) => ({
      key: `${itemId}#c${index}`, itemId, language, sectionKeys: [], run: async () => "ok" as const, cancel: () => undefined, setQueue: () => undefined,
    }))),
    reveal: jest.fn(),
    revealProblem: jest.fn(() => false),
    outline: jest.fn(() => [{ kind: "heading" as const, pos: 0, level: 1, label: `Heading of ${itemId}`, badges: [] }]),
    onToolsChange: jest.fn((listener: () => void) => { editor.listeners.add(listener); return () => { editor.listeners.delete(listener); }; }),
    toolsState: jest.fn(() => editor.state),
    setToolsState: jest.fn((next: NoteToolsState) => { editor.state = next; }),
    insertCell: jest.fn(() => true),
    insertBox: jest.fn(() => true),
    focus: jest.fn(),
    formatIssues: jest.fn(() => editor.issues),
    fixIssues: jest.fn((ids?: readonly string[]) => { const before = editor.issues.length; editor.issues = editor.issues.filter((issue) => ids && !ids.includes(issue.id)); return before - editor.issues.length; }),
    structure: jest.fn(() => editor.sections),
    moveSection: jest.fn(() => true),
    moveSectionBefore: jest.fn(() => true),
    moveSectionToEnd: jest.fn(() => true),
    shiftSection: jest.fn(() => true),
    renameHeading: jest.fn(),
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

type RunCode = (language: CellLanguage, code: string, signal: AbortSignal) => Promise<CellResult>;

function setup(opts: { canRun?: boolean; variables?: boolean | VariablesPort; runCode?: RunCode | false; a?: Fake; b?: Fake } = {}) {
  const container = document.body.appendChild(document.createElement("div"));
  const a = opts.a ?? fakeEditor("a", ["python", "r"]);
  const b = opts.b ?? fakeEditor("b", ["python"]);
  const runs = fakeRuns();
  const restart = jest.fn(async () => undefined);
  const flush = jest.fn();
  const runCode = jest.fn(opts.runCode || (async (language: CellLanguage, code: string): Promise<CellResult> => ({ status: "ok", language, text: `out:${code}`, durationMs: 12 })));
  const tools = mountNoteTools(container, {
    editors: () => [a, b], runs, flush, restart, canRun: () => opts.canRun ?? true, ...(opts.runCode === false ? {} : { runCode }),
    ...(opts.variables ? { variables: opts.variables === true ? async () => ({ state: "none" as const }) : opts.variables } : {}),
  });
  return { container, a, b, runs, restart, flush, runCode, tools };
}

afterEach(() => { document.body.replaceChildren(); });

const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });
const $ = <T extends HTMLElement = HTMLElement>(host: ParentNode, selector: string): T => host.querySelector<T>(selector)!;
const $$ = (host: ParentNode, selector: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(selector)];
const tabs = (host: ParentNode): string[] => $$(host, ".qmd-console-session").map((tab) => tab.textContent!);
const selectedTab = (host: ParentNode): string => $(host, '.qmd-console-session[aria-selected="true"]').textContent!;
const input = (host: ParentNode): HTMLTextAreaElement => $<HTMLTextAreaElement>(host, ".qmd-console-input");
const entries = (host: ParentNode): HTMLElement[] => $$(host, ".qmd-console-entry");
const key = (target: HTMLElement, init: KeyboardEventInit): void => { target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); };

/** Types `code` in the console and runs it with Shift+Enter. */
async function runIn(host: ParentNode, code: string): Promise<void> {
  const box = input(host);
  box.value = code;
  box.dispatchEvent(new Event("input"));
  key(box, { key: "Enter", shiftKey: true });
  await settle();
}

/** A variables port whose answers the test gives, one call at a time. */
function pendingVariables() {
  const calls: { language: CellLanguage; answer(result: VariablesResult): Promise<void> }[] = [];
  const port = jest.fn((language: CellLanguage) => new Promise<VariablesResult>((resolve) => {
    calls.push({ language, answer: async (result) => { resolve(result); await settle(); } });
  }));
  return { port, calls };
}

describe("the column", () => {
  it("is closed until toggled, then shows the console with a session per runnable language of the note, in order of first use", () => {
    const { tools } = setup();
    expect(tools.isOpen()).toBe(false);
    expect(tools.el.hidden).toBe(true);
    tools.toggle();
    expect(tools.el.hidden).toBe(false);
    expect(tools.el.querySelector(".qmd-note-tools-title")!.textContent).toBe("Tools");
    expect(tabs(tools.el)).toEqual(["Python", "R"]);
    expect(selectedTab(tools.el)).toBe("Python");
  });

  it("drives the bar's toggle", () => {
    const { tools } = setup();
    const bar = barToolsOf(() => tools);
    bar.toggle();
    expect(bar.isOpen()).toBe(true);
    expect(Object.keys(bar).sort()).toEqual(["isOpen", "toggle"]);
  });

  it("says to add a cell when the note has no runnable cell", () => {
    const { tools } = setup({ a: fakeEditor("a", ["latex"]), b: fakeEditor("b", []) });
    tools.open();
    expect(tabs(tools.el)).toEqual([]);
    expect(tools.el.querySelector(".qmd-console-log")!.textContent).toContain("Add a Python, R or Mathematica cell");
    expect(input(tools.el).disabled).toBe(true);
  });
});

describe("running code", () => {
  it("runs the input in the selected session on Shift+Enter, shows Running then the result, and clears the input", async () => {
    let finish: (result: CellResult) => void = () => undefined;
    const { tools, runCode } = setup({ runCode: (language) => new Promise((resolve) => { finish = resolve; void language; }) });
    tools.open();
    const box = input(tools.el);
    box.value = "x = 1";
    box.dispatchEvent(new Event("input"));
    key(box, { key: "Enter" });
    expect(runCode).not.toHaveBeenCalled();
    key(box, { key: "Enter", shiftKey: true });
    expect(runCode).toHaveBeenCalledWith("python", "x = 1", expect.any(AbortSignal));
    expect(box.value).toBe("");
    expect(entries(tools.el)).toHaveLength(1);
    expect(entries(tools.el)[0]!.classList.contains("is-running")).toBe(true);
    expect(entries(tools.el)[0]!.textContent).toContain("Stop");
    finish({ status: "ok", language: "python", text: "1", durationMs: 40 });
    await settle();
    const [entry] = entries(tools.el);
    expect(entry!.classList.contains("is-running")).toBe(false);
    expect(entry!.querySelector(".qmd-console-code")!.textContent).toBe("x = 1");
    expect(entry!.querySelector(".qmd-console-output")!.textContent).toContain("1");
    expect($$(entry!, ".qmd-console-action").map((button) => button.textContent)).toEqual(["Add as cell", "Edit", "Copy"]);
  });

  it("Stop aborts the run and the entry says Stopped", async () => {
    const { tools } = setup({ runCode: (language, _code, signal) => new Promise((resolve) => { signal.addEventListener("abort", () => resolve({ status: "cancelled", language, durationMs: 0 })); }) });
    tools.open();
    await runIn(tools.el, "loop()");
    $<HTMLButtonElement>(entries(tools.el)[0]!, ".qmd-console-action").click();
    await settle();
    expect(entries(tools.el)[0]!.textContent).toContain("Stopped");
  });

  it("marks an error, and a rejected run is an error too", async () => {
    const { tools } = setup({ runCode: async () => { throw new Error("helper gone"); } });
    tools.open();
    await runIn(tools.el, "1/0");
    expect(entries(tools.el)[0]!.classList.contains("is-error")).toBe(true);
    expect(entries(tools.el)[0]!.textContent).toContain("helper gone");
  });

  it("shows a plot's PNG as an image", async () => {
    const png = "data:image/png;base64,iVBORw0KGgo=";
    const { tools } = setup({ runCode: async (language) => ({ status: "ok", language, text: png, durationMs: 5 }) });
    tools.open();
    await runIn(tools.el, "plot(x)");
    expect(tools.el.querySelector<HTMLImageElement>(".qmd-console-image")!.getAttribute("src")).toBe(png);
  });

  it("cannot run without a runner, saying why", () => {
    const { tools } = setup({ canRun: false });
    tools.open();
    const run = $<HTMLButtonElement>(tools.el, ".qmd-console-run");
    expect(run.disabled).toBe(true);
    expect(run.title).toBe(NO_RUNNER_TITLE);
  });

  it("keeps one transcript and draft per session, and keeps them across closing and opening the column", async () => {
    const { tools } = setup();
    tools.open();
    await runIn(tools.el, "py()");
    $<HTMLButtonElement>(tools.el, '.qmd-console-session[data-language="r"]').click();
    expect(entries(tools.el)).toHaveLength(0);
    input(tools.el).value = "half typed";
    input(tools.el).dispatchEvent(new Event("input"));
    tools.toggle();
    tools.toggle();
    expect(selectedTab(tools.el)).toBe("R");
    expect(input(tools.el).value).toBe("half typed");
    $<HTMLButtonElement>(tools.el, '.qmd-console-session[data-language="python"]').click();
    expect(entries(tools.el).map((entry) => entry.querySelector(".qmd-console-code")!.textContent)).toEqual(["py()"]);
  });

  it("walks the session's history with ↑ and ↓ on a one-line input", async () => {
    const { tools } = setup();
    tools.open();
    await runIn(tools.el, "a()");
    await runIn(tools.el, "b()");
    const box = input(tools.el);
    key(box, { key: "ArrowUp" });
    expect(box.value).toBe("b()");
    key(box, { key: "ArrowUp" });
    expect(box.value).toBe("a()");
    key(box, { key: "ArrowDown" });
    expect(box.value).toBe("b()");
    key(box, { key: "ArrowDown" });
    expect(box.value).toBe("");
  });
});

describe("an entry's actions", () => {
  it("Add as cell goes into the editor that last held the focus, else at the end of the last item", async () => {
    const { tools, a, b } = setup();
    tools.open();
    await runIn(tools.el, "fit = model()");
    const add = (): void => $<HTMLButtonElement>(entries(tools.el)[0]!, ".qmd-console-action").click();
    add();
    expect(b.mock.insertCell).toHaveBeenCalledWith("python", "fit = model()", "end");
    a.root.focus();
    add();
    expect(a.mock.insertCell).toHaveBeenCalledWith("python", "fit = model()");
  });

  it("Edit puts the code back in the input", async () => {
    const { tools } = setup();
    tools.open();
    await runIn(tools.el, "x + 1");
    $$(entries(tools.el)[0]!, ".qmd-console-action")[1]!.click();
    expect(input(tools.el).value).toBe("x + 1");
  });
});

describe("the head", () => {
  it("Restart saves, restarts the selected session and leaves a mark; Clear empties the session's transcript", async () => {
    const { tools, restart, flush } = setup();
    tools.open();
    await runIn(tools.el, "x = 1");
    $<HTMLButtonElement>(tools.el, ".qmd-console-restart").click();
    await settle();
    expect(flush).toHaveBeenCalled();
    expect(restart).toHaveBeenCalledWith("python");
    expect(tools.el.querySelector(".qmd-console-mark")!.textContent).toBe("Session restarted");
    $<HTMLButtonElement>(tools.el, ".qmd-console-clear").click();
    expect(entries(tools.el)).toHaveLength(0);
    expect(tools.el.querySelector(".qmd-console-mark")).toBeNull();
  });

  it("G22 a Restart that fails says so in the transcript instead of Session restarted", async () => {
    const { tools, restart } = setup();
    restart.mockImplementationOnce(async () => { throw new Error("no such session"); });
    tools.open();
    await runIn(tools.el, "x = 1");
    $<HTMLButtonElement>(tools.el, ".qmd-console-restart").click();
    await settle();
    expect(tools.el.querySelector(".qmd-console-mark")!.textContent).toBe("The session could not restart — no such session");
  });

  it("shows each session's state from the variables answer, Running while the note runs it", async () => {
    const { port, calls } = pendingVariables();
    const { tools, runs } = setup({ variables: port });
    tools.open();
    expect(calls.map((call) => call.language)).toEqual(["python"]);
    await calls[0]!.answer({ state: "ok", variables: [], truncated: false });
    expect($(tools.el, ".qmd-console-state").textContent).toBe("Ready");
    runs.set(true, "python");
    expect($(tools.el, ".qmd-console-state").textContent).toBe("Running");
    expect($(tools.el, '.qmd-console-session[data-language="python"] .qmd-console-dot').classList.contains("is-running")).toBe(true);
  });
});

describe("the variables drawer", () => {
  it("lists the selected session's variables after a run, and a click writes the name in the input", async () => {
    const { port, calls } = pendingVariables();
    const { tools } = setup({ variables: port });
    tools.open();
    await calls[0]!.answer({ state: "none" });
    expect($(tools.el, ".qmd-console-variables").textContent).toContain("No session yet");
    await runIn(tools.el, "sigma = 2.4");
    expect(calls).toHaveLength(2);
    await calls[1]!.answer({ state: "ok", variables: [{ name: "sigma", type: "float", summary: "2.4" }], truncated: false });
    expect($(tools.el, ".qmd-console-count").textContent).toBe("1");
    $<HTMLButtonElement>(tools.el, ".qmd-console-variable").click();
    expect(input(tools.el).value).toBe("sigma");
  });

  it("folds, kept across closing and opening the column", () => {
    const { tools } = setup({ variables: true });
    tools.open();
    $<HTMLButtonElement>(tools.el, ".qmd-console-drawer-head").click();
    tools.toggle();
    tools.toggle();
    expect($(tools.el, ".qmd-console-drawer-head").getAttribute("aria-expanded")).toBe("false");
    expect($(tools.el, ".qmd-console-variables").hidden).toBe(true);
  });

  it("is absent without the host's variables port", () => {
    const { tools } = setup();
    tools.open();
    expect($(tools.el, ".qmd-console-drawer").hidden).toBe(true);
  });

  it("asks again when a run of the note ends, only while open", async () => {
    const { port, calls } = pendingVariables();
    const { tools, runs, container } = setup({ variables: port });
    tools.open();
    await calls[0]!.answer({ state: "none" });
    runs.set(true, "python");
    runs.set(false, null);
    expect(calls.map((call) => call.language)).toEqual(["python", "python", "r"]);
    tools.toggle();
    container.querySelector(".qmd-note-tools-column")!.dispatchEvent(new Event(CELL_END_EVENT));
    expect(calls).toHaveLength(3);
  });
});

const switchTabs = (host: ParentNode): string[] => $$(host, ".qmd-tools-tab").map((tab) => `${tab.textContent}${tab.getAttribute("aria-selected") === "true" ? "*" : ""}`);
const issue = (rule: FormatIssue["rule"], id: string, text: string): FormatIssue => ({ id, rule, pos: 1, text, fix: { kind: "delete" } } as FormatIssue);
const section = (pos: number, level: number, text: string, more: Partial<SectionEntry> = {}): SectionEntry =>
  ({ pos, level, text, end: pos + 10, canUp: true, canDown: true, canPromote: level > 1, canDemote: true, ...more });

/** A column inside a notes file whose editors start on the Format tab. */
function formatSetup(opts: Parameters<typeof setup>[0] = {}) {
  const a = opts.a ?? fakeEditor("a", ["python"]);
  a.state = { ...a.state, toolsTab: "format" };
  const b = opts.b ?? fakeEditor("b", []);
  const made = setup({ ...opts, a, b });
  const note = document.body.appendChild(document.createElement("div"));
  note.className = "qmd-note-file";
  note.append(made.container);
  made.tools.open();
  return { ...made, note };
}
const refresh = async (...editors: Fake[]): Promise<void> => { for (const editor of editors) for (const listener of [...editor.listeners]) listener(); await settle(); };

describe("the head's switch", () => {
  it("shows Format and Console, the saved one pressed, and switching saves it", () => {
    const { tools, a } = formatSetup();
    expect(switchTabs(tools.el)).toEqual(["Format*", "Console"]);
    expect(tools.el.querySelector(".qmd-format")).not.toBeNull();
    $<HTMLButtonElement>(tools.el, '.qmd-tools-tab[data-tab="console"]').click();
    expect(switchTabs(tools.el)).toEqual(["Format", "Console*"]);
    expect(tools.el.querySelector(".qmd-format")).toBeNull();
    expect(tools.el.querySelector(".qmd-console")).not.toBeNull();
    expect(a.state.toolsTab).toBe("console");
  });

  it("moves between the tabs with the arrow keys", () => {
    const { tools } = formatSetup();
    key($(tools.el, ".qmd-tools-tabs"), { key: "ArrowRight" });
    expect(switchTabs(tools.el)).toEqual(["Format", "Console*"]);
    key($(tools.el, ".qmd-tools-tabs"), { key: "ArrowRight" });
    expect(switchTabs(tools.el)).toEqual(["Format*", "Console"]);
  });
});

describe("the Format tab", () => {
  it("has Style, Review, Structure and Blocks, in that order", () => {
    const { tools } = formatSetup();
    expect($$(tools.el, ".qmd-format-title").map((title) => title.textContent)).toEqual(["Style", "Review", "Structure", "Blocks"]);
  });

  it("puts the picked style on the notes file, saves it, and takes it off when the column goes", () => {
    const { tools, a, note } = formatSetup();
    $<HTMLButtonElement>(tools.el, ".qmd-style-card:nth-child(2)").click();
    expect(note.classList.contains("is-style-article")).toBe(true);
    expect(a.state.noteStyle).toBe("article");
    expect($(tools.el, '.qmd-style-card[aria-pressed="true"]').textContent).toContain("Article");
    tools.destroy();
    expect(note.classList.contains("is-style-article")).toBe(false);
  });

  it("says the note looks tidy without issues, and groups issues by kind with a count", async () => {
    const { tools, a, b } = formatSetup();
    expect($(tools.el, ".qmd-review-clean").textContent).toContain("Looks tidy");
    a.issues = [issue("cell-label", "c1", "x = 1"), issue("heading-skip", "h1", "Deep")];
    b.issues = [issue("cell-label", "c2", "y = 2")];
    await refresh(a, b);
    expect($(tools.el, ".qmd-format-count").textContent).toBe("3");
    expect($$(tools.el, ".qmd-review-group").map((group) => [group.dataset.rule, group.querySelector(".qmd-review-n")!.textContent])).toEqual([["heading-skip", "1"], ["cell-label", "2"]]);
  });

  it("fixes a group per editor, Fix all fixes everything, and says how many", async () => {
    const { tools, a, b } = formatSetup();
    a.issues = [issue("cell-label", "c1", "x = 1"), issue("heading-skip", "h1", "Deep")];
    b.issues = [issue("cell-label", "c2", "y = 2")];
    await refresh(a, b);
    $<HTMLButtonElement>(tools.el, '.qmd-review-group[data-rule="cell-label"] .qmd-review-fix').click();
    expect(a.mock.fixIssues).toHaveBeenCalledWith(["c1"]);
    expect(b.mock.fixIssues).toHaveBeenCalledWith(["c2"]);
    expect($(tools.el, ".qmd-review-done").textContent).toMatch(/^Tidied 2 things/);
    await refresh(a, b);
    $<HTMLButtonElement>(tools.el, ".qmd-format-primary").click();
    expect(a.mock.fixIssues).toHaveBeenLastCalledWith(["h1"]);
  });

  it("opens a group on its reason and quotes, and a quote shows its spot in the note", async () => {
    const { tools, a } = formatSetup();
    a.issues = [issue("plain-math", "m1", "x^2")];
    await refresh(a);
    $<HTMLButtonElement>(tools.el, ".qmd-review-group-head").click();
    expect($(tools.el, ".qmd-review-why").textContent).toContain("inline math");
    $<HTMLButtonElement>(tools.el, ".qmd-review-issue").click();
    expect(a.mock.reveal).toHaveBeenCalledWith(1);
  });

  it("lists the headings indented by depth; a click goes there, Alt+arrows move and shift, a double-click renames", async () => {
    const { tools, a } = formatSetup();
    a.sections = [section(0, 1, "Intro", { canUp: false }), section(20, 2, "Detail")];
    await refresh(a);
    const rows = $$(tools.el, ".qmd-structure-row");
    expect(rows.map((row) => [row.querySelector(".qmd-structure-title")!.textContent, row.style.getPropertyValue("--depth")])).toEqual([["Intro", "0"], ["Detail", "1"]]);
    const detail = rows[1]!.querySelector<HTMLButtonElement>(".qmd-structure-title")!;
    detail.click();
    expect(a.mock.reveal).toHaveBeenCalledWith(20);
    key(detail, { key: "ArrowUp", altKey: true });
    expect(a.mock.moveSection).toHaveBeenCalledWith(20, -1);
    key(detail, { key: "ArrowLeft", altKey: true });
    expect(a.mock.shiftSection).toHaveBeenCalledWith(20, -1);
    expect(rows[0]!.querySelector<HTMLButtonElement>('[aria-label="Move up (Alt+↑)"]')!.disabled).toBe(true);
    detail.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const field = $<HTMLInputElement>(tools.el, ".qmd-structure-input");
    field.value = "Details";
    key(field, { key: "Enter" });
    expect(a.mock.renameHeading).toHaveBeenCalledWith(20, "Details");
  });

  it("says how to make a heading when there is none", () => {
    const { tools } = formatSetup();
    expect($(tools.el, ".qmd-structure").textContent).toContain("Start a line with #");
  });

  it("adds a box at the end of the last item until an editor took the focus, then after its caret", () => {
    const { tools, a, b } = formatSetup();
    const card = (name: string): HTMLButtonElement => $$(tools.el, ".qmd-block-card").find((each) => each.querySelector(".qmd-block-name")!.textContent === name) as HTMLButtonElement;
    card("Note").click();
    expect(b.mock.insertBox).toHaveBeenCalledWith("note", "end");
    expect(b.mock.focus).toHaveBeenCalled();
    a.root.focus();
    card("Two columns").click();
    expect(a.mock.insertBox).toHaveBeenCalledWith("columns", "caret");
  });
});

describe("view state", () => {
  it("saves open, width, tab and style on the first editor and restores them on a new mount", () => {
    const { tools, a, b } = setup();
    tools.open();
    expect(a.state).toEqual({ tools: true, toolsWidth: 0, toolsTab: "console", noteStyle: "clean" });
    expect(b.mock.setToolsState).not.toHaveBeenCalled();
    a.state = { tools: true, toolsTab: "console", toolsWidth: 400, noteStyle: "clean" };
    const again = setup({ a, b });
    expect(again.tools.isOpen()).toBe(true);
    expect(again.tools.el.style.width).toBe("400px");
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
    expect(tools.el.style.width).toBe("360px");
    expect(a.state.toolsWidth).toBe(0);
  });
});
