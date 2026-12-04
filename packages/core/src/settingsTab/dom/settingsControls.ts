// The control of each kind of setting in the Settings view: what it shows, what it saves through the port, and how a new state reaches it without overwriting what the user is still typing.
import { renderElement, renderIcon, renderSwitch } from "../../ui/dom/index.js";
import type { SettingsFieldItem, SettingsOption } from "../catalog.js";
import type { SettingsTabEntry, SettingsTabPort, SettingsTabValue } from "../settingsTab.js";
import { renderStatusLine } from "./settingsText.js";

/** One control: its element, whether it sits under the label (wide controls) or beside it, and how a state and the enabled flag reach it. */
export interface ControlView {
  element: HTMLElement;
  stacked: boolean;
  /** A line the row shows under its description, e.g. what the chosen option does. */
  aside?: HTMLElement;
  show(entry: SettingsTabEntry): void;
  setEnabled(enabled: boolean): void;
}

export interface ControlContext {
  port: SettingsTabPort;
  item: SettingsFieldItem;
  /** The control's id; the row's label points at it. */
  id: string;
  /** The label element's id, for controls that are groups of buttons. */
  labelId: string;
}

function renderButton(label: string, className = "ls-btn"): HTMLButtonElement {
  return renderElement("button", { class: className, type: "button", text: label });
}

function renderSwitchControl({ port, item, id }: ControlContext): ControlView {
  const control = renderSwitch(id, (checked) => { void port.set(item.id, checked); });
  return {
    element: control, stacked: false,
    show: (entry) => { control.checked = entry.value === true; },
    setEnabled: (enabled) => { control.disabled = !enabled; },
  };
}

/** A value read back from a text box: a number in range, a list of words, or a line; undefined when the text is not a valid number. */
function parseSettingInput(item: SettingsFieldItem, text: string): SettingsTabValue | undefined {
  const trimmed = text.trim();
  if (item.kind === "list") return trimmed.split(/[\s,]+/).filter((word) => word !== "");
  if (item.kind !== "number") return trimmed;
  if (trimmed === "") return undefined;
  const number = Number(trimmed);
  if (!Number.isFinite(number)) return undefined;
  if (item.min !== undefined && number < item.min) return undefined;
  if (item.max !== undefined && number > item.max) return undefined;
  return number;
}

function rangeText(item: SettingsFieldItem): string {
  if (item.min !== undefined && item.max !== undefined) return `Enter a number from ${item.min} to ${item.max}.`;
  if (item.min !== undefined) return `Enter a number of at least ${item.min}.`;
  return "Enter a number.";
}

/**
 * A number, text, list or editable path box, saved on change (Enter or leaving it). An empty text goes back to the default;
 * an invalid number says why and shows the stored value again.
 */
function renderInputBox({ port, item, id }: ControlContext): { input: HTMLInputElement; error: HTMLElement; show(entry: SettingsTabEntry): void } {
  const input = renderElement("input", {
    id, class: `ls-input st-input st-input-${item.kind}`, type: item.kind === "number" ? "number" : "text", placeholder: item.placeholder ?? "",
    min: item.min, max: item.max, spellcheck: "false",
  });
  const error = renderElement("p", { class: "st-error", role: "alert", text: "" });
  error.hidden = true;
  let stored = "";
  input.addEventListener("input", () => { error.hidden = true; });
  input.addEventListener("change", () => {
    if (input.value.trim() === "" && item.kind !== "number") { void port.set(item.id, undefined); return; }
    const value = parseSettingInput(item, input.value);
    if (value === undefined) { error.textContent = rangeText(item); error.hidden = false; input.value = stored; return; }
    void port.set(item.id, value);
  });
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") input.blur(); });
  return {
    input, error,
    show: (entry) => {
      const text = Array.isArray(entry.value) ? entry.value.join(", ") : String(entry.value);
      // A value the user is still typing is kept; only a box that still shows the last stored value follows the store.
      if (document.activeElement !== input || input.value === stored) input.value = text;
      stored = text;
    },
  };
}

/** The line under a text box computed from what it holds, e.g. a cite key pattern's example; it follows the typing. */
function exampleLine(item: SettingsFieldItem, input: HTMLInputElement): { element: HTMLElement; update(): void } | undefined {
  const example = item.example;
  if (!example) return undefined;
  const element = renderElement("div", { class: "st-option-note", "aria-live": "polite", text: "" });
  const update = (): void => { element.textContent = example(input.value); };
  input.addEventListener("input", update);
  return { element, update };
}

