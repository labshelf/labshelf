// The pieces the AI cards of the Settings view share: buttons, the connection and model pickers of a feature, its Test with the result line,
// and the words of why a feature cannot use AI. Every piece keeps its DOM between states, so what the user is typing stays.
import { renderElement, renderIcon, type IconName } from "../../ui/dom/index.js";
import {
  resolveAiUse, type AiConnection, type AiProviderKind, type AiSettings, type AiUnusableReason,
} from "../../ai/aiSettings.js";
import type { AiSettingsOp, AiSettingsSnapshot, AiTestTarget } from "../aiSettingsTab.js";
import type { SettingsTabPort } from "../settingsTab.js";
import { renderStatusLine } from "./settingsText.js";

/** Sends an operation of the AI cards; a host without AI operations ignores it. */
export type AiSend = (op: AiSettingsOp) => void;

export function aiSender(port: SettingsTabPort): AiSend {
  return (op) => { void port.ai?.(op); };
}

export function renderAiButton(label: string, icon?: IconName, className = "ls-btn"): HTMLButtonElement {
  const button = renderElement("button", { class: className, type: "button", html: icon ? renderIcon(icon) : "" });
  button.append(renderElement("span", { text: label }));
  return button;
}

/** Sets a button's words, keeping its icon. */
export function setButtonText(button: HTMLButtonElement, text: string): void {
  const span = button.querySelector("span");
  if (span) span.textContent = text;
}

const AI_REASON_TEXT: Readonly<Record<AiUnusableReason, string>> = {
  noConnection: "Add a connection above",
  noKey: "This connection has no key here",
  localOnly: "Local only is on: this connection is not on this computer",
  noModel: "Pick a model",
};

/** A status line read aloud when it changes, e.g. a test's result. */
export function renderLiveLine(): ReturnType<typeof renderStatusLine> {
  const line = renderStatusLine();
  line.element.setAttribute("aria-live", "polite");
  return line;
}

/** A warning line under a feature's controls; hidden while there is nothing to say. */
export function renderWarning(): { element: HTMLElement; show(text: string | undefined): void } {
  const text = renderElement("span", { text: "" });
  const element = renderElement("p", { class: "st-ai-warning", role: "status", html: renderIcon("warning") }, text);
  element.hidden = true;
  return { element, show(value) { element.hidden = value === undefined; text.textContent = value ?? ""; } };
}

/** The connection, model and Test of one feature, e.g. the AI method of Read images or the embedding model of Similar papers. */
export interface AiPickView {
  element: HTMLElement;
  /** The connection the feature uses now (picked, or the first with a key), or why it cannot use one. */
  show(ai: AiSettingsSnapshot): { connection?: AiConnection; reason?: AiUnusableReason };
  setEnabled(enabled: boolean): void;
}

export interface AiPickOptions {
  /** Unique within the page, for the controls' ids. */
  id: string;
  send: AiSend;
  target: AiTestTarget;
  defaults: Readonly<Partial<Record<AiProviderKind, string>>>;
  read(settings: AiSettings): { connectionId?: string; model?: string };
  write(settings: AiSettings, pick: { connectionId?: string; model?: string }): AiSettings;
}

const FIRST_WITH_KEY = "";

