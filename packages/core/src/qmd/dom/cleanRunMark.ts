// The note bar's mark of the last "Restart and run all": how many cells ran from a clean session, where it stopped, and that the code changed since.
import { renderElement } from "../../ui/dom/index.js";
import { renderIcon } from "../../ui/icons/index.js";
import type { CellRunEnd, NotebookCell } from "../noteRuns.js";

/** How a restarted run of every cell ended. */
interface CleanRunResult { ran: number; end: CellRunEnd }

export interface CleanRunMark {
  readonly el: HTMLElement;
  /** Called before the run: remembers the cells it covers and hides the last mark. */
  begin(): void;
  /** Called with the run's end; a cancelled run and a note without cells leave no mark. */
  end(result: CleanRunResult): void;
  destroy(): void;
}

const CHECK_DELAY_MS = 250;
const EDIT_EVENTS = ["input", "keyup", "click", "drop"] as const;

/** What the mark vouches for: the cells in order with their language and code. */
const signatureOf = (cells: readonly NotebookCell[]): string => JSON.stringify(cells.map((cell) => [cell.language, cell.code ?? ""]));

/**
 * `cells` reads the note's cells as they are now and `onProblem` goes to the cell a failed run stopped at. The mark never says more than it knows:
 * `place` puts the mark in the bar when there is something to show; without a run the bar has no trace of it.
 * It goes stale as soon as a cell's code, language or place differs from what ran. It is not stored, so a reopened note has none.
 */
export function createCleanRunMark(options: { cells(): readonly NotebookCell[]; onProblem(): void; place(el: HTMLElement): void }): CleanRunMark {
  const el = renderElement("button", { class: "qmd-clean-run", type: "button" });
  let covered = "";
  let total = 0;
  let root: Node | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = (tone: "ok" | "problem" | "stale", icon: "check" | "circle-x" | "history", text: string, title: string): void => {
    el.className = `qmd-clean-run is-${tone}`;
    el.replaceChildren(renderElement("span", { class: "qmd-note-bar-icon", html: renderIcon(icon), "aria-hidden": "true" }), renderElement("span", { text }));
    el.title = title;
    if (!el.isConnected) options.place(el);
  };
  const check = (): void => {
    if (signatureOf(options.cells()) === covered) return;
    unwatch();
    show("stale", "history", "Changed since the clean run", "A cell was edited, added, moved or removed. Use Restart and run all to check the notebook again.");
  };
  const onEdit = (): void => { clearTimeout(timer); timer = setTimeout(check, CHECK_DELAY_MS); };
  const watch = (): void => {
    root = el.getRootNode();
    for (const type of EDIT_EVENTS) root.addEventListener(type, onEdit);
  };
  function unwatch(): void {
    clearTimeout(timer);
    for (const type of EDIT_EVENTS) root?.removeEventListener(type, onEdit);
    root = null;
  }
  el.addEventListener("click", () => { if (el.classList.contains("is-problem")) options.onProblem(); });

  return {
    el,
    begin() {
      unwatch();
      el.remove();
      const cells = options.cells();
      covered = signatureOf(cells);
      total = cells.length;
    },
    end({ ran, end }) {
      if (end === "cancelled" || total === 0) return;
      if (end === "ok") show("ok", "check", `Runs from scratch ${ran}/${total}`, `All ${total} cells ran in order in a fresh session at ${new Date().toLocaleTimeString()}.`);
      else show("problem", "circle-x", `Stopped at cell ${ran} of ${total}`, end === "missing" ? "Its language is not installed here. The cells after it were not run." : "It failed in a fresh session. The cells after it were not run. Click to see the problem.");
      watch();
      check();
    },
    destroy() { unwatch(); el.remove(); },
  };
}
