// The rows of the Settings view: a setting (label, description, control, Reset), an action (a button with its note), a panel a host mounts,
// and the previews of settings that do not work yet, which keep their values in the view's memory and never reach the port.
import { renderElement, renderIcon, renderSettingRow } from "../../ui/dom/index.js";
import {
  findSettingsItem, SETTINGS_CATEGORIES, type SettingsActionItem, type SettingsAiCardItem, type SettingsFieldItem, type SettingsItem, type SettingsMockPanelItem, type SettingsPanelItem,
} from "../catalog.js";
import type { SettingsTabEntry, SettingsTabPort, SettingsTabState, SettingsTabValue } from "../settingsTab.js";
import { aiSender } from "./aiCardParts.js";
import { renderAiConnectionsCard, type AiCardView } from "./aiConnectionsCard.js";
import { renderReadImagesCard, renderSimilarCard } from "./aiFunctionCards.js";
import { renderControl } from "./settingsControls.js";
import { renderMockCard } from "./settingsMockCards.js";
import { describe, PREVIEW_DONE, renderPreviewBadge, renderStatusLine } from "./settingsText.js";

/** Mounts a host's own card(s) into `container`; returns what unmounts them, when anything needs stopping. */
export type SettingsPanelMount = (container: HTMLElement) => { dispose(): void } | void;

/** What every row of one view shares: the port, the host's cards, and the preview values with what shows them again. */
export interface RowContext {
  port: SettingsTabPort;
  panels: Readonly<Record<string, SettingsPanelMount>>;
  /** Preview values by id, in the view's memory only. */
  mocks: Map<string, SettingsTabEntry>;
  /** Shows every row again with the last state, e.g. after a preview changed. */
  refresh(): void;
}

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
  return [item.label, item.description.replaceAll("`", ""), item.group, category, item.keywords ?? "", item.mock ? "preview" : ""].join(" ").toLowerCase();
}

function controlId(id: string): string {
  return `setting-${id.replace(/[^a-zA-Z0-9]+/g, "-")}`;
}

/** A setting's entry: the host's, or a preview's from the view's memory (its catalog default until it is changed). */
function entryOf(item: SettingsItem, state: SettingsTabState, context: RowContext): SettingsTabEntry | undefined {
  if (!item.mock) return state.values[item.id];
  if (item.type !== "field") return undefined;
  return context.mocks.get(item.id) ?? { value: item.default ?? "", isDefault: true };
}

/** Whether the switch a row depends on is on; a row whose switch this host does not provide is never held back. */
function isEnabled(dependsOn: string | undefined, state: SettingsTabState, context: RowContext): boolean {
  if (!dependsOn) return true;
  const parent = findSettingsItem(dependsOn);
  const entry = parent ? entryOf(parent, state, context) : state.values[dependsOn];
  return entry === undefined || entry.value === true;
}

/** The line that says which switch turns a dimmed row on. */
function renderOffHint(dependsOn: string | undefined): HTMLElement | null {
  if (!dependsOn) return null;
  const parent = findSettingsItem(dependsOn);
  const hint = renderElement("div", { class: "setting-off-hint", html: renderIcon("info") });
  hint.append(renderElement("span", { text: `Turn on “${parent?.label ?? dependsOn}” to change this.` }));
  hint.hidden = true;
  return hint;
}

/** Marks a row for the search and the view: its id, an indent under the switch it depends on, and the Preview look. */
function markRow(element: HTMLElement, item: SettingsFieldItem | SettingsActionItem): HTMLElement {
  element.dataset["setting"] = item.id;
  if (item.dependsOn) element.classList.add("setting-child");
  if (item.mock) element.classList.add("is-preview");
  return element;
}

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The port a preview's control acts through: it changes the view's memory and shows the rows again; nothing is stored or run. */
function previewPort(item: SettingsFieldItem, context: RowContext): SettingsTabPort {
  const put = (value: SettingsTabValue | undefined): void => {
    const next = value ?? item.default ?? "";
    context.mocks.set(item.id, { value: next, isDefault: sameValue(next, item.default ?? "") });
    context.refresh();
  };
  return {
    watch: () => () => undefined,
    set: async (_id, value) => { put(value); },
    setSecret: async () => undefined,
    runAction: async () => undefined,
    browse: async () => { put(`~/Documents/${item.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`); },
  };
}

function renderFieldRow(context: RowContext, item: SettingsFieldItem): RowView {
  const port = item.mock ? previewPort(item, context) : context.port;
  const id = controlId(item.id);
  const labelId = `${id}-label`;
  const control = renderControl({ port, item, id, labelId });
  const groupLike = item.kind === "segmented" || item.kind === "multi" || item.kind === "swatch" || (item.kind === "path" && item.readOnly);
  const reset = renderElement("button", { class: "setting-reset", type: "button", "aria-label": `Reset ${item.label} to default`, title: "Back to the default value", html: renderIcon("undo-2") });
  reset.append(renderElement("span", { text: "Reset" }));
  reset.addEventListener("click", () => { void port.set(item.id, undefined); });
  const offHint = renderOffHint(item.dependsOn);
  const badge = item.mock ? renderPreviewBadge() : null;
  const element = markRow(renderSettingRow({
    label: item.label, labelId, ...(groupLike ? {} : { labelFor: id }), description: describe(item.description), stacked: control.stacked,
    head: [badge, reset], after: [control.aside ?? null, offHint],
  }, control.element), item);
  const resettable = item.kind !== "secret" && !item.readOnly;
  return {
    element, item, searchText: searchTextOf(item),
    show(state) {
      const entry = entryOf(item, state, context);
      if (!entry) return;
      control.show(entry);
      reset.hidden = !resettable || entry.isDefault;
      element.classList.toggle("is-modified", resettable && !entry.isDefault);
      const enabled = isEnabled(item.dependsOn, state, context);
      control.setEnabled(enabled);
      element.classList.toggle("is-off", !enabled);
      if (offHint) offHint.hidden = enabled;
    },
    dispose() {},
  };
}

