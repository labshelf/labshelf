// A small tab strip with the keys of a tablist: arrows, Home and End move between the tabs and show them.
import { renderElement } from "../../ui/dom/index.js";

export interface TabSpec<K extends string> { id: K; label: string; panel?: HTMLElement }

let stripCount = 0;

/** A tablist that shows the chosen tab's panel (when the tabs have panels) and calls `onChange`. */
export function createTabStrip<K extends string>(label: string, tabs: readonly TabSpec<K>[], onChange: (id: K) => void): { el: HTMLElement; select(id: K): void } {
  const prefix = `sv-tabs-${++stripCount}`;
  const el = renderElement("div", { class: "sv-tabs", role: "tablist", "aria-label": label });
  const buttons = tabs.map((tab) => {
    const button = renderElement("button", { type: "button", class: "sv-tab", role: "tab", id: `${prefix}-${tab.id}`, text: tab.label, "data-tab": tab.id });
    button.addEventListener("click", () => { select(tab.id); onChange(tab.id); });
    if (tab.panel) {
      tab.panel.id = `${prefix}-${tab.id}-panel`;
      tab.panel.setAttribute("role", "tabpanel");
      tab.panel.setAttribute("aria-labelledby", button.id);
      button.setAttribute("aria-controls", tab.panel.id);
    }
    el.append(button);
    return button;
  });
  const select = (id: K): void => {
    tabs.forEach((tab, i) => {
      const chosen = tab.id === id;
      buttons[i]!.setAttribute("aria-selected", String(chosen));
      buttons[i]!.tabIndex = chosen ? 0 : -1;
      if (tab.panel) tab.panel.hidden = !chosen;
    });
  };
  el.addEventListener("keydown", (event) => {
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    const last = buttons.length - 1;
    const targets: Readonly<Record<string, number>> = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last };
    const next = targets[event.key];
    if (at < 0 || next === undefined) return;
    event.preventDefault();
    buttons[next]!.focus();
    buttons[next]!.click();
  });
  select(tabs[0]!.id);
  return { el, select };
}
