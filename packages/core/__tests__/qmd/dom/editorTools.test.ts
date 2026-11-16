/** @jest-environment jsdom */
/**
 * Tests the editor handle's tool members (plan note-tools D7, spec 3.1): onToolsChange coalesces, follows a run end and unsubscribes;
 * insertCell adds a code cell after the caret or at the end, and cellMarkdown fences it safely.
 */
import { mountQmdEditor, type QmdEditorHandle, type QmdEditorOptions } from "../../../src/qmd/dom/qmdEditor";
import { cellMarkdown } from "../../../src/qmd/dom/editorTools";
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

describe("cellMarkdown", () => {
  it("fences the code as a cell of the language, trimmed at the end", () => {
    expect(cellMarkdown("python", "x = 1\n\n")).toBe("```{python}\nx = 1\n```\n");
  });

  it("makes the fence longer than any run of backticks in the code", () => {
    expect(cellMarkdown("r", "s <- \"````\"")).toBe("`````{r}\ns <- \"````\"\n`````\n");
  });
});

describe("insertCell", () => {
  it("adds the cell after the caret's block", () => {
    const { handle, changes, at } = setup("First\n\nLast\n");
    at.caretIn("First");
    expect(handle.insertCell("python", "x = 1")).toBe(true);
    handle.flush();
    expect(changes.at(-1)).toMatch(/^First\n\n```\{python\}\nx = 1\n```\n\nLast/);
  });

  it("adds it at the end of the item with 'end'", () => {
    const { handle, changes } = setup("First\n\nLast\n");
    expect(handle.insertCell("r", "y <- 2", "end")).toBe(true);
    handle.flush();
    expect(changes.at(-1)).toMatch(/Last\n\n```\{r\}\ny <- 2\n```\n/);
  });

  it("refuses in a read-only editor", () => {
    const { handle } = setup("Text\n", { readOnly: true });
    expect(handle.insertCell("python", "x = 1")).toBe(false);
  });
});
