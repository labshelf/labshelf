/** @jest-environment jsdom */
/**
 * Tests the editor handle's tool members (plan note-tools D7, spec 3.1): currentBlock follows the caret and a cell's code focus in both Advanced modes,
 * onToolsChange coalesces and unsubscribes, problems lists the problem outputs with their cell labels, insertItems inserts after the caret's block and
 * blockActions offers Run first for a cell.
 */
import type { MenuItem } from "../../../src/ui/dom/widgets/index";
import { mountQmdEditor, type QmdEditorHandle, type QmdEditorOptions } from "../../../src/qmd/dom/qmdEditor";
import { CELL_END_EVENT, CELL_RAN_EVENT } from "../../../src/qmd/dom/cellRunStatus";
import { bodyToDoc } from "../../../src/qmd/editor";
import { deriveCodeHash, formatOutput } from "../../../src/qmd/item/cellOutput";
// Side effect: the TextEncoder shim the code hash needs in jsdom.
import "../../support/nodeViewHarness";

const RAN = "2026-10-22T09:15:03.000Z";
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const settle = () => sleep(80);

const cellText = (label: string, code: string): string => `\`\`\`{python}\n#| label: ${label}\n${code}\n\`\`\`\n`;
const outputText = async (label: string, hashOf: string, content: string, status?: "error"): Promise<string> =>
  formatOutput({ cell: label, source: await deriveCodeHash(hashOf + "\n"), engine: "python-3.12", ran: RAN, content, ...(status ? { status } : {}) });

const BODY = ["intro\n", "# Title\n", cellText("calc", "x = 1"), "end\n"].join("\n");

let mounted: QmdEditorHandle[] = [];
afterEach(() => {
  for (const handle of mounted) { try { handle.destroy(); } catch { /* already destroyed */ } }
  mounted = [];
  document.body.innerHTML = "";
});

function setup(body: string, extra: Partial<QmdEditorOptions> = {}) {
  const root = document.body.appendChild(document.createElement("div"));
  const changes: string[] = [];
  const handle = mountQmdEditor(root, { body, onChange: (next) => changes.push(next), ...extra });
  mounted.push(handle);
  const at = blockPos(handle, () => { handle.flush(); return changes.at(-1) ?? body; });
  return { root, handle, changes, at };
}

/** Moves the caret with the handle's reveal: a text block gets the caret at its start, any other block is selected; positions are read from the body as the editor parses it. */
function blockPos(handle: QmdEditorHandle, body: () => string): { caretIn(text: string): void; selectCell(nth?: number): void; select(index: number): void } {
  const blocks = (): { pos: number; name: string; text: string }[] => {
    const out: { pos: number; name: string; text: string }[] = [];
    bodyToDoc(body()).forEach((node, pos) => out.push({ pos, name: node.type.name, text: node.isTextblock ? node.textContent : "" }));
    return out;
  };
  return {
    caretIn(text) { handle.reveal(blocks().find((block) => block.text === text)!.pos); },
    selectCell(nth = 0) { handle.reveal(blocks().filter((block) => block.name === "code_cell")[nth]!.pos); },
    select(index) { handle.reveal(blocks()[index]!.pos); },
  };
}

/** The node names of the top-level blocks of the handle's body once its pending change is reported. */
function blockNames(handle: QmdEditorHandle, changes: string[], initial: string): string[] {
  handle.flush();
  const names: string[] = [];
  bodyToDoc(changes.at(-1) ?? initial).forEach((node) => names.push(node.type.name));
  return names;
}

const focusCode = (root: HTMLElement, nth = 0): void => { root.querySelectorAll(".qmd-cell .cm-content")[nth]!.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); };

describe("currentBlock", () => {
  it.each([false, true])("3.1a follows the caret through a paragraph, a heading and a cell, Advanced %s", async (advanced) => {
    const { root, handle, at } = setup(BODY);
    handle.setAdvanced(advanced);
    await settle();
    at.caretIn("intro");
    expect(handle.currentBlock()).toMatchObject({ kind: "paragraph", label: "intro" });
    at.caretIn("Title");
    expect(handle.currentBlock()).toMatchObject({ kind: "heading", label: "Title" });
    at.selectCell();
    expect(handle.currentBlock()).toMatchObject({ kind: "cell", label: "calc", language: "python" });
    at.caretIn("end");
    expect(handle.currentBlock()).toMatchObject({ kind: "paragraph", label: "end" });
    focusCode(root);
    expect(handle.currentBlock()).toMatchObject({ kind: "cell", label: "calc", language: "python" });
  });

  it("3.1a labels an equation and an unlabeled cell, and cuts long text to 40 characters", async () => {
    const long = "a".repeat(60);
    const { handle, at } = setup(`${long}\n\n$$\nx^2\n$$\n\n\`\`\`{python}\ny = 2\n\`\`\`\n\n- one\n- two\n`);
    await settle();
    at.caretIn(long);
    expect(handle.currentBlock()!.label).toBe("a".repeat(40));
    at.select(1);
    expect(handle.currentBlock()).toMatchObject({ kind: "equation", label: "Equation" });
    at.selectCell();
    expect(handle.currentBlock()).toMatchObject({ kind: "cell", label: "cell-1" });
    at.select(3);
    expect(handle.currentBlock()).toMatchObject({ kind: "list" });
  });

  it("3.1a is null once destroyed", () => {
    const { handle } = setup(BODY);
    handle.destroy();
    expect(handle.currentBlock()).toBeNull();
  });
});

