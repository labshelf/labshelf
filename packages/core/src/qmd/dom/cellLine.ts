// The one-line parts of a code cell: the quiet line under the code (language picker, Run with the last run's time, queue, Restart and the ⋯ menu button),
// the summary line of a collapsed cell (D8), and the output blocks after a cell that decide whether the cell has a result.
import type { Node as ProseNode } from "prosemirror-model";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { renderElement } from "../../ui/dom/index.js";
import { showMenu } from "../../ui/dom/widgets/index.js";
import { renderIcon } from "../../ui/icons/index.js";
import { cellMenuEntries } from "./cellMenu.js";
import { cellLanguageName, type CellSummary, type CellSummaryState } from "./cellSummary.js";
import { isNoteCell, renderLanguagePicker, renderRestartButton, type CellControls } from "./inlineViews.js";
import type { NoteActions } from "./noteBar.js";
import { formatRunTime, outputContent, readCellLabel } from "./outputView.js";
import { shortcutLabel } from "./qmdCommands.js";

/** What the cell line shows: `queue` is the queue mark (or null), `menu()` makes the ⋯ button, which shows only while the note is editable. */
export interface CellLineParts { controls: CellControls; editable: boolean; canRun: boolean; runTime: string; queue: HTMLElement | null; run(): void; menu(): HTMLButtonElement }

/** The ⋯ button at the end of the cell line, opening the cell menu (plan D10). */
export function renderCellMenuButton(view: EditorView, getPos: () => number | undefined, noteActions: NoteActions | undefined): HTMLButtonElement {
  const button = renderElement("button", { class: "qmd-cell-menu", type: "button", "aria-haspopup": "menu", "aria-label": "Cell actions", title: "Cell actions" }, "⋯");
  button.addEventListener("click", () => showMenu(button, cellMenuEntries(view, getPos, noteActions)));
  return button;
}

/** The children of the quiet line under the code: the language picker (or the fence language as text), Run (Stop while the cell runs) with the last run's time, the queue mark, Restart and, in an editable note, the ⋯ cell menu. */
export function renderCellLine(parts: CellLineParts): Node[] {
  const sep = (): HTMLElement => renderElement("span", { class: "qmd-action-sep", "aria-hidden": "true" }, "·");
  const children: Node[] = [renderLanguagePicker(parts.controls, "qmd-cell-lang", parts.editable)];
  if (parts.canRun) {
    // While the cell runs, Run is its Stop.
    const running = parts.controls.isRunning();
    const title = running ? "Stop the run" : `Run (${shortcutLabel("Mod-Enter")}) · run and continue below (${shortcutLabel("Shift-Enter")})`;
    const run = renderElement("button", { class: "qmd-cell-run", type: "button", title, "aria-label": running ? "Stop the run" : "Run cell" },
      running ? "Stop" : "Run",
      renderElement("span", { class: "qmd-cell-run-icon", html: renderIcon("play"), "aria-hidden": "true" }),
      renderElement("span", { class: "qmd-cell-run-spinner", html: renderIcon("loader"), "aria-hidden": "true" }));
    run.addEventListener("click", () => (running ? parts.controls.cancel() : parts.run()));
    children.push(sep(), run);
    if (parts.runTime) children.push(renderElement("span", { class: "qmd-cell-time", title: "How long the last run took" }, parts.runTime));
  }
  if (parts.queue) children.push(sep(), parts.queue);
  const restart = renderRestartButton(parts.controls, "qmd-cell-run qmd-cell-restart");
  if (restart) children.push(sep(), restart);
  if (parts.editable) children.push(parts.menu());
  return children;
}

