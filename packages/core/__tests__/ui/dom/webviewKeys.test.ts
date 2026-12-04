/**
 * @jest-environment jsdom
 *
 * Tests that Select All in a text field stays inside a VS Code webview: the host re-runs select-all a moment after any Ctrl/Cmd+A
 * it is told about, and that late select-all swallows the first character typed over the selection.
 */
import { keepSelectAllInPage } from "../../../src/ui/dom/webviewKeys";

/** VS Code's webview frame: a bubbling window keydown listener forwards every key to the host, which for Ctrl/Cmd+A sends back `execCommand("selectAll")` later. */
function fakeVscodeHost(): { pending: Array<() => void>; dispose(): void } {
  const pending: Array<() => void> = [];
  const forward = (event: KeyboardEvent): void => {
    if ((event.metaKey || event.ctrlKey) && event.key === "a") {
      pending.push(() => { const active = document.activeElement; if (active instanceof HTMLInputElement) active.select(); });
    }
  };
  window.addEventListener("keydown", forward);
  return { pending, dispose: () => window.removeEventListener("keydown", forward) };
}

/** Types one character over the field's selection, as the browser does, and fires `input`. */
function typeChar(input: HTMLInputElement, ch: string): void {
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  input.value = input.value.slice(0, start) + ch + input.value.slice(end);
  input.setSelectionRange(start + 1, start + 1);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function selectAllThenType(input: HTMLInputElement, text: string, host: { pending: Array<() => void> }): void {
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "a", metaKey: true, bubbles: true, cancelable: true }));
  input.select();
  const [first, ...rest] = [...text];
  typeChar(input, first!);
  // The host's select-all arrives after the first keystroke.
  host.pending.splice(0).forEach((run) => run());
  rest.forEach((ch) => typeChar(input, ch));
}

describe("keepSelectAllInPage", () => {
  let input: HTMLInputElement;
  let host: ReturnType<typeof fakeVscodeHost>;
  let stop: (() => void) | null = null;

  beforeEach(() => {
    input = document.createElement("input");
    input.value = "sin(x)";
    document.body.append(input);
    input.focus();
    host = fakeVscodeHost();
  });
  afterEach(() => { stop?.(); stop = null; host.dispose(); input.remove(); });

  it("without it, the host's late select-all swallows the first typed character", () => {
    selectAllThenType(input, "tan(x)", host);
    expect(input.value).toBe("an(x)");
  });

  it("keeps every character typed over a Select All in a text field", () => {
    stop = keepSelectAllInPage();
    selectAllThenType(input, "tan(x)", host);
    expect(input.value).toBe("tan(x)");
  });

  it("still lets the field's own handlers see Ctrl/Cmd+A", () => {
    stop = keepSelectAllInPage();
    const seen = jest.fn();
    input.addEventListener("keydown", seen);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true }));
    expect(seen).toHaveBeenCalledTimes(1);
    expect(host.pending).toHaveLength(0);
  });

  it("forwards Select All outside text fields and other keys in them", () => {
    stop = keepSelectAllInPage();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "a", metaKey: true, bubbles: true }));
    const seen = jest.fn();
    window.addEventListener("keydown", seen);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "b", metaKey: true, bubbles: true }));
    window.removeEventListener("keydown", seen);
    expect(host.pending).toHaveLength(1);
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