/** Connection picker, model box with the models the connection's test listed, Test, its result and the warning of why AI cannot be used. */
export function renderAiPick(options: AiPickOptions): AiPickView {
  const { id, send } = options;
  let last: AiSettingsSnapshot | undefined;
  const select = renderElement("select", { id: `${id}-connection`, class: "ls-input st-select" });
  const listId = `${id}-models`;
  const model = renderElement("input", { id: `${id}-model`, class: "ls-input st-input st-input-text", type: "text", list: listId, spellcheck: "false", autocomplete: "off" });
  const datalist = renderElement("datalist", { id: listId });
  const test = renderAiButton("Test", "play");
  const result = renderLiveLine();
  const warning = renderWarning();
  const save = (pick: { connectionId?: string; model?: string }): void => {
    if (last) send({ op: "setSettings", settings: options.write(last.settings, pick) });
  };
  const current = (): { connectionId?: string; model?: string } => (last ? options.read(last.settings) : {});
  select.addEventListener("change", () => {
    const { model: chosen } = current();
    save({ ...(select.value !== FIRST_WITH_KEY ? { connectionId: select.value } : {}), ...(chosen ? { model: chosen } : {}) });
  });
  model.addEventListener("change", () => {
    const { connectionId } = current();
    const value = model.value.trim();
    save({ ...(connectionId ? { connectionId } : {}), ...(value ? { model: value } : {}) });
  });
  model.addEventListener("keydown", (event) => { if (event.key === "Enter") model.blur(); });
  test.addEventListener("click", () => send({ op: "test", target: options.target }));
  let shownOptions = "";
  let storedModel = "";
  const field = (label: string, forId: string, control: HTMLElement): HTMLElement =>
    renderElement("div", { class: "st-ai-field" }, renderElement("label", { class: "st-ai-field-label", for: forId, text: label }), control);
  const element = renderElement("div", { class: "st-ai-pick" },
    field("Connection", select.id, select), field("Model", model.id, model), datalist,
    renderElement("div", { class: "settings-actions" }, test), result.element, warning.element);
  return {
    element,
    show(ai) {
      last = ai;
      const pick = options.read(ai.settings);
      const signature = JSON.stringify(ai.settings.connections.map((c) => [c.id, c.name]));
      if (signature !== shownOptions) {
        shownOptions = signature;
        select.replaceChildren(renderElement("option", { value: FIRST_WITH_KEY, text: "First connection with a key" }),
          ...ai.settings.connections.map((c) => renderElement("option", { value: c.id, text: c.name })));
      }
      select.value = pick.connectionId ?? FIRST_WITH_KEY;
      const resolved = resolveAiUse(ai.settings, pick, (key) => ai.keys.includes(key), options.defaults);
      const connection = typeof resolved === "object" ? resolved.connection : ai.settings.connections.find((c) => c.id === pick.connectionId);
      const fallback = connection ? options.defaults[connection.provider] : undefined;
      model.placeholder = fallback ? `Default: ${fallback}` : "Model id";
      const models = connection ? ai.models[connection.id] ?? [] : [];
      datalist.replaceChildren(...models.map((value) => renderElement("option", { value })));
      const text = pick.model ?? "";
      if (document.activeElement !== model || model.value === storedModel) model.value = text;
      storedModel = text;
      result.show(ai.tests[options.target]);
      const reason = typeof resolved === "string" ? resolved : undefined;
      warning.show(reason ? AI_REASON_TEXT[reason] : undefined);
      return { ...(connection ? { connection } : {}), ...(reason ? { reason } : {}) };
    },
    setEnabled(enabled) { select.disabled = !enabled; model.disabled = !enabled; test.disabled = !enabled; },
  };
}

/** A row of radio buttons labelled by `labelId`: a click calls `onPick` with the button's value, and the arrow keys move to the next enabled button and pick it. */
export function renderRadioGroup<T extends string>(labelId: string, options: ReadonlyArray<readonly [T, string]>, onPick: (value: T, button: HTMLButtonElement) => void): { group: HTMLElement; radios: HTMLButtonElement[] } {
  const group = renderElement("div", { class: "st-segmented", role: "radiogroup", "aria-labelledby": labelId });
  const radios = options.map(([value, label]) => {
    const button = renderElement("button", { type: "button", role: "radio", "aria-checked": "false", "data-value": value, text: label });
    button.addEventListener("click", () => onPick(value, button));
    return button;
  });
  group.append(...radios);
  group.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    const at = radios.indexOf(event.target as HTMLButtonElement);
    if (step === 0 || at === -1) return;
    event.preventDefault();
    const next = radios[(at + step + radios.length) % radios.length];
    if (next && !next.disabled) { next.focus(); next.click(); }
  });
  return { group, radios };
}
