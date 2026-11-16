// Mounts the Settings tab: the library folder, then one section per settings group with a control per setting, each saved as it changes.
import {
  renderActionButton, renderCheckboxField, renderElement, renderInlineCode, renderNumberField, renderPickField, renderSettingRow, renderSettingsPage,
  renderSettingsSection, renderTextField,
} from "../../ui/dom/index.js";
import type { SettingsTabField, SettingsTabPort, SettingsTabState, SettingsTabValue } from "../settingsTab.js";

/** Text where `code` spans become inline code; everything else stays text, so no markup is injected. */
function describe(text: string): Array<string | Node> {
  return text.split("`").map((part, index) => (index % 2 === 1 ? renderInlineCode(part) : part)).filter((part) => part !== "");
}

/** One control: its row and the function that shows a new value without overwriting what the user is still typing. */
interface FieldView { element: HTMLElement; show(field: SettingsTabField): void }

function controlId(key: string): string {
  return `setting-${key.replace(/[^a-zA-Z0-9]+/g, "-")}`;
}

function listText(value: SettingsTabValue): string {
  return Array.isArray(value) ? value.join(", ") : String(value);
}

/** The text a number, text or list field saves, read back into the setting's type; undefined when it is not valid. */
function parseInput(field: SettingsTabField, text: string): SettingsTabValue | undefined {
  const trimmed = text.trim();
  if (field.kind === "list") return trimmed.split(/[\s,]+/).filter((word) => word !== "");
  if (field.kind !== "number") return trimmed;
  if (trimmed === "") return undefined;
  const number = Number(trimmed);
  if (!Number.isFinite(number)) return undefined;
  if (field.min !== undefined && number < field.min) return undefined;
  if (field.max !== undefined && number > field.max) return undefined;
  return number;
}

/** A switch carrying the setting's label, acting on click (a click already carries the new value). */
function renderBooleanField(port: SettingsTabPort, field: SettingsTabField): { control: Node; show(field: SettingsTabField): void } {
  const box = renderCheckboxField({ id: controlId(field.key), label: field.label });
  box.control.setAttribute("role", "switch");
  box.control.addEventListener("click", () => { void port.set(field.key, box.control.checked); });
  return { control: box.element, show: (next) => { box.control.checked = next.value === true; } };
}

/** A picker of the allowed values, with the chosen value's description under it. */
function renderPickControl(port: SettingsTabPort, field: SettingsTabField): { control: Node; show(field: SettingsTabField): void } {
  const options = field.options ?? [];
  const pick = renderPickField({ id: controlId(field.key), options: options.map((option) => ({ value: option.value, label: option.value })), width: "md" });
  const note = renderElement("div", { class: "setting-desc settings-tab-option", text: "" });
  const showNote = (): void => {
    const chosen = options.find((option) => option.value === pick.control.value);
    note.replaceChildren(...describe(chosen?.description ?? ""));
    note.hidden = !chosen?.description;
  };
  pick.control.addEventListener("change", () => { showNote(); void port.set(field.key, pick.control.value); });
  return {
    control: renderElement("div", {}, pick.element, note),
    show: (next) => { pick.control.value = String(next.value); showNote(); },
  };
}

/** A number, text or list input, saved on change (Enter or leaving it); an invalid number goes back to the stored one. */
function renderInputControl(port: SettingsTabPort, field: SettingsTabField): { control: Node; show(field: SettingsTabField): void } {
  const id = controlId(field.key);
  const input = field.kind === "number"
    ? renderNumberField({ id, min: field.min ?? Number.MIN_SAFE_INTEGER, max: field.max ?? Number.MAX_SAFE_INTEGER, step: 1, width: "sm" })
    : renderTextField({ id, type: "text", placeholder: field.kind === "list" ? "Comma-separated" : "Automatic" });
  let stored = "";
  input.control.addEventListener("change", () => {
    const value = parseInput(field, input.control.value);
    if (value === undefined) { input.control.value = stored; return; }
    void port.set(field.key, value);
  });
  input.control.addEventListener("keydown", (event) => { if (event.key === "Enter") input.control.blur(); });
  return {
    control: input.element,
    show: (next) => {
      const text = listText(next.value);
      // A value the user is still typing is kept; only a field that still shows the last stored value follows the store.
      if (document.activeElement !== input.control || input.control.value === stored) input.control.value = text;
      stored = text;
    },
  };
}

function renderField(port: SettingsTabPort, field: SettingsTabField): FieldView {
  const inner = field.kind === "boolean" ? renderBooleanField(port, field)
    : field.kind === "pick" ? renderPickControl(port, field)
      : renderInputControl(port, field);
  const reset = renderActionButton({ label: "Reset", icon: "undo-2", onClick: () => port.set(field.key, undefined) });
  reset.classList.add("settings-tab-reset");
  const control = renderElement("div", { class: "settings-tab-control" }, inner.control, reset);
  const row = field.kind === "boolean"
    ? renderSettingRow({ description: describe(field.description) }, control)
    : renderSettingRow({ label: field.label, labelFor: controlId(field.key), description: describe(field.description) }, control);
  return {
    element: row,
    show: (next) => { inner.show(next); reset.hidden = next.isDefault; },
  };
}

/** The library folder section: where the open library lives and the button that changes it. */
function renderLibrarySection(port: SettingsTabPort): { element: HTMLElement; show(state: SettingsTabState): void } {
  const path = renderElement("code", { class: "settings-tab-path", text: "" });
  const none = renderElement("p", { class: "settings-desc", text: "No library folder is open." });
  const change = renderActionButton({ label: "Change folder…", icon: "folder-open", onClick: () => port.changeLibrary() });
  const element = renderSettingsSection(
    { title: "Library", description: "The folder where LabShelf keeps your papers, notes and projects." },
    renderElement("div", { class: "settings-tab-library" }, path, none),
    renderElement("div", { class: "settings-actions" }, change),
  );
  return {
    element,
    show: (state) => {
      path.textContent = state.libraryPath ?? "";
      path.hidden = state.libraryPath === undefined;
      none.hidden = state.libraryPath !== undefined;
    },
  };
}

/** The shape of the sections; the fields are built again only when it changes. */
function layoutKey(state: SettingsTabState): string {
  return state.sections.map((section) => `${section.id}:${section.fields.map((field) => `${field.key}/${field.kind}`).join(",")}`).join("|");
}

export function mountSettingsTabView(root: HTMLElement, port: SettingsTabPort): { dispose(): void } {
  const library = renderLibrarySection(port);
  const groups = renderElement("div", { class: "settings-tab-groups" });
  const openInEditor = renderActionButton({ label: "Open in VS Code settings", icon: "external", onClick: () => port.openInEditor() });
  const footer = renderElement("section", { class: "settings-section" }, renderElement("div", { class: "settings-actions" }, openInEditor));
  root.append(renderSettingsPage({ title: "Settings" }, library.element, groups, footer));

  let shownLayout: string | undefined;
  let fields = new Map<string, FieldView>();
  const show = (state: SettingsTabState): void => {
    library.show(state);
    const layout = layoutKey(state);
    if (layout !== shownLayout) {
      shownLayout = layout;
      fields = new Map();
      groups.replaceChildren(...state.sections.map((section) => renderSettingsSection(
        { title: section.title },
        ...section.fields.map((field) => {
          const view = renderField(port, field);
          fields.set(field.key, view);
          return view.element;
        }),
      )));
    }
    for (const section of state.sections) for (const field of section.fields) fields.get(field.key)?.show(field);
  };
  const stop = port.watch(show);
  return { dispose: () => { stop(); root.replaceChildren(); } };
}
