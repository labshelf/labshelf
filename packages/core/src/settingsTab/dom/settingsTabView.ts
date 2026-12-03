// Mounts the Settings view: a side column with the title, the search box and the categories, and the shown category's cards; a search shows the matches of every category at once.
import { renderElement, renderIcon } from "../../ui/dom/index.js";
import { SETTINGS_CATEGORIES, SETTINGS_ITEMS, type SettingsCategory, type SettingsCategoryId } from "../catalog.js";
import type { SettingsTabPort, SettingsTabState } from "../settingsTab.js";
import { isProvided, renderRow, type RowView, type SettingsPanelMount } from "./settingsRows.js";

export type { SettingsPanelMount } from "./settingsRows.js";

export interface SettingsTabViewOptions {
  /** The host's own cards by panel id, e.g. `account`; a panel without a mounter is not shown. */
  panels?: Readonly<Record<string, SettingsPanelMount>>;
  /** The category shown first, until the host asks for another. */
  category?: SettingsCategoryId;
}

export interface SettingsTabView {
  showCategory(id: SettingsCategoryId): void;
  dispose(): void;
}

/** One category's page: its heading and cards, and the rows in it. */
interface CategoryView { category: SettingsCategory; element: HTMLElement; rows: RowView[]; tab: HTMLButtonElement }

/** The provided items, so the page is built again only when a host starts or stops providing one. */
function layoutKey(state: SettingsTabState, panels: Readonly<Record<string, SettingsPanelMount>>): string {
  return SETTINGS_ITEMS.filter((item) => isProvided(item, state, panels)).map((item) => item.id).join("|");
}

/** The groups of a category, each a heading over its rows; a group of panels only is left bare, since panels bring their own headings. */
function renderGroups(rows: RowView[]): HTMLElement[] {
  const groups = new Map<string, RowView[]>();
  for (const row of rows) groups.set(row.item.group, [...(groups.get(row.item.group) ?? []), row]);
  return [...groups.entries()].map(([title, members]) => {
    if (members.every((row) => row.item.type === "panel")) return renderElement("div", { class: "st-bare", "data-group": title }, ...members.map((row) => row.element));
    return renderElement("section", { class: "st-group", "data-group": title, "aria-label": title },
      renderElement("h3", { class: "st-group-title", text: title }), renderElement("div", { class: "st-rows" }, ...members.map((row) => row.element)));
  });
}

function renderTab(category: SettingsCategory): HTMLButtonElement {
  const tab = renderElement("button", {
    class: "st-tab", type: "button", role: "tab", id: `settings-tab-${category.id}`, "aria-controls": `settings-panel-${category.id}`,
    "aria-selected": "false", tabindex: "-1", html: renderIcon(category.icon),
  });
  tab.append(renderElement("span", { text: category.title }));
  return tab;
}

function buildCategories(port: SettingsTabPort, state: SettingsTabState, panels: Readonly<Record<string, SettingsPanelMount>>): CategoryView[] {
  return SETTINGS_CATEGORIES.flatMap((category) => {
    const rows = SETTINGS_ITEMS.filter((item) => item.category === category.id && isProvided(item, state, panels))
      .flatMap((item) => renderRow(port, item, panels) ?? []);
    if (rows.length === 0) return [];
    const element = renderElement("section", {
      class: "st-category", id: `settings-panel-${category.id}`, role: "tabpanel", "aria-labelledby": `settings-tab-${category.id}`,
    },
    renderElement("header", { class: "st-category-head" },
      renderElement("h2", { text: category.title }), renderElement("p", { class: "st-category-desc", text: category.description })),
    ...renderGroups(rows));
    return [{ category, element, rows, tab: renderTab(category) }];
  });
}

/** Up and Down (and Home, End) move along the category list and show the category reached. */
function onNavKey(nav: HTMLElement, event: KeyboardEvent): void {
  const tabs = [...nav.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const at = tabs.indexOf(event.target as HTMLButtonElement);
  const keys: Record<string, number> = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 };
  const next = keys[event.key];
  if (at === -1 || next === undefined) return;
  event.preventDefault();
  const tab = tabs[(next + tabs.length) % tabs.length];
  tab?.focus();
  tab?.click();
}

function renderSearch(): { element: HTMLElement; input: HTMLInputElement } {
  const input = renderElement("input", {
    class: "st-search-input", type: "search", placeholder: "Search settings", "aria-label": "Search settings", spellcheck: "false", autocomplete: "off",
  });
  return { element: renderElement("div", { class: "st-search" }, renderElement("span", { class: "st-search-icon", html: renderIcon("search") }), input), input };
}