/** A number or a line of text sits beside the label; a list of words takes the row's width under it. */
function renderInputControl(context: ControlContext): ControlView {
  const box = renderInputBox(context);
  const unit = context.item.unit ? renderElement("span", { class: "st-unit", text: context.item.unit }) : null;
  const line = renderElement("div", { class: "st-input-line" }, box.input, unit);
  const example = exampleLine(context.item, box.input);
  return {
    element: renderElement("div", { class: "st-input-wrap" }, line, box.error), stacked: context.item.kind === "list",
    ...(example ? { aside: example.element } : {}),
    show: (entry) => { box.show(entry); example?.update(); },
    setEnabled: (enabled) => { box.input.disabled = !enabled; },
  };
}

function optionNote(options: readonly SettingsOption[]): { element: HTMLElement; show(value: string): void } {
  const element = renderElement("div", { class: "st-option-note", text: "" });
  return {
    element,
    show(value) {
      const chosen = options.find((option) => option.value === value);
      // Plain text: an option's note may quote markup, e.g. LaTeX's ``quote''.
      element.textContent = chosen?.description ?? "";
      element.hidden = !chosen?.description;
    },
  };
}

function renderPick({ port, item, id }: ControlContext): ControlView {
  const options = item.options ?? [];
  const select = renderElement("select", { id, class: "ls-input st-select" },
    ...options.map((option) => renderElement("option", { value: option.value, text: option.label })));
  const note = optionNote(options);
  select.addEventListener("change", () => { note.show(select.value); void port.set(item.id, select.value); });
  return {
    element: select, stacked: false, aside: note.element,
    show: (entry) => { select.value = String(entry.value); note.show(select.value); },
    setEnabled: (enabled) => { select.disabled = !enabled; },
  };
}

/** Arrow keys move between the buttons of a row of choices, as in a radio group. */
export function moveWithArrows(group: HTMLElement, event: KeyboardEvent): void {
  const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
  if (step === 0) return;
  const buttons = [...group.querySelectorAll<HTMLButtonElement>("button")];
  const at = buttons.indexOf(event.target as HTMLButtonElement);
  if (at === -1) return;
  event.preventDefault();
  const next = buttons[(at + step + buttons.length) % buttons.length];
  next?.focus();
  next?.click();
}

/**
 * A radio group of one button per option, as the segmented row and the swatches draw it: a click saves a new choice, the arrow keys move
 * between choices, and `show` checks the chosen one and makes it the group's tab stop.
 */
function renderRadioGroup(
  { port, item, labelId }: ControlContext, className: string, renderOption: (option: SettingsOption) => HTMLButtonElement,
): { group: HTMLElement; show(value: SettingsTabValue): void; setEnabled(enabled: boolean): void } {
  const group = renderElement("div", { class: className, role: "radiogroup", "aria-labelledby": labelId });
  const buttons = (item.options ?? []).map((option) => {
    const button = renderOption(option);
    button.dataset["value"] = option.value;
    button.setAttribute("role", "radio");
    button.setAttribute("aria-checked", "false");
    button.addEventListener("click", () => { if (button.getAttribute("aria-checked") !== "true") void port.set(item.id, option.value); });
    return button;
  });
  group.append(...buttons);
  group.addEventListener("keydown", (event) => moveWithArrows(group, event));
  return {
    group,
    show(value) {
      for (const button of buttons) {
        const on = button.dataset["value"] === value;
        button.setAttribute("aria-checked", String(on));
        button.tabIndex = on ? 0 : -1;
      }
    },
    setEnabled: (enabled) => { for (const button of buttons) button.disabled = !enabled; },
  };
}

function renderSegmented(context: ControlContext): ControlView {
  const radios = renderRadioGroup(context, "st-segmented", (option) => renderElement("button", { type: "button", text: option.label }));
  const note = optionNote(context.item.options ?? []);
  return {
    element: radios.group, stacked: false, aside: note.element,
    show: (entry) => { radios.show(entry.value); note.show(String(entry.value)); },
    setEnabled: radios.setEnabled,
  };
}

function renderMulti({ port, item, labelId }: ControlContext): ControlView {
  const options = item.options ?? [];
  const group = renderElement("div", { class: "st-chips", role: "group", "aria-labelledby": labelId });
  let chosen: string[] = [];
  const buttons = options.map((option) => {
    const button = renderElement("button", { type: "button", class: "st-chip", "aria-pressed": "false", html: renderIcon("check") });
    button.append(renderElement("span", { text: option.label }));
    button.addEventListener("click", () => {
      const next = chosen.includes(option.value) ? chosen.filter((value) => value !== option.value) : [...chosen, option.value];
      // The catalog's order, whatever order they were clicked in.
      void port.set(item.id, options.map((o) => o.value).filter((value) => next.includes(value)));
    });
    return { button, value: option.value };
  });
  group.append(...buttons.map(({ button }) => button));
  return {
    element: group, stacked: true,
    show: (entry) => {
      chosen = Array.isArray(entry.value) ? entry.value : [];
      for (const { button, value } of buttons) button.setAttribute("aria-pressed", String(chosen.includes(value)));
    },
    setEnabled: (enabled) => { for (const { button } of buttons) button.disabled = !enabled; },
  };
}

