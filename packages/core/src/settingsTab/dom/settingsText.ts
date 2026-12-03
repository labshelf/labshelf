// Text pieces of the Settings view: descriptions with inline code, and the status line a setting shows under its control.
import { renderElement, renderIcon, renderInlineCode } from "../../ui/dom/index.js";
import type { SettingsTabStatus } from "../settingsTab.js";

/** Text where `code` spans become inline code; everything else stays text, so no markup is injected. */
export function describe(text: string): Array<string | Node> {
  return text.split("`").map((part, index) => (index % 2 === 1 ? renderInlineCode(part) : part)).filter((part) => part !== "");
}

/** What a Preview badge's tooltip and a preview group's note say. */
const PREVIEW_TIP = "Not working yet — this shows how it will work. Changes are not saved.";
/** The note under a preview's button once it is clicked. */
export const PREVIEW_DONE = "Preview only — nothing was done.";

/** The word Preview beside a setting that does not work yet; the tooltip says what it means. */
export function renderPreviewBadge(): HTMLElement {
  return renderElement("span", { class: "st-preview-badge", title: PREVIEW_TIP, text: "Preview" });
}

/** The note at the top of a group with previews: all of it, or only the rows marked Preview. */
export function renderPreviewNote(all: boolean): HTMLElement {
  const text = all
    ? "Not working yet — these settings show how they will work. Changes are not saved."
    : "Settings marked Preview do not work yet — they show how they will work. Their changes are not saved.";
  const note = renderElement("p", { class: "st-preview-note", html: renderIcon("info") });
  note.append(renderElement("span", { text }));
  return note;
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
