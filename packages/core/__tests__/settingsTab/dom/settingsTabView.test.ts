/** @jest-environment jsdom */
// Tests the Settings view: categories from the catalog, only what the host provides, saving each kind, Reset, dependent rows, secrets, actions, panels, search and focus asks.
import { createSettingsFocus, type SettingsTabPort, type SettingsTabState, type SettingsTabValue } from "../../../src/settingsTab/settingsTab.js";
import { mountSettingsTabView } from "../../../src/settingsTab/dom/settingsTabView.js";

const STATE: SettingsTabState = {
  values: {
    "general.libraryFolder": { value: "/Users/me/Library", isDefault: true },
    "reader.vimKeys": { value: false, isDefault: true },
    "reader.hoverPreviews": { value: false, isDefault: true },
    "reader.hoverDelayMs": { value: 300, isDefault: false },
    "reader.defaultZoom": { value: "page-width", isDefault: true },
    "library.columns": { value: ["creator", "year"], isDefault: false },
    "ai.anthropicKey": { value: "", isDefault: true, isSet: true },
    "cells.pythonPath": { value: "", isDefault: true, status: { text: "Found /usr/bin/python3", tone: "ok" } },
  },
  actions: ["ai.rebuildIndex"],
  panels: ["account", "proxies"],
};

function fakePort(initial: SettingsTabState = STATE) {
  let listener: ((state: SettingsTabState) => void) | undefined;
  const port = {
    calls: [] as Array<[string, string, (SettingsTabValue | undefined)?]>,
    emit: (state: SettingsTabState) => listener?.(state),
    watch: (next: (state: SettingsTabState) => void) => { listener = next; next(initial); return () => { listener = undefined; }; },
    set: async (id: string, value: SettingsTabValue | undefined) => { port.calls.push(["set", id, value]); },
    setSecret: async (id: string, value: string | undefined) => { port.calls.push(["secret", id, value]); },
    runAction: async (id: string) => { port.calls.push(["action", id]); },
    browse: async (id: string) => { port.calls.push(["browse", id]); },
  } satisfies SettingsTabPort & Record<string, unknown>;
  return port;
}

const tabs = (root: HTMLElement): string[] => [...root.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent ?? "");
const shownCategories = (root: HTMLElement): string[] =>
  [...root.querySelectorAll<HTMLElement>(".st-category")].filter((c) => !c.hidden).map((c) => c.querySelector("h2")?.textContent ?? "");
const control = <T extends HTMLElement>(root: HTMLElement, id: string): T => root.querySelector(`#setting-${id.replace(/[^a-zA-Z0-9]+/g, "-")}`) as T;

function mount(port = fakePort(), panels: Record<string, (el: HTMLElement) => void> = {}) {
  const root = document.createElement("div");
  document.body.append(root);
  const view = mountSettingsTabView(root, port, { panels });
  return { root, port, view };
}