/** Shows the rows of every category that match `query`, each category under its heading; returns how many rows match. */
function applySearch(categories: CategoryView[], query: string): number {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== "");
  let total = 0;
  for (const view of categories) {
    let shown = 0;
    for (const row of view.rows) {
      const match = words.every((word) => row.searchText.includes(word));
      row.element.hidden = !match;
      if (match) shown += 1;
    }
    for (const group of view.element.querySelectorAll<HTMLElement>("[data-group]")) {
      group.hidden = [...group.querySelectorAll<HTMLElement>("[data-setting]")].every((row) => row.hidden);
    }
    view.element.hidden = shown === 0;
    total += shown;
  }
  return total;
}

function clearSearch(categories: CategoryView[]): void {
  for (const view of categories) {
    for (const row of view.rows) row.element.hidden = false;
    for (const group of view.element.querySelectorAll<HTMLElement>("[data-group]")) group.hidden = false;
  }
}

/** The page frame: the side column (brand, title, search, categories) and the scrolling main column. */
function renderShell(): { app: HTMLElement; nav: HTMLElement; search: ReturnType<typeof renderSearch>; content: HTMLElement; main: HTMLElement; empty: HTMLElement } {
  const search = renderSearch();
  const nav = renderElement("nav", { class: "st-nav", role: "tablist", "aria-orientation": "vertical", "aria-label": "Settings categories" });
  const brand = renderElement("div", { class: "st-brand", html: renderIcon("logo") }, renderElement("span", { text: "LabShelf" }));
  const side = renderElement("aside", { class: "st-side" }, brand, renderElement("h1", { class: "st-title", text: "Settings" }), search.element, nav);
  const empty = renderElement("p", { class: "st-empty", text: "" });
  const content = renderElement("div", { class: "st-content" });
  const main = renderElement("div", { class: "st-main" }, content, empty);
  return { app: renderElement("main", { class: "settings-app" }, side, main), nav, search, content, main, empty };
}

/** Shows the active category, or the matches of every category while a search is typed. */
function renderPage(shell: ReturnType<typeof renderShell>, categories: CategoryView[], active: SettingsCategoryId | undefined): void {
  const query = shell.search.input.value.trim();
  shell.app.classList.toggle("is-searching", query !== "");
  for (const view of categories) {
    const selected = query === "" && view.category.id === active;
    view.tab.setAttribute("aria-selected", String(selected));
    view.tab.tabIndex = selected || (query !== "" && view === categories[0]) ? 0 : -1;
  }
  if (query === "") {
    clearSearch(categories);
    for (const view of categories) view.element.hidden = view.category.id !== active;
    shell.empty.hidden = true;
    return;
  }
  const total = applySearch(categories, query);
  shell.empty.textContent = `No settings match “${query}”.`;
  shell.empty.hidden = total > 0;
}

/** Cmd/Ctrl+F goes to the search box; Esc in it clears the search. Returns what removes the page-wide key. */
function wireSearchKeys(root: HTMLElement, input: HTMLInputElement, onChange: () => void): () => void {
  input.addEventListener("input", onChange);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && input.value !== "") { event.stopPropagation(); input.value = ""; onChange(); }
  });
  const onKey = (event: KeyboardEvent): void => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") { event.preventDefault(); input.focus(); input.select(); }
  };
  root.ownerDocument.addEventListener("keydown", onKey);
  return () => root.ownerDocument.removeEventListener("keydown", onKey);
}

export function mountSettingsTabView(root: HTMLElement, port: SettingsTabPort, options: SettingsTabViewOptions = {}): SettingsTabView {
  const panels = options.panels ?? {};
  const shell = renderShell();
  root.append(shell.app);
  let categories: CategoryView[] = [];
  let shownLayout: string | undefined;
  let active: SettingsCategoryId | undefined = options.category;
  let lastFocus = 0;

  const render = (): void => {
    if (!categories.some((view) => view.category.id === active)) active = categories[0]?.category.id;
    renderPage(shell, categories, active);
  };
  const showCategory = (id: SettingsCategoryId): void => {
    active = id;
    shell.search.input.value = "";
    render();
    shell.main.scrollTop = 0;
  };
  const disposeRows = (): void => { for (const view of categories) for (const row of view.rows) row.dispose(); };
  const show = (state: SettingsTabState): void => {
    const layout = layoutKey(state, panels);
    if (layout !== shownLayout) {
      shownLayout = layout;
      disposeRows();
      categories = buildCategories(port, state, panels);
      for (const view of categories) view.tab.addEventListener("click", () => showCategory(view.category.id));
      shell.nav.replaceChildren(...categories.map((view) => view.tab));
      shell.content.replaceChildren(...categories.map((view) => view.element));
    }
    for (const view of categories) for (const row of view.rows) row.show(state);
    if (state.focus && state.focus.seq !== lastFocus) { lastFocus = state.focus.seq; showCategory(state.focus.category); return; }
    render();
  };

  shell.nav.addEventListener("keydown", (event) => onNavKey(shell.nav, event));
  const stopKeys = wireSearchKeys(root, shell.search.input, render);
  const stop = port.watch(show);
  return {
    showCategory,
    dispose: () => { stop(); stopKeys(); disposeRows(); root.replaceChildren(); },
  };
}
