/** @jest-environment jsdom */
// Tests the Settings view: categories from the catalog, only what the host provides, saving each kind, Reset, dependent rows, actions, panels, search and focus asks.
import { createSettingsFocus, type SettingsTabPort, type SettingsTabState, type SettingsTabValue } from "../../../src/settingsTab/settingsTab.js";
import { mountSettingsTabView } from "../../../src/settingsTab/dom/settingsTabView.js";
import { DEFAULT_AI_SETTINGS, type AiSettings } from "../../../src/ai/aiSettings.js";
import type { AiSettingsOp } from "../../../src/settingsTab/aiSettingsTab.js";

const STATE: SettingsTabState = {
  values: {
    "general.libraryFolder": { value: "/Users/me/Library", isDefault: true },
    "reader.vimKeys": { value: false, isDefault: true },
    "reader.hoverPreviews": { value: false, isDefault: true },
    "reader.hoverDelayMs": { value: 300, isDefault: false },
    "reader.defaultZoom": { value: "page-width", isDefault: true },
    "library.columns": { value: ["creator", "year"], isDefault: false },
    "cells.pythonPath": { value: "", isDefault: true, status: { text: "Found /usr/bin/python3", tone: "ok" } },
  },
  actions: ["library.makeSearchable"],
  panels: ["account", "proxies"],
  ai: { settings: DEFAULT_AI_SETTINGS, keys: [], notices: [], available: true, functions: { readImages: true, similar: false, glossary: true }, models: {}, tests: {} },
};

function fakePort(initial: SettingsTabState = STATE) {
  let listener: ((state: SettingsTabState) => void) | undefined;
  const port = {
    calls: [] as Array<[string, string, (SettingsTabValue | undefined)?]>,
    emit: (state: SettingsTabState) => listener?.(state),
    watch: (next: (state: SettingsTabState) => void) => { listener = next; next(initial); return () => { listener = undefined; }; },
    set: async (id: string, value: SettingsTabValue | undefined) => { port.calls.push(["set", id, value]); },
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
    expect(root.querySelector('[data-setting="tools.managed"]')).toBeNull();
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

  it("runs an action, browses for a path and shows the path's status", () => {
    const { root, port } = mount();
    port.emit({ ...STATE, values: { ...STATE.values, "ocr.enabled": { value: true, isDefault: true } } });
    (root.querySelector('[data-setting="library.makeSearchable"] button') as HTMLButtonElement).click();
    (root.querySelector('[data-setting="cells.pythonPath"] .ls-btn') as HTMLButtonElement).click();
    (root.querySelector('[data-setting="general.libraryFolder"] .ls-btn') as HTMLButtonElement).click();
    expect(port.calls).toEqual([["action", "library.makeSearchable"], ["browse", "cells.pythonPath"], ["browse", "general.libraryFolder"]]);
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

  describe("Glossary card", () => {
    const WITH_CONNECTION: AiSettings = { ...DEFAULT_AI_SETTINGS, connections: [{ id: "anthropic", name: "Anthropic", provider: "anthropic" }] } as AiSettings;
    function mountGlossary(settings: AiSettings = WITH_CONNECTION) {
      const ops: AiSettingsOp[] = [];
      const port = { ...fakePort({ ...STATE, ai: { ...STATE.ai!, settings } }), ai: async (op: AiSettingsOp) => { ops.push(op); } };
      const { root } = mount(port);
      (root.querySelector("#settings-tab-ai") as HTMLButtonElement).click();
      const card = root.querySelector('[data-setting="ai.glossary"]') as HTMLElement;
      return { root, port, ops, card };
    }
    const radios = (card: HTMLElement): HTMLButtonElement[] => [...card.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const saved = (ops: AiSettingsOp[]): AiSettings[] => ops.flatMap((op) => (op.op === "setSettings" ? [op.settings] : []));

    it("shows the Glossary card after Read images with the three modes, On demand by default, and saves Automatic", () => {
      const { root, ops, card } = mountGlossary();
      expect(card).not.toBeNull();
      const order = [...root.querySelectorAll<HTMLElement>('[data-setting^="ai."]')].map((row) => row.dataset["setting"]);
      expect(order.indexOf("ai.glossary")).toBe(order.indexOf("ai.readImages") + 1);
      expect(card.querySelector("h2")?.textContent).toContain("Glossary");
      expect(card.textContent).toContain("Generate or refine paper glossaries with AI. Glossaries are always built locally first.");
      expect(card.textContent).toContain("Glossary with AI");
      expect(radios(card).map((radio) => radio.textContent)).toEqual(["Off", "On demand", "Automatic"]);
      expect(radios(card).find((radio) => radio.getAttribute("aria-checked") === "true")?.textContent).toBe("On demand");
      radios(card).find((radio) => radio.textContent === "Automatic")!.click();
      expect(saved(ops).map((s) => s.glossary)).toEqual([{ mode: "auto" }]);
    });

    it("saves the connection and model pick in glossary and keeps the other functions as they were", () => {
      const { ops, card } = mountGlossary();
      const select = card.querySelector("select") as HTMLSelectElement;
      select.value = "anthropic";
      select.dispatchEvent(new Event("change"));
      const model = card.querySelector('input[type="text"]') as HTMLInputElement;
      model.value = "claude-small";
      model.dispatchEvent(new Event("change"));
      const [first, second] = saved(ops);
      expect(first?.glossary).toEqual({ mode: "demand", connectionId: "anthropic" });
      expect(first?.readImages).toEqual(DEFAULT_AI_SETTINGS.readImages);
      expect(second?.glossary).toEqual({ mode: "demand", model: "claude-small" });
    });

    it("disables the connection and model pick while the mode is Off, and tests the glossary target", () => {
      const { port, ops, card } = mountGlossary({ ...WITH_CONNECTION, glossary: { mode: "off" } });
      const select = card.querySelector("select") as HTMLSelectElement;
      const model = card.querySelector('input[type="text"]') as HTMLInputElement;
      const test = [...card.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Test")!;
      expect([select.disabled, model.disabled, test.disabled]).toEqual([true, true, true]);
      port.emit({ ...STATE, ai: { ...STATE.ai!, settings: { ...WITH_CONNECTION, glossary: { mode: "demand" } } } });
      expect([select.disabled, model.disabled, test.disabled]).toEqual([false, false, false]);
      test.click();
      expect(ops).toEqual([{ op: "test", target: "glossary" }]);
    });

    it("hides the card where the host does not offer the glossary function", () => {
      const port = fakePort({ ...STATE, ai: { ...STATE.ai!, functions: { readImages: true, similar: false } } });
      const { root } = mount(port);
      expect(root.querySelector('[data-setting="ai.glossary"]')).toBeNull();
    });
  });
});
