/** @jest-environment jsdom */
/**
 * Tests the editor handle's tool members (plan note-tools D7, spec 3.1): onToolsChange coalesces, follows a run end and unsubscribes, and problems
 * lists the problem outputs with their cell labels.
 */
import { mountQmdEditor, type QmdEditorHandle, type QmdEditorOptions } from "../../../src/qmd/dom/qmdEditor";
import { CELL_END_EVENT } from "../../../src/qmd/dom/cellRunStatus";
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
function blockPos(handle: QmdEditorHandle, body: () => string): { caretIn(text: string): void; selectCell(nth?: number): void } {
  const blocks = (): { pos: number; name: string; text: string }[] => {
    const out: { pos: number; name: string; text: string }[] = [];
    bodyToDoc(body()).forEach((node, pos) => out.push({ pos, name: node.type.name, text: node.isTextblock ? node.textContent : "" }));
    return out;
  };
  return {
    caretIn(text) { handle.reveal(blocks().find((block) => block.text === text)!.pos); },
    selectCell(nth = 0) { handle.reveal(blocks().filter((block) => block.name === "code_cell")[nth]!.pos); },
  };
}

describe("onToolsChange", () => {
  it("3.1b fires once after a selection move, once after a run end and not after unsubscribe", async () => {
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
    cell.dispatchEvent(new CustomEvent(CELL_END_EVENT, { detail: "ok" }));
    await settle();
    expect(listener).toHaveBeenCalledTimes(1);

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
    const { handle } = setup(body);
    await settle();
    await settle();
    const found = handle.problems();
    expect(found.map(({ label, problem }) => ({ label, problem }))).toEqual([{ label: "a", problem: "error" }, { label: "b", problem: "out-of-date" }]);
    expect(found.every((entry) => typeof entry.pos === "number")).toBe(true);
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
