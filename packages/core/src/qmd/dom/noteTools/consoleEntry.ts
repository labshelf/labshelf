// One entry of the note console's transcript: the code that ran, then its result (a plot's image, display math, text, or the error), with the actions
// that take it further: Add as cell puts the code in the note, Edit puts it back in the input, Copy copies it; Stop while it runs.
import { renderElement } from "../../../ui/dom/index.js";
import { renderIcon, type IconName } from "../../../ui/icons/index.js";
import type { CellLanguage, CellResult } from "../../compute/index.js";
import { pngOutput } from "../../item/index.js";
import { formatRunTime, renderPreviewResult } from "../outputView.js";

/** A run of the console, or the mark a restart leaves in the transcript. */
export type ConsoleEntry =
  | { readonly kind: "run"; readonly id: number; readonly language: CellLanguage; readonly code: string; result?: CellResult; controller?: AbortController }
  | { readonly kind: "restart"; readonly id: number; readonly language: CellLanguage; readonly failed?: string };

export interface EntryActions {
  addAsCell(entry: ConsoleEntry & { kind: "run" }): boolean;
  edit(code: string): void;
  copy(code: string): void;
}

/** A quiet text button of an entry: its glyph and its word; a press keeps the focus where it is. */
function entryButton(icon: IconName, label: string, title: string, onClick: (button: HTMLButtonElement) => void): HTMLButtonElement {
  const button = renderElement("button", { class: "qmd-console-action", type: "button", title },
    renderElement("span", { class: "qmd-console-icon", html: renderIcon(icon), "aria-hidden": "true" }), label);
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", () => onClick(button));
  return button;
}

/** Says `word` on `button` for a moment, then puts its label back. */
function flash(button: HTMLButtonElement, word: string): void {
  const label = button.lastChild;
  if (!label) return;
  const before = label.textContent;
  label.textContent = word;
  button.classList.add("is-done");
  setTimeout(() => { label.textContent = before; button.classList.remove("is-done"); }, 1200);
}

/** What a finished run shows: a plot's PNG as an image, else the result as a cell's preview shows it (display math, text, the error). */
function resultView(result: CellResult): HTMLElement {
  if (result.status === "cancelled") return renderElement("p", { class: "qmd-console-muted" }, "Stopped");
  if (result.status === "missing") return renderElement("p", { class: "qmd-console-muted" }, result.error ?? "The runner for this language is not installed");
  const src = result.status === "ok" && result.image ? pngOutput(result.image) : null;
  if (src) return renderElement("img", { class: "qmd-console-image", src, alt: "Plot" });
  if (result.status === "ok" && !result.text && !result.latex && !result.outputs?.length) return renderElement("p", { class: "qmd-console-muted" }, "Done, no output");
  return renderPreviewResult(result);
}

/** The element of `entry`; a run still going shows Running and Stop, which aborts it. */
export function renderEntry(entry: ConsoleEntry, actions: EntryActions): HTMLElement {
  if (entry.kind === "restart") {
    const text = entry.failed === undefined ? "Session restarted" : `The session could not restart — ${entry.failed}`;
    return renderElement("div", { class: entry.failed === undefined ? "qmd-console-mark" : "qmd-console-mark qmd-console-error", role: "listitem" }, renderElement("span", {}, text));
  }
  const { result } = entry;
  const failed = result !== undefined && (result.status === "error" || result.status === "timeout");
  const input = renderElement("pre", { class: "qmd-console-code" }, renderElement("code", {}, entry.code));
  const tools = renderElement("div", { class: "qmd-console-actions" });
  if (!result) {
    tools.append(entryButton("x", "Stop", "Stop this run", () => entry.controller?.abort()));
  } else {
    tools.append(
      entryButton("plus", "Add as cell", "Add this code to the note as a cell, after the caret", (button) => { if (actions.addAsCell(entry)) flash(button, "Added"); }),
      entryButton("edit", "Edit", "Put this code back in the input", () => actions.edit(entry.code)),
      entryButton("copy", "Copy", "Copy this code", (button) => { actions.copy(entry.code); flash(button, "Copied"); }),
    );
  }
  const meta = result
    ? renderElement("span", { class: "qmd-console-time" }, failed ? "Error" : formatRunTime(result.durationMs))
    : renderElement("span", { class: "qmd-console-time is-running" }, renderElement("span", { class: "qmd-console-icon", html: renderIcon("loader"), "aria-hidden": "true" }), "Running");
  const output = result ? renderElement("div", { class: "qmd-console-output" }, resultView(result)) : null;
  return renderElement("div", { class: `qmd-console-entry${failed ? " is-error" : ""}${result ? "" : " is-running"}`, role: "listitem", "data-entry": String(entry.id) },
    renderElement("div", { class: "qmd-console-entry-head" }, input), ...(output ? [output] : []), renderElement("div", { class: "qmd-console-entry-foot" }, meta, tools));
}