function renderActionRow(context: RowContext, item: SettingsActionItem): RowView {
  const button = renderElement("button", { class: "ls-btn", type: "button", html: renderIcon(item.icon) });
  button.append(renderElement("span", { text: item.button }));
  button.setAttribute("aria-label", `${item.button} ${item.label}`.replace("…", ""));
  let running = false;
  let enabled = true;
  let ranPreview = false;
  const note = renderStatusLine();
  const sync = (): void => { button.disabled = running || !enabled; };
  button.addEventListener("click", () => {
    if (item.mock) { ranPreview = true; note.show({ text: PREVIEW_DONE, tone: "idle" }); return; }
    running = true;
    sync();
    void context.port.runAction(item.id).finally(() => { running = false; sync(); });
  });
  const offHint = renderOffHint(item.dependsOn);
  const badge = item.mock ? renderPreviewBadge() : null;
  const element = markRow(renderSettingRow({ label: item.label, description: describe(item.description), head: [badge], after: [note.element, offHint] }, button), item);
  return {
    element, item, searchText: searchTextOf(item),
    show(state) {
      if (!item.mock) note.show(state.notes?.[item.id]);
      else if (!ranPreview) note.show(undefined);
      enabled = isEnabled(item.dependsOn, state, context);
      sync();
      element.classList.toggle("is-off", !enabled);
      if (offHint) offHint.hidden = enabled;
    },
    dispose() {},
  };
}

function renderPanelRow(item: SettingsPanelItem, mount: SettingsPanelMount): RowView {
  const element = renderElement("div", { class: "setting-panel", "data-setting": item.id });
  const mounted = mount(element);
  return { element, item, searchText: searchTextOf(item), show() {}, dispose: () => { mounted?.dispose(); } };
}

function renderMockPanelRow(item: SettingsMockPanelItem): RowView {
  const element = renderElement("div", { class: "setting-panel", "data-setting": item.id }, renderMockCard(item));
  return { element, item, searchText: searchTextOf(item), show() {}, dispose() {} };
}

/** An AI card, drawn from the host's `state.ai` each time a state arrives. */
function renderAiCardRow(context: RowContext, item: SettingsAiCardItem): RowView {
  const send = aiSender(context.port);
  const card: AiCardView = item.card === "connections" ? renderAiConnectionsCard(send) : item.card === "readImages" ? renderReadImagesCard(send) : renderSimilarCard(send);
  const element = renderElement("div", { class: "setting-panel", "data-setting": item.id }, card.element);
  return { element, item, searchText: searchTextOf(item), show(state) { if (state.ai) card.show(state.ai); }, dispose() {} };
}

export function renderRow(context: RowContext, item: SettingsItem): RowView | undefined {
  if (item.type === "aiCard") return renderAiCardRow(context, item);
  if (item.type === "field") return renderFieldRow(context, item);
  if (item.type === "action") return renderActionRow(context, item);
  if (item.type === "mockPanel") return renderMockPanelRow(item);
  const mount = context.panels[item.id];
  return mount ? renderPanelRow(item, mount) : undefined;
}

/**
 * Whether a host provides an item: a setting it reports, an action it can run, or a panel it mounts and the view was given. Previews are
 * shown only while `upcoming` is on (Show upcoming settings), a preview card only beside the panel it names.
 */
export function isProvided(item: SettingsItem, state: SettingsTabState, panels: Readonly<Record<string, SettingsPanelMount>>, upcoming: boolean): boolean {
  if (item.type === "mockPanel") return upcoming && (item.requiresPanel === undefined || (state.panels.includes(item.requiresPanel) && panels[item.requiresPanel] !== undefined));
  if (item.type === "aiCard") return isAiCardProvided(item, state);
  if (item.mock) return upcoming;
  if (item.type === "field") return state.values[item.id] !== undefined;
  if (item.type === "action") return state.actions.includes(item.id);
  return state.panels.includes(item.id) && panels[item.id] !== undefined;
}

/** The Connections card whenever the host reports AI (it says so when AI is unavailable), a feature card only where the host offers it. */
function isAiCardProvided(item: SettingsAiCardItem, state: SettingsTabState): boolean {
  const ai = state.ai;
  if (!ai) return false;
  if (item.card === "connections") return true;
  if (!ai.available) return false;
  if (item.card === "readImages") return ai.functions.readImages;
  return ai.functions.similar && ai.index !== undefined;
}
