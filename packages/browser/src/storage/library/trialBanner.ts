// Draws the persistent test-mode banner of the site's trial library: what the trial means, the Move action for this browser and,
// once a write hits a trial limit, that limit.
import { renderElement } from "@labshelf/core/dom";
import type { TrialLimit } from "../trialFileSystem";
import { canPickFolder } from "./location";
import { createBannerShell, setButton } from "./shell";

/** Where the trial moves to: a folder picked in the browser (Chromium) or a folder on the Helper (every other browser). */
export type MoveDestination = "folder" | "helper";

export const readMoveDestination = (): MoveDestination => (canPickFolder() ? "folder" : "helper");

export interface TrialBannerOptions {
  destination: MoveDestination;
  onMove(): void;
}

export interface TrialBanner {
  readonly root: HTMLElement;
  /** Disables the Move action and spins its icon while a move runs. */
  setBusy(busy: boolean): void;
  /** Names the limit a write ran into, beside the Move action. */
  showLimit(error: TrialLimit): void;
}

const TRIAL_TEXT = "Test mode — data lives in the browser and can disappear.";

export function renderTrialBanner(options: TrialBannerOptions): TrialBanner {
  const { root, text } = createBannerShell("warn", "warning");
  root.classList.add("lsrc-trial");
  root.setAttribute("role", "status");
  const label = options.destination === "folder" ? "Move to a folder" : "Move to the Helper";
  const glyph = options.destination === "folder" ? "folder" : "upload";
  const move = renderElement("button", { class: "ls-btn ls-btn-primary", type: "button" });
  setButton(move, glyph, label, false);
  move.addEventListener("click", () => options.onMove());
  const limit = renderElement("div", { class: "lsrc-reason" });
  limit.hidden = true;
  text.append(renderElement("span", { class: "lsrc-trial-text", text: TRIAL_TEXT }), limit);
  root.append(renderElement("div", { class: "lsrc-actions" }, move));
  return {
    root,
    setBusy: (busy) => setButton(move, glyph, busy ? "Moving…" : label, busy),
    showLimit: (error) => {
      limit.textContent = error.message;
      limit.hidden = false;
    },
  };
}
