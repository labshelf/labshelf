/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
/// <reference lib="dom" />
// Tests that the editor page is the one owner of undo and redo in VS Code: Mod+Z, Mod+Shift+Z and Mod+Y never reach the window, where
// VS Code's webview forwards keys to its own `undo` on the TextDocument, and each press runs the page's history exactly once.
import { bindUndoKeys } from "../../../../src/writing/sourceEditor/webview/undoKeys";

const apple = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const mod = (extra: KeyboardEventInit = {}): KeyboardEventInit => ({ metaKey: apple, ctrlKey: !apple, ...extra });

function rig(): { calls: string[]; forwarded: string[]; press(target: Element, key: string, init?: KeyboardEventInit): KeyboardEvent; stop(): void } {
  const calls: string[] = [];
  const forwarded: string[] = [];
  // VS Code's webview script listens on the content window and forwards every key that reaches it.
  const forward = (event: Event): void => { forwarded.push((event as KeyboardEvent).key); };
  window.addEventListener("keydown", forward);
  const unbind = bindUndoKeys(document, { undo: () => calls.push("undo"), redo: () => calls.push("redo") });
  return {
    calls, forwarded,
    press(target, key, init = {}) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    },
    stop() { unbind(); window.removeEventListener("keydown", forward); },
  };
}

describe("bindUndoKeys", () => {
  let current: ReturnType<typeof rig>;
  beforeEach(() => { current = rig(); });
  afterEach(() => { current.stop(); document.body.replaceChildren(); });

  it("runs the page's undo once and keeps Mod+Z from VS Code when nothing in the page handled the key", () => {
    const cell = document.createElement("button");
    document.body.append(cell);
    const event = current.press(cell, "z", mod());
    expect(current.calls).toEqual(["undo"]);
    expect(current.forwarded).toEqual([]);
    expect(event.defaultPrevented).toBe(true);
  });

  it("maps Mod+Shift+Z and Mod+Y to redo", () => {
    current.press(document.body, "Z", mod({ shiftKey: true }));
    current.press(document.body, "y", mod());
    expect(current.calls).toEqual(["redo", "redo"]);
    expect(current.forwarded).toEqual([]);
  });

  it("does not run again a key the editor or the workspace already handled, and still keeps it from VS Code", () => {
    const editor = document.createElement("div");
    document.body.append(editor);
    // CodeMirror's keymap and the shell's keys prevent the default of the keys they run.
    editor.addEventListener("keydown", (event) => { current.calls.push("handled"); event.preventDefault(); });
    current.press(editor, "z", mod());
    expect(current.calls).toEqual(["handled"]);
    expect(current.forwarded).toEqual([]);
  });

  it("leaves a text field its own undo and keeps the key from VS Code's undo of the document", () => {
    const field = document.createElement("textarea");
    document.body.append(field);
    const event = current.press(field, "z", mod());
    expect(current.calls).toEqual([]);
    expect(current.forwarded).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });

  it("lets every other key through", () => {
    current.press(document.body, "s", mod());
    current.press(document.body, "z");
    expect(current.calls).toEqual([]);
    expect(current.forwarded).toEqual(["s", "z"]);
  });
});
