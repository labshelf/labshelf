/** @jest-environment jsdom */
// Tests that the Settings tab shows the library folder and each setting, saves edits, rejects bad numbers and resets changed values.
import type { SettingsTabPort, SettingsTabState, SettingsTabValue } from "../../../src/settingsTab/settingsTab.js";
import { mountSettingsTabView } from "../../../src/settingsTab/dom/settingsTabView.js";

const STATE: SettingsTabState = {
  libraryPath: "/Users/me/Library",
  sections: [{
    id: "reader", title: "Reader", fields: [
      { key: "labshelf.reader.vimKeys", label: "Vim keys", description: "Use `j` and `k`.", kind: "boolean", value: false, isDefault: true },
      { key: "labshelf.reader.hoverDelayMs", label: "Hover delay (ms)", description: "", kind: "number", value: 300, isDefault: false, min: 0, max: 2000 },
      { key: "labshelf.reader.defaultZoom", label: "Default zoom", description: "", kind: "pick", value: "auto", isDefault: true, options: [{ value: "auto", description: "Fits." }, { value: "page-width" }] },
    ],
  }],
};

function fakePort(): SettingsTabPort & { sets: Array<[string, SettingsTabValue | undefined]>; libraryChanges: number } {
  const port = {
    sets: [] as Array<[string, SettingsTabValue | undefined]>,
    libraryChanges: 0,
    watch: (listener: (state: SettingsTabState) => void) => { listener(STATE); return () => undefined; },
    set: async (key: string, value: SettingsTabValue | undefined) => { port.sets.push([key, value]); },
    changeLibrary: async () => { port.libraryChanges += 1; },
    openInEditor: async () => undefined,
  };
  return port;
}

const button = (root: HTMLElement, label: string): HTMLButtonElement | undefined =>
  [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label && !b.hidden);

describe("Settings tab view", () => {
  it("shows the library folder, the section and the description's code", () => {
    const root = document.createElement("div");
    mountSettingsTabView(root, fakePort());
    expect(root.textContent).toContain("/Users/me/Library");
    expect(root.querySelector("h2:not(:first-child)")?.textContent ?? root.textContent).toContain("Reader");
    expect([...root.querySelectorAll(".setting-desc code")].map((c) => c.textContent)).toEqual(["j", "k"]);
  });

  it("saves a switch, a number and a pick, and resets a changed value", () => {
    const root = document.createElement("div");
    const port = fakePort();
    mountSettingsTabView(root, port);
    (root.querySelector("#setting-labshelf-reader-vimKeys") as HTMLInputElement).click();
    const delay = root.querySelector("#setting-labshelf-reader-hoverDelayMs") as HTMLInputElement;
    delay.value = "500";
    delay.dispatchEvent(new Event("change"));
    const zoom = root.querySelector("#setting-labshelf-reader-defaultZoom") as HTMLSelectElement;
    zoom.value = "page-width";
    zoom.dispatchEvent(new Event("change"));
    button(root, "Reset")?.click();
    expect(port.sets).toEqual([
      ["labshelf.reader.vimKeys", true],
      ["labshelf.reader.hoverDelayMs", 500],
      ["labshelf.reader.defaultZoom", "page-width"],
      ["labshelf.reader.hoverDelayMs", undefined],
    ]);
  });

  it("puts an out-of-range number back instead of saving it", () => {
    const root = document.createElement("div");
    const port = fakePort();
    mountSettingsTabView(root, port);
    const delay = root.querySelector("#setting-labshelf-reader-hoverDelayMs") as HTMLInputElement;
    delay.value = "99999";
    delay.dispatchEvent(new Event("change"));
    expect(port.sets).toEqual([]);
    expect(delay.value).toBe("300");
  });

  it("asks the host to change the library folder", () => {
    const root = document.createElement("div");
    const port = fakePort();
    mountSettingsTabView(root, port);
    button(root, "Change folder…")?.click();
    expect(port.libraryChanges).toBe(1);
  });
});
