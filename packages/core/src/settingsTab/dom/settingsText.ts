// Text pieces of the Settings view: descriptions with inline code, and the status line a setting shows under its control.
import { renderElement, renderInlineCode } from "../../ui/dom/index.js";
import type { SettingsTabStatus } from "../settingsTab.js";

/** Text where `code` spans become inline code; everything else stays text, so no markup is injected. */
export function describe(text: string): Array<string | Node> {
  return text.split("`").map((part, index) => (index % 2 === 1 ? renderInlineCode(part) : part)).filter((part) => part !== "");
}

/** A dot and a sentence; the words say the state, the dot only repeats it. Hidden while there is nothing to say. */
export function renderStatusLine(): { element: HTMLElement; show(status: SettingsTabStatus | undefined): void } {
  const dot = renderElement("span", { class: "st-status-dot" });
  const text = renderElement("span", { class: "st-status-text", text: "" });
  const element = renderElement("div", { class: "st-status", role: "status" }, dot, text);
  element.hidden = true;
  return {
    element,
    show(status) {
      element.hidden = status === undefined;
      if (!status) return;
      element.dataset["tone"] = status.tone;
      text.textContent = status.text;
    },
  };
}
