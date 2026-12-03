// The rows of the Settings view: a setting (label, description, control, Reset), an action (a button with its note) and a panel a host mounts.
import { renderElement, renderIcon } from "../../ui/dom/index.js";
import { findSettingsItem, SETTINGS_CATEGORIES, type SettingsActionItem, type SettingsFieldItem, type SettingsItem, type SettingsPanelItem } from "../catalog.js";
import type { SettingsTabPort, SettingsTabState } from "../settingsTab.js";
import { renderControl } from "./settingsControls.js";
import { describe, renderStatusLine } from "./settingsText.js";

/** Mounts a host's own card(s) into `container`; returns what unmounts them, when anything needs stopping. */
export type SettingsPanelMount = (container: HTMLElement) => { dispose(): void } | void;

export interface RowView {
  element: HTMLElement;
  item: SettingsItem;
  /** Lower-case words the search matches: label, description, card, category and keywords. */
  searchText: string;
  show(state: SettingsTabState): void;
  dispose(): void;
}

function searchTextOf(item: SettingsItem): string {
  const category = SETTINGS_CATEGORIES.find((c) => c.id === item.category)?.title ?? "";
  return [item.label, item.description.replaceAll("`", ""), item.group, category, item.keywords ?? ""].join(" ").toLowerCase();
}

function controlId(id: string): string {
  return `setting-${id.replace(/[^a-zA-Z0-9]+/g, "-")}`;
}

/** Whether the switch a row depends on is on; a row whose switch this host does not provide is never held back. */
function isEnabled(dependsOn: string | undefined, state: SettingsTabState): boolean {
  if (!dependsOn) return true;
  const parent = state.values[dependsOn];
  return parent === undefined || parent.value === true;
}

/** The line that says which switch turns a dimmed row on. */
function renderOffHint(dependsOn: string | undefined): HTMLElement | null {
  if (!dependsOn) return null;
  const parent = findSettingsItem(dependsOn);
  const hint = renderElement("div", { class: "st-off-hint", text: `Turn on “${parent?.label ?? dependsOn}” to change this.` });
  hint.hidden = true;
  return hint;
}

function renderFieldRow(port: SettingsTabPort, item: SettingsFieldItem): RowView {
  const id = controlId(item.id);
  const labelId = `${id}-label`;
  const control = renderControl({ port, item, id, labelId });
  const groupLike = item.kind === "segmented" || item.kind === "multi" || (item.kind === "path" && item.readOnly);
  const label = groupLike
    ? renderElement("span", { id: labelId, class: "st-label", text: item.label })
    : renderElement("label", { id: labelId, class: "st-label", for: id, text: item.label });
  const reset = renderElement("button", { class: "ls-icon-btn st-reset", type: "button", "aria-label": `Reset ${item.label} to default`, title: "Reset to default", html: renderIcon("undo-2") });
  reset.addEventListener("click", () => { void port.set(item.id, undefined); });
  const offHint = renderOffHint(item.dependsOn);
  const text = renderElement("div", { class: "st-row-text" },
    renderElement("div", { class: "st-row-head" }, label, reset),
    renderElement("div", { class: "st-desc" }, ...describe(item.description)),
    offHint,
  );
  const element = renderElement("div", {
    class: `st-row${control.stacked ? " st-row-stacked" : ""}${item.dependsOn ? " st-row-child" : ""}`, "data-setting": item.id,
  }, text, renderElement("div", { class: "st-row-control" }, control.element));
  const resettable = item.kind !== "secret" && !item.readOnly;
  return {
    element, item, searchText: searchTextOf(item),
    show(state) {
      const entry = state.values[item.id];
      if (!entry) return;
      control.show(entry);
      reset.hidden = !resettable || entry.isDefault;
      const enabled = isEnabled(item.dependsOn, state);
      control.setEnabled(enabled);
      element.classList.toggle("is-off", !enabled);
      if (offHint) offHint.hidden = enabled;
    },
    dispose() {},
  };
}

function renderActionRow(port: SettingsTabPort, item: SettingsActionItem): RowView {
  const button = renderElement("button", { class: "ls-btn", type: "button", html: renderIcon(item.icon) });
  button.append(renderElement("span", { text: item.button }));
  button.setAttribute("aria-label", `${item.button} ${item.label}`.replace("…", ""));
  let running = false;
  let enabled = true;
  const sync = (): void => { button.disabled = running || !enabled; };
  button.addEventListener("click", () => {
    running = true;
    sync();
    void port.runAction(item.id).finally(() => { running = false; sync(); });
  });
  const note = renderStatusLine();
  const offHint = renderOffHint(item.dependsOn);
  const element = renderElement("div", { class: `st-row${item.dependsOn ? " st-row-child" : ""}`, "data-setting": item.id },
    renderElement("div", { class: "st-row-text" },
      renderElement("div", { class: "st-row-head" }, renderElement("span", { class: "st-label", text: item.label })),
      renderElement("div", { class: "st-desc" }, ...describe(item.description)),
      note.element, offHint,
    ),
    renderElement("div", { class: "st-row-control" }, button),
  );
  return {
    element, item, searchText: searchTextOf(item),
    show(state) {
      note.show(state.notes?.[item.id]);
      enabled = isEnabled(item.dependsOn, state);
      sync();
      element.classList.toggle("is-off", !enabled);
      if (offHint) offHint.hidden = enabled;
    },
    dispose() {},
  };
}

function renderPanelRow(item: SettingsPanelItem, mount: SettingsPanelMount): RowView {
  const element = renderElement("div", { class: "st-panel", "data-setting": item.id });
  const mounted = mount(element);
  return { element, item, searchText: searchTextOf(item), show() {}, dispose: () => { mounted?.dispose(); } };
}

export function renderRow(port: SettingsTabPort, item: SettingsItem, panels: Readonly<Record<string, SettingsPanelMount>>): RowView | undefined {
  if (item.type === "field") return renderFieldRow(port, item);
  if (item.type === "action") return renderActionRow(port, item);
  const mount = panels[item.id];
  return mount ? renderPanelRow(item, mount) : undefined;
}

/** Whether a host provides an item: a setting it reports, an action it can run, or a panel it mounts and the view was given. */
export function isProvided(item: SettingsItem, state: SettingsTabState, panels: Readonly<Record<string, SettingsPanelMount>>): boolean {
  if (item.type === "field") return state.values[item.id] !== undefined;
  if (item.type === "action") return state.actions.includes(item.id);
  return state.panels.includes(item.id) && panels[item.id] !== undefined;
}