/** The summary element of a collapsed cell: it sits first in the cell, and a click or Enter / Space calls `onExpand`. */
function createCellSummary(onExpand: () => void): HTMLElement {
  const summary = renderElement("div", { class: "qmd-cell-summary", role: "button", tabindex: "0", contenteditable: "false", title: "Expand cell" });
  summary.addEventListener("click", onExpand);
  summary.addEventListener("keydown", (event) => {
    if (event.target !== summary || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    onExpand();
  });
  return summary;
}

/** What a cell's run shows on its summary line: running since `since` (ms), or waiting its turn. */
type SummaryRun = { readonly kind: "running"; readonly since: number } | { readonly kind: "queued" };

/** Whole seconds under a minute, else the cell line's run time. */
const formatElapsed = (ms: number): string => (ms < 60_000 ? `${Math.floor(ms / 1000)} s` : formatRunTime(ms));

/** The Stop button of a running summary; its click cancels the run and never expands the cell. */
function summaryStop(cancel: () => void): HTMLButtonElement {
  const stop = renderElement("button", { class: "qmd-cell-summary-stop", type: "button", title: "Stop the run", "aria-label": "Stop the run" }, "Stop");
  stop.addEventListener("click", (event) => { event.stopPropagation(); cancel(); });
  return stop;
}

/** The summary children of a running or queued cell: a spinner and '<Language> · running… 12 s' with Stop, or a clock glyph and '<Language> · queued'. */
function describeRun(language: string, run: SummaryRun, cancel: () => void, now: number): { state: string; key: string; children(): Node[] } {
  const chevron = (): HTMLElement => renderElement("span", { class: "qmd-cell-summary-chevron", html: renderIcon("chevron-right"), "aria-hidden": "true" });
  if (run.kind === "queued") {
    return { state: "queued", key: `queued\u0000${language}`, children: () => [chevron(),
      renderElement("span", { class: "qmd-cell-summary-glyph", html: renderIcon("history"), "aria-hidden": "true" }),
      renderElement("span", { class: "qmd-cell-summary-text" }, `${language} · queued`)] };
  }
  const text = `${language} · running… ${formatElapsed(now - run.since)}`;
  return { state: "running", key: `running\u0000${text}`, children: () => [chevron(),
    renderElement("span", { class: "qmd-cell-summary-spinner", html: renderIcon("loader"), "aria-hidden": "true" }),
    renderElement("span", { class: "qmd-cell-summary-text" }, text), summaryStop(cancel)] };
}

/** The summary of a collapsed cell: its state (an out-of-date output turns it stale), a key that changes with what it shows, and its children: a glyph and text for an error or an out-of-date result (never colour alone), then '<Language> · <kind> · ran <when>' and the cell's hint. */
function describeSummary(collapsed: CellSummary, outputs: readonly HTMLElement[]): { state: CellSummaryState; key: string; children(): Node[] } {
  const stale = outputs.some((dom) => dom.classList.contains("is-out-of-date")) ? "Out of date"
    : outputs.some((dom) => dom.classList.contains("is-maybe-stale")) ? "May be out of date" : null;
  const { text, hint } = collapsed;
  const state: CellSummaryState = collapsed.state === "error" || stale === null ? collapsed.state : stale === "Out of date" ? "out-of-date" : "maybe-out-of-date";
  const children = (): Node[] => {
    const parts: Node[] = [renderElement("span", { class: "qmd-cell-summary-chevron", html: renderIcon("chevron-right"), "aria-hidden": "true" })];
    if (collapsed.state === "error") parts.push(renderElement("span", { class: "qmd-cell-summary-glyph is-error", html: renderIcon("x"), "aria-hidden": "true" }));
    parts.push(renderElement("span", { class: "qmd-cell-summary-text" }, text));
    if (stale) {
      parts.push(renderElement("span", { class: "qmd-cell-summary-stale" },
        renderElement("span", { class: "qmd-cell-summary-glyph is-stale", html: renderIcon("warning"), "aria-hidden": "true" }), ` ${stale}`));
    }
    if (hint) parts.push(renderElement("span", { class: "qmd-cell-summary-hint" }, hint));
    return parts;
  };
  return { state, key: `${text}\u0000${state}\u0000${stale ?? ""}\u0000${hint ?? ""}`, children };
}

/** The DOM of the output blocks after the cell `node` at `pos`. */
function cellOutputDoms(view: EditorView, node: ProseNode, pos: number | undefined): HTMLElement[] {
  if (pos === undefined || view.isDestroyed) return [];
  const doms: HTMLElement[] = [];
  const doc = view.state.doc;
  for (let at = pos + node.nodeSize, next = doc.resolve(at).nodeAfter; next?.type.name === "output"; at += next.nodeSize, next = doc.resolve(at).nodeAfter) {
    const dom = view.nodeDOM(at);
    if (dom instanceof HTMLElement) doms.push(dom);
  }
  return doms;
}

/** The output nodes right after the cell `node` at `pos`, empty ones included (a cell that ran and printed nothing keeps its block and `ran=` time). */
export function cellOutputNodes(view: EditorView, node: ProseNode, pos: number | undefined): ProseNode[] {
  const outputs: ProseNode[] = [];
  if (pos === undefined) return outputs;
  const doc = view.state.doc;
  for (let at = pos + node.nodeSize, next = doc.resolve(at).nodeAfter; next?.type.name === "output"; at += next.nodeSize, next = doc.resolve(at).nodeAfter) outputs.push(next);
  return outputs;
}

/** Whether the cell `node` at `pos` has a non-empty output right after it, or else one anywhere in the note that names its label. */
export function cellHasOutput(view: EditorView, node: ProseNode, pos: number | undefined): boolean {
  const label = readCellLabel(node.attrs.options as string);
  let hasOutput = cellOutputNodes(view, node, pos).some((output) => outputContent(output.attrs.raw as string).trim() !== "");
  if (!hasOutput && label) view.state.doc.descendants((child) => { if (child.type.name === "output" && child.attrs.cell === label && outputContent(child.attrs.raw as string).trim()) { hasOutput = true; } });
  return hasOutput;
}

/** What the summary line needs of its cell: the cell's DOM and node, its position in the note, how to expand it and how to cancel its run. */
export interface SummaryHost {
  readonly dom: HTMLElement; readonly view: EditorView; node(): ProseNode; pos(): number | undefined; expand(): void; cancel(): void;
  /** Whether the cell's code is folded away: a folded cell with a result has no summary, but shows the running line while it runs. */
  folded?(): boolean;
}

/** The run the cell's classes show (the run status and the note's runs set them): `is-running`, else `is-queued` or a requested run not yet started. */
function runOf(dom: HTMLElement, since: number | null): SummaryRun | null {
  if (dom.classList.contains("is-running")) return { kind: "running", since: since ?? Date.now() };
  return dom.classList.contains("is-queued") || dom.classList.contains("is-run-requested") ? { kind: "queued" } : null;
}

/**
 * The summary line of a cell: shown first in the cell while `watch` was last given a summary, and redrawn when an output's out-of-date class changes.
 * While the cell runs or waits its turn (its classes say so) the line shows that instead, with the time running and Stop; a folded cell
 * with a result, which has no summary, shows that line too, so a rerun is visible on the cell and not only in the status bar.
 * The outputs are watched once they are drawn (after the cell's view in the same update).
 */
export function createSummaryLine(host: SummaryHost): { watch(collapsed: CellSummary | null): void; destroy(): void } {
  let collapsed: CellSummary | null = null;
  let summary: HTMLElement | null = null;
  let summaryKey = "";
  let since: number | null = null;
  let ticker: ReturnType<typeof setInterval> | null = null;
  const outputs = (): HTMLElement[] => cellOutputDoms(host.view, host.node(), host.pos());
  const tick = (on: boolean): void => {
    if (on && ticker === null) ticker = setInterval(() => render(), 1000);
    if (!on && ticker !== null) { clearInterval(ticker); ticker = null; }
  };
  const render = (): void => {
    const run = runOf(host.dom, since);
    since = run?.kind === "running" ? run.since : null;
    const shown = collapsed !== null || (run !== null && host.folded?.() === true);
    tick(shown && run?.kind === "running");
    // The cell keeps its top margin while its summary shows, so the insert gap above never covers the line (qmd-editor.css).
    host.dom.classList.toggle("qmd-cell-has-summary", shown);
    if (!shown) {
      summary?.remove();
      summary = null;
      summaryKey = "";
      return;
    }
    if (!summary) {
      summary = createCellSummary(() => host.expand());
      host.dom.prepend(summary);
      summaryKey = "";
    }
    const { state, key, children } = run
      ? describeRun(cellLanguageName(host.node().attrs.lang as string | null), run, () => host.cancel(), Date.now())
      : describeSummary(collapsed!, outputs());
    if (key === summaryKey) return;
    summaryKey = key;
    summary.dataset.state = state;
    summary.replaceChildren(...children());
  };
  const observer = new MutationObserver(() => render());
  const runObserver = new MutationObserver(() => render());
  runObserver.observe(host.dom, { attributes: true, attributeFilter: ["class"] });
  return {
    watch(next) {
      collapsed = next;
      observer.disconnect();
      render();
      if (!collapsed) return;
      queueMicrotask(() => {
        if (!collapsed || host.view.isDestroyed) return;
        observer.disconnect();
        for (const dom of outputs()) observer.observe(dom, { attributes: true, attributeFilter: ["class"] });
        render();
      });
    },
    destroy: () => { observer.disconnect(); runObserver.disconnect(); tick(false); },
  };
}

/** The code of every cell in the note, for completion. */
export function noteCode(view: EditorView): string {
  const codes: string[] = [];
  view.state.doc.descendants((child) => { if (child.type.name === "code_cell") codes.push(child.attrs.code as string); return !child.isAtom; });
  return codes.join("\n");
}

/** The host's address of an unlabeled cell at `pos`: `cell-<n>`, its 1-based position among the item's cells (contract qmd-items#outputs). */
export function positionLabel(view: EditorView, pos: number | undefined): string {
  let position = 0;
  view.state.doc.descendants((child, childPos) => {
    if (pos === undefined || childPos > pos) return false;
    if (isNoteCell(child)) position++;
    return child.type.name !== "code_cell";
  });
  return `cell-${position}`;
}

/** Replaces the cell of `size` at `pos` with an empty paragraph holding the caret (Backspace in an empty cell). */
export function removeCellAt(view: EditorView, pos: number | undefined, size: number): boolean {
  if (pos === undefined) return false;
  const tr = view.state.tr.replaceWith(pos, pos + size, view.state.schema.nodes.paragraph!.create());
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView());
  view.focus();
  return true;
}
