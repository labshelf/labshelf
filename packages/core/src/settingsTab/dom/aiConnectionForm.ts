// The form that adds or edits an AI connection inside the Connections card: provider, name, base URL (custom only) and key. It stays in the
// DOM between states, so a new state never loses what is typed; a pasted key picks the provider when the user has not picked one.
import { renderElement } from "../../ui/dom/index.js";
import {
  AI_PROVIDER_KINDS, AI_PROVIDER_NAMES, guessAiProvider, isLocalUrl, newConnectionId, type AiConnection, type AiProviderKind,
} from "../../ai/aiSettings.js";
import type { AiSettingsSnapshot } from "../aiSettingsTab.js";
import { renderAiButton, renderRadioGroup, type AiSend } from "./aiCardParts.js";

export interface ConnectionFormView {
  element: HTMLElement;
  /** Opens the form to add a connection, with `provider` already picked when given (Add key of a notice). */
  openAdd(provider?: AiProviderKind): void;
  openEdit(connection: AiConnection): void;
  close(): void;
  show(ai: AiSettingsSnapshot): void;
}

const URL_PLACEHOLDER = "https://openrouter.ai/api/v1 or http://localhost:11434/v1";

export function renderConnectionForm(id: string, send: AiSend, onClose: () => void): ConnectionFormView {
  let last: AiSettingsSnapshot | undefined;
  let editing: AiConnection | undefined;
  let provider: AiProviderKind | undefined;
  /** True once the user clicked a provider (or the form opened with one); a pasted key then no longer changes it. */
  let picked = false;
  const title = renderElement("h3", { class: "st-ai-form-title", id: `${id}-title`, text: "Add connection" });
  const providerLabel = renderElement("span", { class: "st-ai-field-label", id: `${id}-provider-label`, text: "Provider" });
  const { group, radios } = renderRadioGroup(providerLabel.id, AI_PROVIDER_KINDS.map((kind) => [kind, AI_PROVIDER_NAMES[kind]] as const), (kind) => { picked = true; setProvider(kind); });
  const name = renderElement("input", { id: `${id}-name`, class: "ls-input st-input", type: "text", spellcheck: "false", autocomplete: "off" });
  const baseUrl = renderElement("input", { id: `${id}-url`, class: "ls-input st-input", type: "url", spellcheck: "false", autocomplete: "off", placeholder: URL_PLACEHOLDER });
  const key = renderElement("input", { id: `${id}-key`, class: "ls-input st-input", type: "password", spellcheck: "false", autocomplete: "off" });
  const error = renderElement("p", { class: "st-error", role: "alert", text: "" });
  error.hidden = true;
  const save = renderAiButton("Save", "check", "ls-btn ls-btn-primary");
  const cancel = renderAiButton("Cancel");
  const removeKey = renderAiButton("Remove key", "trash", "ls-btn st-btn-danger");
  const field = (label: string, control: HTMLElement): HTMLElement =>
    renderElement("div", { class: "st-ai-field" }, renderElement("label", { class: "st-ai-field-label", for: control.id, text: label }), control);
  const urlField = field("Base URL", baseUrl);
  const keyField = field("Key", key);
  const element = renderElement("form", { class: "st-ai-form", "aria-labelledby": title.id, novalidate: true },
    title, renderElement("div", { class: "st-ai-field" }, providerLabel, group), field("Name", name), urlField, keyField, error,
    renderElement("div", { class: "settings-actions" }, save, cancel, removeKey));
  element.hidden = true;

  const syncKeyHint = (): void => {
    const local = provider === "custom" && isLocalUrl(baseUrl.value.trim());
    const stored = editing !== undefined && last?.keys.includes(editing.id) === true;
    key.placeholder = stored ? "Leave empty to keep the stored key" : local ? "Optional for a local server" : "Paste a key";
    removeKey.hidden = !stored;
  };
  function setProvider(kind: AiProviderKind | undefined): void {
    provider = kind;
    for (const radio of radios) {
      const on = radio.dataset["value"] === kind;
      radio.setAttribute("aria-checked", String(on));
      radio.tabIndex = on || (kind === undefined && radio === radios[0]) ? 0 : -1;
    }
    urlField.hidden = kind !== "custom";
    name.placeholder = kind ? AI_PROVIDER_NAMES[kind] : "e.g. Ollama on this Mac";
    syncKeyHint();
  }
  const fail = (text: string): void => { error.textContent = text; error.hidden = false; };
  const reset = (): void => {
    name.value = ""; baseUrl.value = ""; key.value = ""; error.hidden = true; picked = false; editing = undefined; setProvider(undefined);
  };
  const close = (): void => { element.hidden = true; reset(); onClose(); };

  key.addEventListener("input", () => {
    error.hidden = true;
    if (picked) return;
    const guess = guessAiProvider(key.value);
    if (guess) setProvider(guess);
  });
  baseUrl.addEventListener("input", () => { error.hidden = true; syncKeyHint(); });
  name.addEventListener("input", () => { error.hidden = true; });
  element.addEventListener("submit", (event) => { event.preventDefault(); submit(); });
  save.addEventListener("click", () => submit());
  cancel.addEventListener("click", close);
  element.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.stopPropagation(); close(); } });
  removeKey.addEventListener("click", () => { if (editing) send({ op: "saveConnection", connection: editing, key: "" }); });

  function submit(): void {
    if (!last) return;
    if (!provider) { fail("Pick a provider."); return; }
    const url = baseUrl.value.trim().replace(/\/+$/, "");
    if (provider === "custom") {
      try { new URL(url); } catch { fail("Enter the server's base URL, e.g. http://localhost:11434/v1."); return; }
    }
    const keyText = key.value.trim();
    const local = provider === "custom" && isLocalUrl(url);
    if (!editing && keyText === "" && !local) { fail("Paste a key; only a connection to a local server works without one."); return; }
    const connection: AiConnection = {
      id: editing?.id ?? newConnectionId(last.settings, provider), provider,
      name: name.value.trim() || (provider === "custom" ? hostOf(url) : AI_PROVIDER_NAMES[provider]),
      ...(provider === "custom" ? { baseUrl: url } : {}),
    };
    send({ op: "saveConnection", connection, ...(keyText !== "" ? { key: keyText } : {}) });
    close();
  }
  reset();

  return {
    element, close,
    openAdd(kind) {
      reset();
      title.textContent = "Add connection";
      if (kind) { picked = true; setProvider(kind); }
      element.hidden = false;
      (kind ? key : radios[0])?.focus();
    },
    openEdit(connection) {
      reset();
      editing = connection;
      picked = true;
      title.textContent = `Edit ${connection.name}`;
      name.value = connection.name;
      baseUrl.value = connection.baseUrl ?? "";
      setProvider(connection.provider);
      element.hidden = false;
      name.focus();
    },
    show(ai) {
      last = ai;
      if (editing) editing = ai.settings.connections.find((c) => c.id === editing?.id) ?? editing;
      syncKeyHint();
    },
  };
}

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return AI_PROVIDER_NAMES.custom; }
}