describe("Settings view", () => {
  afterEach(() => { document.body.replaceChildren(); });

  it("lists the categories in order, shows a panel only with its mounter, and the host's settings beside the previews", () => {
    const { root } = mount(fakePort(), { account: (el) => { el.textContent = "Account cards"; } });
    expect(tabs(root)).toEqual(["General", "Account", "Library", "Reader", "AI", "Tools"]);
    root.querySelector<HTMLInputElement>(".st-upcoming input")!.click();
    expect(tabs(root)).toEqual(["General", "Account", "Library", "Finding papers", "Reader", "Writing", "AI", "Tools", "Advanced"]);
    expect(root.textContent).toContain("Account cards");
    expect(root.querySelector('[data-setting="proxies"]')).toBeNull();
    expect(shownCategories(root)).toEqual(["General"]);
    expect(root.textContent).toContain("/Users/me/Library");
    expect(root.querySelector('[data-setting="reader.vimKeys"]')).not.toBeNull();
    expect(root.querySelector('[data-setting="reader.openBeside"]')).toBeNull();
  });

  it("hides the settings that do not work yet until Show upcoming settings is on, and hides them again when it is off", () => {
    const { root } = mount();
    const upcoming = root.querySelector<HTMLInputElement>(".st-upcoming input")!;
    expect(upcoming.checked).toBe(false);
    expect(root.querySelector('[data-setting="library.onDuplicate"]')).toBeNull();
    expect(root.querySelector('[data-setting="tools.managed"]')).toBeNull();
    expect(root.querySelector(".st-preview-badge")).toBeNull();
    expect(root.querySelector('[data-setting="reader.vimKeys"]')).not.toBeNull();
    upcoming.click();
    expect(root.querySelector('[data-setting="library.onDuplicate"]')).not.toBeNull();
    upcoming.click();
    expect(root.querySelector('[data-setting="library.onDuplicate"]')).toBeNull();
  });

  it("marks previews in words and changes them in memory only, never through the port", () => {
    const { root, port } = mount();
    root.querySelector<HTMLInputElement>(".st-upcoming input")!.click();
    const row = root.querySelector('[data-setting="library.onDuplicate"]') as HTMLElement;
    const card = row.closest(".settings-section") as HTMLElement;
    expect(card.querySelector("h2")?.textContent).toContain("Preview");
    expect(card.textContent).toContain("Not working yet");
    [...row.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "Skip")?.click();
    expect(row.querySelector('[aria-checked="true"]')?.textContent).toBe("Skip");
    expect(row.querySelector<HTMLElement>(".setting-reset")?.hidden).toBe(false);
    const key = control<HTMLInputElement>(root, "library.citeKeyFormat");
    key.value = "[Auth]-[year]";
    key.dispatchEvent(new Event("input"));
    expect(root.querySelector('[data-setting="library.citeKeyFormat"]')?.textContent).toContain("Example: Silva-2021");
    const mixed = root.querySelector('[data-setting="writing.compileDelayMs"]') as HTMLElement;
    expect(mixed.querySelector(".st-preview-badge")?.textContent).toBe("Preview");
    (root.querySelector('[data-setting="advanced.resetAll"] button') as HTMLButtonElement).click();
    expect(root.querySelector('[data-setting="advanced.resetAll"]')?.textContent).toContain("nothing was done");
    expect(root.querySelector('[data-setting="tools.managed"]')?.textContent).toContain("sample data");
    expect(root.querySelector('[data-setting="tools.helperManager"]')).toBeNull();
    expect(port.calls).toEqual([]);
  });

  it("lands an old category id on the category that holds its settings now", () => {
    const focus = createSettingsFocus();
    focus.ask("cells");
    expect(focus.current()).toEqual({ category: "tools", seq: 1 });
    focus.ask("scanned");
    expect(focus.current()).toEqual({ category: "library", seq: 2 });
    focus.ask("nowhere");
    expect(focus.current()).toEqual({ category: "library", seq: 2 });
    const { root, port } = mount();
    port.emit({ ...STATE, focus: { category: "tools", seq: 1 } });
    expect(shownCategories(root)).toEqual(["Tools"]);
    expect(root.querySelector('[data-setting="cells.pythonPath"]')?.closest(".st-category")?.id).toBe("settings-panel-tools");
  });

  it("switches category from the list and by the host's focus ask", () => {
    const { root, port } = mount();
    (root.querySelector("#settings-tab-reader") as HTMLButtonElement).click();
    expect(shownCategories(root)).toEqual(["Reader"]);
    port.emit({ ...STATE, focus: { category: "ai", seq: 1 } });
    expect(shownCategories(root)).toEqual(["AI"]);
    (root.querySelector("#settings-tab-reader") as HTMLButtonElement).click();
    port.emit({ ...STATE, focus: { category: "ai", seq: 1 } });
    expect(shownCategories(root)).toEqual(["Reader"]);
  });

  it("saves a switch, a number, a pick and a set of toggles, and resets a changed value", () => {
    const { root, port } = mount();
    control<HTMLInputElement>(root, "reader.vimKeys").click();
    const zoom = control<HTMLSelectElement>(root, "reader.defaultZoom");
    zoom.value = "auto";
    zoom.dispatchEvent(new Event("change"));
    const chips = [...root.querySelectorAll<HTMLButtonElement>(".st-chip")];
    chips.find((chip) => chip.textContent === "Venue")?.click();
    (root.querySelector('[data-setting="library.columns"] .setting-reset') as HTMLButtonElement).click();
    expect(port.calls).toEqual([
      ["set", "reader.vimKeys", true],
      ["set", "reader.defaultZoom", "auto"],
      ["set", "library.columns", ["creator", "venue", "year"]],
      ["set", "library.columns", undefined],
    ]);
  });

  it("refuses a number out of range, says why and shows the stored value again", () => {
    const { root, port } = mount();
    const delay = control<HTMLInputElement>(root, "reader.hoverDelayMs");
    delay.value = "5000";
    delay.dispatchEvent(new Event("change"));
    expect(port.calls).toEqual([]);
    expect(delay.value).toBe("300");
    expect(root.querySelector('[data-setting="reader.hoverDelayMs"] .st-error')?.textContent).toBe("Enter a number from 0 to 2000.");
  });

  it("dims a setting while the switch it depends on is off, and says which one", () => {
    const { root, port } = mount();
    const row = root.querySelector('[data-setting="reader.hoverDelayMs"]') as HTMLElement;
    expect(row.classList.contains("is-off")).toBe(true);
    expect(control<HTMLInputElement>(root, "reader.hoverDelayMs").disabled).toBe(true);
    expect(row.querySelector<HTMLElement>(".setting-off-hint")?.hidden).toBe(false);
    port.emit({ ...STATE, values: { ...STATE.values, "reader.hoverPreviews": { value: true, isDefault: true } } });
    expect(row.classList.contains("is-off")).toBe(false);
    expect(control<HTMLInputElement>(root, "reader.hoverDelayMs").disabled).toBe(false);
  });

  it("writes a secret once, never shows it back, and removes it", () => {
    const { root, port } = mount();
    const input = control<HTMLInputElement>(root, "ai.anthropicKey");
    expect(input.type).toBe("password");
    expect(root.querySelector('[data-setting="ai.anthropicKey"]')?.textContent).toContain("A key is saved on this device");
    input.value = "sk-123";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(input.value).toBe("");
    [...root.querySelectorAll<HTMLButtonElement>('[data-setting="ai.anthropicKey"] button')].find((b) => b.textContent === "Remove")?.click();
    expect(port.calls).toEqual([["secret", "ai.anthropicKey", "sk-123"], ["secret", "ai.anthropicKey", undefined]]);
  });

  it("runs an action, browses for a path and shows the path's status", () => {
    const { root, port } = mount();
    (root.querySelector('[data-setting="ai.rebuildIndex"] button') as HTMLButtonElement).click();
    (root.querySelector('[data-setting="cells.pythonPath"] .ls-btn') as HTMLButtonElement).click();
    (root.querySelector('[data-setting="general.libraryFolder"] .ls-btn') as HTMLButtonElement).click();
    expect(port.calls).toEqual([["action", "ai.rebuildIndex"], ["browse", "cells.pythonPath"], ["browse", "general.libraryFolder"]]);
    expect(root.querySelector('[data-setting="cells.pythonPath"] .st-status')?.textContent).toBe("Found /usr/bin/python3");
  });

  it("searches every category by label, description and keywords, and says when nothing matches", () => {
    const { root } = mount();
    const search = root.querySelector(".st-search-input") as HTMLInputElement;
    search.value = "vim";
    search.dispatchEvent(new Event("input"));
    expect(shownCategories(root)).toEqual(["Reader"]);
    const visible = [...root.querySelectorAll<HTMLElement>('.st-category:not([hidden]) [data-setting]')].filter((row) => !row.hidden);
    expect(visible.map((row) => row.dataset["setting"])).toEqual(["reader.vimKeys"]);
    search.value = "api key";
    search.dispatchEvent(new Event("input"));
    expect(shownCategories(root)).toEqual(["AI"]);
    search.value = "zzz";
    search.dispatchEvent(new Event("input"));
    expect(root.querySelector<HTMLElement>(".st-empty")?.hidden).toBe(false);
    expect(root.querySelector(".st-empty")?.textContent).toBe("No settings match “zzz”.");
    search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(shownCategories(root)).toEqual(["General"]);
  });

  it("keeps a number the user is typing when the host sends a new state", () => {
    const { root, port } = mount();
    port.emit({ ...STATE, values: { ...STATE.values, "reader.hoverPreviews": { value: true, isDefault: true } } });
    const delay = control<HTMLInputElement>(root, "reader.hoverDelayMs");
    delay.focus();
    delay.value = "45";
    port.emit({ ...STATE, values: { ...STATE.values, "reader.hoverPreviews": { value: true, isDefault: true }, "reader.hoverDelayMs": { value: 400, isDefault: false } } });
    expect(delay.value).toBe("45");
  });
});