function renderPath(context: ControlContext): ControlView {
  const { port, item } = context;
  const browse = renderElement("button", { class: "ls-btn", type: "button", html: renderIcon("folder-open") });
  browse.append(renderElement("span", { text: item.browseLabel ?? "Browse…" }));
  browse.addEventListener("click", () => { void port.browse(item.id); });
  const status = renderStatusLine();
  if (item.readOnly) {
    const well = renderElement("code", { id: context.id, class: "st-path-well", text: "" });
    return {
      element: renderElement("div", { class: "st-path" }, renderElement("div", { class: "st-input-line" }, well, browse), status.element), stacked: true,
      show: (entry) => { well.textContent = String(entry.value) || "No folder chosen"; status.show(entry.status); },
      setEnabled: (enabled) => { browse.disabled = !enabled; },
    };
  }
  const box = renderInputBox(context);
  return {
    element: renderElement("div", { class: "st-path" }, renderElement("div", { class: "st-input-line" }, box.input, browse), box.error, status.element), stacked: true,
    show: (entry) => { box.show(entry); status.show(entry.status); },
    setEnabled: (enabled) => { box.input.disabled = !enabled; browse.disabled = !enabled; },
  };
}

function renderSecret({ port, item, id }: ControlContext): ControlView {
  const input = renderElement("input", { id, class: "ls-input st-input", type: "password", autocomplete: "off", spellcheck: "false", placeholder: "Paste a key" });
  const save = renderButton("Save", "ls-btn ls-btn-primary");
  const remove = renderButton("Remove");
  const status = renderStatusLine();
  const sync = (): void => { save.disabled = input.value.trim() === ""; };
  const submit = (): void => {
    const value = input.value.trim();
    if (value === "") return;
    input.value = "";
    sync();
    void port.setSecret(item.id, value);
  };
  save.addEventListener("click", submit);
  remove.addEventListener("click", () => { void port.setSecret(item.id, undefined); });
  input.addEventListener("input", sync);
  input.addEventListener("keydown", (event) => { if (event.key === "Enter") submit(); });
  sync();
  return {
    element: renderElement("div", { class: "st-path" }, renderElement("div", { class: "st-input-line" }, input, save, remove), status.element), stacked: true,
    show: (entry) => {
      remove.hidden = !entry.isSet;
      input.placeholder = entry.isSet ? "Paste a new key to replace it" : "Paste a key";
      status.show(entry.status ?? (entry.isSet ? { text: "A key is saved on this device", tone: "ok" } : { text: "No key saved", tone: "idle" }));
    },
    setEnabled: (enabled) => { input.disabled = !enabled; save.disabled = !enabled || input.value.trim() === ""; remove.disabled = !enabled; },
  };
}

/** Colour swatches as a radio group: each names its colour to a screen reader and in its tooltip, the chosen one carries a check, and its name shows under the description. */
function renderSwatches(context: ControlContext): ControlView {
  const options = context.item.options ?? [];
  const radios = renderRadioGroup(context, "st-swatches", (option) => {
    const button = renderElement("button", { type: "button", class: "st-swatch", "aria-label": option.label, title: option.label, html: renderIcon("check") });
    button.style.setProperty("--st-swatch", option.value);
    return button;
  });
  const name = renderElement("div", { class: "st-option-note", text: "" });
  return {
    element: radios.group, stacked: false, aside: name,
    show: (entry) => { radios.show(entry.value); name.textContent = options.find((option) => option.value === entry.value)?.label ?? ""; },
    setEnabled: radios.setEnabled,
  };
}

export function renderControl(context: ControlContext): ControlView {
  switch (context.item.kind) {
    case "switch": return renderSwitchControl(context);
    case "pick": return renderPick(context);
    case "segmented": return renderSegmented(context);
    case "multi": return renderMulti(context);
    case "path": return renderPath(context);
    case "secret": return renderSecret(context);
    case "swatch": return renderSwatches(context);
    case "number": case "text": case "list": return renderInputControl(context);
  }
}