describe("onToolsChange", () => {
  it("3.1b fires once after a selection move, once after a run event and not after unsubscribe", async () => {
    const { root, handle, at } = setup(BODY);
    await settle();
    at.caretIn("intro");
    await settle();
    const listener = jest.fn();
    const off = handle.onToolsChange(listener);
    at.caretIn("end");
    at.caretIn("Title");
    await settle();
    expect(listener).toHaveBeenCalledTimes(1);

    at.selectCell();
    await settle();
    listener.mockClear();
    const cell = root.querySelector(".qmd-cell")!;
    cell.dispatchEvent(new CustomEvent(CELL_RAN_EVENT, { detail: { durationMs: 400 } }));
    cell.dispatchEvent(new CustomEvent(CELL_END_EVENT, { detail: "ok" }));
    await settle();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(handle.currentBlock()!.lastRun).toMatchObject({ state: "done", durationMs: 400 });
    expect(typeof handle.currentBlock()!.lastRun!.at).toBe("number");

    listener.mockClear();
    off();
    at.caretIn("intro");
    await settle();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("problems", () => {
  it("3.1c lists an error output and an out-of-date output with their cell labels", async () => {
    const body = [
      "intro\n",
      cellText("a", "a = 1"), await outputText("a", "a = 1", "Traceback\n", "error"),
      cellText("b", "b = 2"), await outputText("b", "something else", "2\n"),
      cellText("c", "c = 3"), await outputText("c", "c = 3", "3\n"),
      "end\n",
    ].join("\n");
    const { handle, at } = setup(body);
    await settle();
    await settle();
    const found = handle.problems();
    expect(found.map(({ label, problem }) => ({ label, problem }))).toEqual([{ label: "a", problem: "error" }, { label: "b", problem: "out-of-date" }]);
    expect(found.every((entry) => typeof entry.pos === "number")).toBe(true);
    // The cell's own block reports the problem of its output.
    at.selectCell();
    expect(handle.currentBlock()).toMatchObject({ kind: "cell", label: "a", problem: "error" });
  });

  it("3.1c lists nothing in Source mode", async () => {
    const body = ["intro\n", cellText("a", "a = 1"), await outputText("a", "a = 1", "Traceback\n", "error")].join("\n");
    const { handle, root } = setup(body, { readOnly: true });
    await settle();
    expect(handle.problems()).toHaveLength(1);
    const toggle = [...root.querySelectorAll("button")].find((button) => /source/i.test(button.textContent ?? ""))!;
    toggle.click();
    expect(handle.problems()).toEqual([]);
  });
});

describe("insertItems", () => {
  it("3.1d an item inserts its block after the caret's block", async () => {
    const { handle, at, changes } = setup("intro\n\nend\n");
    await settle();
    at.caretIn("intro");
    const items = handle.insertItems();
    expect(items.every((item) => typeof item.group === "string" && item.group !== "")).toBe(true);
    const equation = items.find((item) => item.group === "Math and figures" && item.label === "Equation")!;
    expect(equation).toBeDefined();
    equation.run();
    expect(blockNames(handle, changes, "").slice(0, 3)).toEqual(["paragraph", "math_display", "paragraph"]);
  });

  it("3.1d with the caret in a cell's code an item inserts after that cell and its outputs", async () => {
    const body = [cellText("a", "a = 1"), await outputText("a", "a = 1", "1\n"), "end\n"].join("\n");
    const { root, handle, changes } = setup(body);
    await settle();
    focusCode(root);
    const cell = handle.insertItems().find((item) => item.group === "Code cell" && item.label === "Python")!;
    cell.run();
    expect(blockNames(handle, changes, body).slice(0, 3)).toEqual(["code_cell", "output", "code_cell"]);
  });

  it("3.1d offers nothing read-only or destroyed", () => {
    expect(setup("intro\n", { readOnly: true }).handle.insertItems()).toEqual([]);
    const { handle } = setup("intro\n");
    handle.destroy();
    expect(handle.insertItems()).toEqual([]);
  });
});

describe("blockActions", () => {
  it("3.1d a cell's actions start with Run, which runs it, and include Run below", async () => {
    const onRunCell = jest.fn();
    const { handle, at } = setup(BODY, { onRunCell, noteActions: { runScope: jest.fn(), canRun: () => true } });
    await settle();
    at.selectCell();
    const entries = handle.blockActions().filter((entry): entry is MenuItem => entry !== "separator");
    expect(entries[0]!.label).toBe("Run");
    expect(entries.map((entry) => entry.label)).toContain("Run below");
    entries[0]!.onSelect();
    await settle();
    expect(onRunCell).toHaveBeenCalled();
    expect(onRunCell.mock.calls[0]![0]).toBe("calc");
  });

  it("3.1d a heading offers Run section with note actions, nothing without; a paragraph offers nothing", async () => {
    const runScope = jest.fn();
    const withActions = setup(BODY, { onRunCell: jest.fn(), noteActions: { runScope, canRun: () => true } });
    await settle();
    withActions.at.caretIn("Title");
    const entries = withActions.handle.blockActions() as MenuItem[];
    expect(entries.map((entry) => entry.label)).toEqual(["Run section"]);
    entries[0]!.onSelect();
    expect(runScope).toHaveBeenCalledWith(expect.objectContaining({ kind: "section" }));
    withActions.at.caretIn("intro");
    expect(withActions.handle.blockActions()).toEqual([]);

    const plain = setup(BODY);
    await settle();
    plain.at.caretIn("Title");
    expect(plain.handle.blockActions()).toEqual([]);
  });
});
