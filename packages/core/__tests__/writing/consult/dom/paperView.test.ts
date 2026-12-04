/** @jest-environment jsdom */
// Tests the paper consult view's keys that work before the pages load: Escape with text selected in the pages clears the selection and is marked handled,
// so the window around it stays open; Escape without a selection is left to the window.
import { mountPaperView } from "../../../../src/writing/consult/dom/paperView";

function mount(): { body: HTMLElement; destroy(): void } {
  const body = document.createElement("div");
  document.body.append(body);
  // The host never answers, so the view stays loading and only its keys are tested.
  const view = mountPaperView(body, { client: () => new Promise(() => undefined), paperId: "p1", pdfSource: () => { throw new Error("unused"); } });
  return { body, destroy: () => view.destroy() };
}

function escape(target: Element): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => { document.body.innerHTML = ""; });

describe("Escape in a paper's consult window (qa_cons F6)", () => {
  it("clears a text selection in the pages first and marks the Escape handled", () => {
    const { body, destroy } = mount();
    const text = document.createElement("span");
    text.textContent = "Attention is all you need";
    body.append(text);
    document.getSelection()!.selectAllChildren(text);
    const event = escape(body);
    expect(document.getSelection()!.isCollapsed).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    destroy();
  });

  it("leaves an Escape without a selection to the window", () => {
    const { body, destroy } = mount();
    document.getSelection()!.removeAllRanges();
    expect(escape(body).defaultPrevented).toBe(false);
    destroy();
  });
});
