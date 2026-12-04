/** @jest-environment jsdom */
// Tests the AI category of the Settings view: cards only with state.ai, adding a connection, the key guess, Local only, the method switches,
// key notices, the card shown without LabShelf Helper, the similar papers card, and the search.
import type { SettingsTabPort, SettingsTabState } from "../../../src/settingsTab/settingsTab.js";
import type { AiSettingsOp, AiSettingsSnapshot } from "../../../src/settingsTab/aiSettingsTab.js";
import { mountSettingsTabView } from "../../../src/settingsTab/dom/settingsTabView.js";
import { DEFAULT_AI_SETTINGS, type AiSettings } from "../../../src/ai/aiSettings.js";

const SETTINGS: AiSettings = { ...DEFAULT_AI_SETTINGS, connections: [{ id: "anthropic", provider: "anthropic", name: "Anthropic" }] };

const AI: AiSettingsSnapshot = {
  settings: SETTINGS, keys: ["anthropic"], notices: [], available: true, functions: { readImages: true, similar: true },
  pix2tex: { state: "missing" }, index: { enabled: true, info: { papers: 12, bytes: 2048, model: "labshelf/hash-bow-384" } }, models: {}, tests: {},
};

const BASE: SettingsTabState = { values: { "reader.vimKeys": { value: false, isDefault: true } }, actions: [], panels: [], focus: { category: "ai", seq: 1 } };

function mount(state: SettingsTabState) {
  let listener: ((next: SettingsTabState) => void) | undefined;
  const ops: AiSettingsOp[] = [];
  const port: SettingsTabPort = {
    watch: (next) => { listener = next; next(state); return () => undefined; },
    set: async () => undefined, setSecret: async () => undefined, runAction: async () => undefined, browse: async () => undefined,
    ai: async (op) => { ops.push(op); },
  };
  const root = document.createElement("div");
  document.body.append(root);
  mountSettingsTabView(root, port);
  return { root, ops, emit: (next: SettingsTabState) => listener?.(next) };
}

const button = (root: ParentNode, text: string): HTMLButtonElement =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text && !b.closest("[hidden]"))!;
const type = (input: HTMLInputElement, value: string): void => { input.value = value; input.dispatchEvent(new Event("input")); };

