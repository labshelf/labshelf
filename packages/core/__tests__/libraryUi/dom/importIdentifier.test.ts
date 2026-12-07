/**
 * @jest-environment jsdom
 */
// Spec 8.5: the Add menu's Import by Identifier… where the host declares it, and the re-render when the host's capabilities change.
import { menuLabels, mountForTest, paper } from "./mountHarness";
import type { LibraryUiCapabilities } from "../../../src/libraryUi";

const item = (label: string): HTMLButtonElement =>
  [...document.querySelectorAll<HTMLButtonElement>(".ls-menu-item")].find((b) => b.querySelector(".ls-menu-label")?.textContent === label)!;

describe("import by identifier", () => {
  it("8.5 hides Add on a host with neither tabs nor identifier import", () => {
    const t = mountForTest({}, { addFromTabs: false });
    expect(t.container.querySelector('[data-act="new"]')).toBeNull();
  });

  it("8.5 Add offers Import by Identifier… and posts what the user typed with the current folder", async () => {
    const t = mountForTest({}, { addFromTabs: false, importIdentifier: true });
    t.snapshot([]);
    t.click('[data-act="new"]');
    expect(menuLabels()).toEqual(["Import by Identifier…"]);
    item("Import by Identifier…").click();
    const input = document.querySelector<HTMLInputElement>("input.ls-quick-input, .ls-quick input, dialog input")!;
    input.value = "arXiv:2101.00001";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(t.sent).toContainEqual({ type: "paper.importIdentifier", input: "arXiv:2101.00001", folder: "papers" });
  });

  it("8.5 the extension's Add keeps adding from open tabs directly", () => {
    const t = mountForTest({}, {});
    t.snapshot([]);
    t.click('[data-act="new"]');
    expect(t.sent).toContainEqual({ type: "paper.add", folder: "papers" });
  });

  it("8.5 the detail pane shows Find PDF once the capability turns on, without a remount", () => {
    let findPdf = false;
    const listeners = new Set<() => void>();
    const caps: LibraryUiCapabilities = {
      get findPdf() { return findPdf; },
      onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    };
    const t = mountForTest({}, caps);
    t.snapshot([paper("a", "papers")]);
    t.lib.store.set({ selected: new Set(["a"]) });
    expect(t.detail().querySelector('[data-action="findPdf"]')).toBeNull();
    findPdf = true;
    for (const listener of listeners) listener();
    expect(t.detail().querySelector('[data-action="findPdf"]')).not.toBeNull();
  });
});
