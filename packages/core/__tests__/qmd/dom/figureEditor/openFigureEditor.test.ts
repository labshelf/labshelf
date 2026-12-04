/** @jest-environment jsdom */
import { openFigureEditor } from "../../../../src/qmd/dom/figureEditor/openFigureEditor";
import type { FigureKind } from "../../../../src/qmd/chart/index";
import type { FigureEditorHost, FigureEditorResult } from "../../../../src/qmd/dom/figureEditor/index";

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function open(place: string, kind: FigureKind = "drawing"): { done: jest.Mock<void, [FigureEditorResult | null]>; close(): void } {
  const done = jest.fn<void, [FigureEditorResult | null]>();
  const host: FigureEditorHost = {
    model: null, kinds: [kind], place,
    loadPlotly: () => new Promise(() => {}),
    loadMath: () => new Promise(() => {}),
    done,
  };
  const editor = openFigureEditor(host);
  return { done, close: editor.close };
}

const button = (name: RegExp): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
  if (!found) throw new Error(`no button ${name}`);
  return found;
};

afterEach(() => { document.body.replaceChildren(); });

describe("openFigureEditor", () => {
  it.each(["drawing", "plot", "data"] as const)("a fresh %s figure is not marked as changed and leaves without asking", async (kind) => {
    const { done } = open("Source", kind);
    expect(document.body.textContent).not.toContain("Unsaved changes");
    button(/^Back to source$/).click();
    await flush();
    expect(document.querySelector("[role='alertdialog'], .ls-dialog:not(.fe-dialog)")).toBeNull();
    expect(done).toHaveBeenCalledWith(null);
  });

  it("the discard prompt names the place the editor writes to", async () => {
    const { close } = open("Deck");
    button(/^Insert (?!figure)/).click();
    expect(document.body.textContent).toContain("Unsaved changes");
    button(/^Back to deck$/).click();
    await flush();
    expect(document.body.textContent).toContain("not written to the deck");
    expect(document.body.textContent).not.toContain("not written to the note");
    close();
  });

  it("each Add function button in the Functions sidebar adds a function", async () => {
    open("Source", "plot");
    const adds = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => /^Add function$|^Expression$/.test(b.getAttribute("aria-label") ?? ""));
    const count = adds().length;
    expect(count).toBe(3);
    const rows = (): number => document.querySelectorAll("[aria-label='Functions'] > *").length;
    const first = rows();
    for (let i = 0; i < count; i += 1) adds()[i]!.click();
    expect(rows()).toBe(first + count);
  });

  it("Add function pressed right after typing an expression still adds a function", async () => {
    open("Source", "plot");
    const rows = (): number => document.querySelectorAll("[aria-label='Functions'] > *").length;
    button(/^Expression$/).click();
    const first = rows();
    const field = document.querySelector<HTMLInputElement>("input[aria-label='Expression 1']")!;
    field.focus();
    field.value = "tan(x)";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    const add = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === "Add function")!;
    // The press on the button blurs the field, which commits before the click arrives.
    add.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
    add.dispatchEvent(new Event("pointerup", { bubbles: true }));
    expect(add.isConnected).toBe(true);
    add.click();
    await flush();
    expect(rows()).toBe(first + 1);
    expect(document.querySelector("[aria-label='Functions']")!.textContent).toContain("tan");
  });
});