describe("AI settings cards", () => {
  afterEach(() => { document.body.replaceChildren(); });

  it("shows the AI cards only when the host reports state.ai, and each feature card only where it is offered", () => {
    const without = mount(BASE);
    expect(without.root.querySelector('[data-setting="ai.connections"]')).toBeNull();
    expect(without.root.querySelector("#settings-tab-ai")).toBeNull();
    document.body.replaceChildren();
    const { root } = mount({ ...BASE, ai: { ...AI, functions: { readImages: true, similar: false } } });
    expect(root.querySelector('[data-setting="ai.connections"]')).not.toBeNull();
    expect(root.querySelector('[data-setting="ai.readImages"]')).not.toBeNull();
    expect(root.querySelector('[data-setting="ai.similar"]')).toBeNull();
    expect(root.querySelector('[data-setting="ai.anthropicKey"]')).toBeNull();
    expect(root.textContent).toContain("Key stored on this device");
  });

  it("adds a connection with a new id and the typed key, guessing the provider from a pasted key", () => {
    const { root, ops } = mount({ ...BASE, ai: AI });
    button(root, "Add connection").click();
    const key = root.querySelector<HTMLInputElement>("#ai-connection-form-key")!;
    type(key, "sk-ant-abc");
    expect(root.querySelector('.st-ai-form [role="radio"][aria-checked="true"]')?.textContent).toBe("Anthropic");
    type(key, "AIza123");
    expect(root.querySelector('.st-ai-form [role="radio"][aria-checked="true"]')?.textContent).toBe("Gemini");
    button(root, "Save").click();
    expect(ops).toEqual([{ op: "saveConnection", connection: { id: "gemini", provider: "gemini", name: "Gemini" }, key: "AIza123" }]);
  });

  it("keeps a picked provider when a key is pasted, and saves a local custom server without a key", () => {
    const { root, ops, emit } = mount({ ...BASE, ai: AI });
    button(root, "Add connection").click();
    button(root.querySelector(".st-ai-form")!, "Custom (OpenAI-compatible)").click();
    type(root.querySelector<HTMLInputElement>("#ai-connection-form-key")!, "sk-ant-abc");
    expect(root.querySelector('.st-ai-form [role="radio"][aria-checked="true"]')?.textContent).toBe("Custom (OpenAI-compatible)");
    type(root.querySelector<HTMLInputElement>("#ai-connection-form-key")!, "");
    const name = root.querySelector<HTMLInputElement>("#ai-connection-form-name")!;
    name.focus();
    type(name, "Ollama");
    emit({ ...BASE, ai: { ...AI, tests: { "connection:anthropic": { text: "Works", tone: "ok" } } } });
    expect(name.value).toBe("Ollama");
    expect(document.activeElement).toBe(name);
    type(root.querySelector<HTMLInputElement>("#ai-connection-form-url")!, "http://localhost:11434/v1/");
    button(root, "Save").click();
    expect(ops).toEqual([{ op: "saveConnection", connection: { id: "custom-2", provider: "custom", name: "Ollama", baseUrl: "http://localhost:11434/v1" } }]);
  });

  it("tests, edits keeping the id and the key, and removes only after the confirm", () => {
    const { root, ops } = mount({ ...BASE, ai: { ...AI, tests: { "connection:anthropic": { text: "Key works", tone: "ok" } } } });
    expect(root.querySelector('[data-connection="anthropic"]')?.textContent).toContain("Key works");
    root.querySelector<HTMLButtonElement>('[aria-label="Test Anthropic"]')!.click();
    root.querySelector<HTMLButtonElement>('[aria-label="Edit Anthropic"]')!.click();
    type(root.querySelector<HTMLInputElement>("#ai-connection-form-name")!, "Claude");
    button(root, "Save").click();
    root.querySelector<HTMLButtonElement>('[aria-label="Remove Anthropic"]')!.click();
    expect(ops).toHaveLength(2);
    button(root, "Remove Anthropic").click();
    expect(ops).toEqual([
      { op: "test", target: "connection:anthropic" },
      { op: "saveConnection", connection: { id: "anthropic", provider: "anthropic", name: "Claude" } },
      { op: "removeConnection", id: "anthropic" },
    ]);
  });

  it("turns Local only on and the methods of reading images off through setSettings", () => {
    const { root, ops } = mount({ ...BASE, ai: AI });
    root.querySelector<HTMLInputElement>("#ai-local-only")!.click();
    root.querySelector<HTMLInputElement>("#ai-read-arxiv")!.click();
    root.querySelector<HTMLInputElement>("#ai-read-ai")!.click();
    button(root, "Install (about 400 MB)").click();
    expect(ops).toEqual([
      { op: "setSettings", settings: { ...SETTINGS, localOnly: true } },
      { op: "setSettings", settings: { ...SETTINGS, readImages: { ...SETTINGS.readImages, arxiv: false } } },
      { op: "setSettings", settings: { ...SETTINGS, readImages: { ...SETTINGS.readImages, ai: false } } },
      { op: "installPix2tex" },
    ]);
    expect(root.textContent).toContain("Not installed");
    expect(root.textContent).toContain("LabShelf tries these in order");
  });

  it("says why the AI method cannot be used", () => {
    const { root } = mount({ ...BASE, ai: { ...AI, keys: [] } });
    expect(root.querySelector('[data-setting="ai.readImages"] .st-ai-warning')?.textContent).toBe("This connection has no key here");
  });

  it("offers Add key and Don't use here on a notice of a key added in another app", () => {
    const { root, ops } = mount({ ...BASE, ai: { ...AI, notices: [{ provider: "openai", app: "vscode", addedOn: "2026-12-04" }] } });
    expect(root.textContent).toContain("An OpenAI key was added in VS Code.");
    button(root, "Add key").click();
    expect(root.querySelector<HTMLElement>(".st-ai-form")?.hidden).toBe(false);
    expect(root.querySelector('.st-ai-form [role="radio"][aria-checked="true"]')?.textContent).toBe("OpenAI");
    button(root, "Don't use here").click();
    expect(ops).toEqual([{ op: "dismissNotice", provider: "openai" }]);
  });

  it("shows one card without controls when AI is not available in this browser", () => {
    const { root } = mount({ ...BASE, ai: { ...AI, available: false } });
    const category = root.querySelector<HTMLElement>("#settings-panel-ai")!;
    expect(category.textContent).toContain("Set it up in Tools");
    expect([...category.querySelectorAll("button, input, select")].filter((el) => !el.closest("[hidden]"))).toEqual([]);
    expect(root.querySelector('[data-setting="ai.readImages"]')).toBeNull();
  });

  it("drives Similar papers: index switch, method, the warning before sending text out, and Rebuild", () => {
    const { root, ops, emit } = mount({ ...BASE, ai: AI });
    const card = root.querySelector<HTMLElement>('[data-setting="ai.similar"]')!;
    expect(card.textContent).toContain("12 papers · ");
    root.querySelector<HTMLInputElement>("#ai-similar-index")!.click();
    button(card, "Embedding model from a connection").click();
    button(card, "Rebuild").click();
    expect(ops).toEqual([
      { op: "setIndexEnabled", enabled: false },
      { op: "setSettings", settings: { ...SETTINGS, similar: { ...SETTINGS.similar, method: "connection" } } },
      { op: "rebuildIndex" },
    ]);
    const local = { id: "ollama", provider: "custom" as const, name: "Ollama", baseUrl: "http://localhost:11434/v1" };
    emit({ ...BASE, ai: { ...AI, keys: ["anthropic", "openai"], index: { ...AI.index!, rebuilding: true },
      settings: { ...SETTINGS, connections: [...SETTINGS.connections, { id: "openai", provider: "openai", name: "OpenAI" }, local], similar: { ...SETTINGS.similar, method: "connection", connectionId: "openai" } } } });
    expect(card.textContent).toContain("Indexing sends the text of every paper to OpenAI.");
    expect(button(card, "Rebuilding…").disabled).toBe(true);
    expect(card.querySelector<HTMLInputElement>("#ai-similar-model")?.placeholder).toBe("Default: text-embedding-3-small");
  });

  it("finds the AI cards by ollama and pix2tex", () => {
    const { root } = mount({ ...BASE, ai: AI });
    const search = root.querySelector<HTMLInputElement>(".st-search-input")!;
    const visible = (): string[] => [...root.querySelectorAll<HTMLElement>(".st-category:not([hidden]) [data-setting]")].filter((r) => !r.hidden).map((r) => r.dataset["setting"]!);
    type(search, "ollama");
    expect(visible()).toEqual(["ai.connections"]);
    type(search, "pix2tex");
    expect(visible()).toEqual(expect.arrayContaining(["ai.readImages"]));
  });
});
