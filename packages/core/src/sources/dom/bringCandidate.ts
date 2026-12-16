// One note in the Bring notes dialog: where it was, where its text is now, both texts side by side, and whether it can be brought.
import { renderElement, renderIcon } from "../../ui/dom/index.js";
import type { BringCandidate, ViewerPlace } from "../viewer/protocol.js";
import { formatPlace } from "./viewerText.js";

export interface CandidateRow {
  el: HTMLElement;
  /** The note with its confirmed place; undefined while it is not chosen. */
  chosen(): { noteId: string; to: ViewerPlace } | undefined;
}

/** A note whose text was not found, or whose old text is not the one it was written on, has no place to go to. */
const CANNOT_BRING: ReadonlySet<BringCandidate["group"]> = new Set(["lost", "unverified"]);
const TITLE_CHARS = 120;

let rowCount = 0;

function createText(label: string, text: string | undefined, absent: string): HTMLElement {
  return renderElement("div", { class: "sv-bring-text" },
    renderElement("div", { class: "sv-bring-label", text: label }),
    text === undefined ? renderElement("p", { class: "sv-bring-none", text: absent }) : renderElement("pre", { text, tabindex: "0", "aria-label": label }));
}

function createPlaces(places: readonly ViewerPlace[], disabled: boolean, onChoose: (place: ViewerPlace) => void): HTMLElement {
  const name = `sv-bring-places-${++rowCount}`;
  const el = renderElement("fieldset", { class: "sv-bring-places" }, renderElement("legend", { text: places.length === 1 ? "The same text is in one place. Choose it only if it is the same passage:" : "The same text is in several places. Choose one:" }));
  for (const place of places) {
    const radio = renderElement("input", { type: "radio", name, disabled });
    radio.addEventListener("change", () => onChoose(place));
    el.append(renderElement("label", {}, radio, formatPlace(place)));
  }
  return el;
}

export function createCandidateRow(candidate: BringCandidate, onChange: () => void): CandidateRow {
  const needsPlace = candidate.group === "ambiguous";
  const blocked = candidate.alreadyBrought || CANNOT_BRING.has(candidate.group);
  let to = needsPlace || blocked ? undefined : candidate.to;
  const check = renderElement("input", { type: "checkbox", disabled: to === undefined });
  check.checked = to !== undefined && candidate.preselected;
  check.addEventListener("change", onChange);
  const firstLine = candidate.body.trim().split("\n")[0] ?? "";
  const title = firstLine.length > TITLE_CHARS ? `${firstLine.slice(0, TITLE_CHARS)}…` : firstLine;
  const target = renderElement("span", { class: "sv-bring-to", text: to ? ` → ${formatPlace(to)}` : "" });

  const el = renderElement("div", { class: "sv-bring-row", role: "listitem", "data-note": candidate.noteId },
    renderElement("label", { class: "sv-bring-head" }, check, renderElement("span", { class: "sv-bring-title", text: title || "Empty note" })),
    renderElement("div", { class: "sv-note-meta" }, formatPlace(candidate.from), target),
    candidate.alreadyBrought ? renderElement("div", { class: "sv-bring-done", text: "Already brought" }) : null,
    candidate.caution ? renderElement("div", { class: "sv-differs" }, renderElement("span", { html: renderIcon("warning") }), candidate.caution) : null,
    needsPlace ? createPlaces(candidate.candidates, blocked, (place) => {
      to = place;
      target.textContent = ` → ${formatPlace(place)}`;
      check.disabled = false;
      check.checked = true;
      onChange();
    }) : null,
    renderElement("div", { class: "sv-bring-texts" },
      createText("In the other version", candidate.oldText, "The text is not available."),
      createText("In this version", candidate.newText, needsPlace ? candidate.candidates.length === 1 ? "The same text, in the place above." : "The same text, in each of the places above." : "The text was not found.")));
  return { el, chosen: () => (check.checked && !check.disabled && to ? { noteId: candidate.noteId, to } : undefined) };
}
