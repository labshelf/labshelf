// Draws the parts the storage banners share: the banner box with its icon and text, and a button with a busy state.
import { renderIcon, type IconName } from "@labshelf/core";
import { renderElement } from "@labshelf/core/dom";


export interface BannerShell {
  root: HTMLElement;
  text: HTMLElement;
}

export function createBannerShell(tone: "warn" | "neutral", glyph: IconName): BannerShell {
  const text = renderElement("div", { class: "lsrc-text" });
  const root = renderElement("div", { class: `lsrc-banner ${tone}` }, renderElement("span", { class: "lsrc-icon", html: renderIcon(glyph) }), text);
  return { root, text };
}

/** Shows `label` beside `glyph`; a busy button is disabled and its icon spins. */
export function setButton(button: HTMLButtonElement, glyph: IconName, label: string, busy: boolean): void {
  button.disabled = busy;
  button.replaceChildren(
    renderElement("span", { class: busy ? "lsrc-spin" : "lsrc-glyph", html: renderIcon(busy ? "loader" : glyph) }),
    renderElement("span", { text: label }),
  );
}

/** Makes a banner the modal gate the page shows instead of the library. */
export function markGate(root: HTMLElement, label: string): void {
  root.classList.add("lsrc-gate");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", label);
}
