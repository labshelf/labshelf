// The note bar (plan notebook-flow D10, D12): Run all, the Advanced switch and the ⋯ note menu over the editors of one note, and the run coordinator behind
// them, which runs the cells of every editor in order and relays a cell's run to the editors after it (D7). Hosts pass actionsFor(itemId) to each editor.
// The bar is Run all, the Advanced switch, a Tools toggle when the host has a Tools column (plan note-tools D1, D2) and ⋯; the menu keeps every action.
import { renderElement } from "../../ui/dom/index.js";
import { renderIcon, type IconName } from "../../ui/icons/index.js";
import { attachHoverCard, showMenu, type MenuEntry } from "../../ui/dom/widgets/index.js";
import { createCleanRunMark, type CleanRunMark } from "./cleanRunMark.js";
import { createNoteRuns, type NotebookCell, type RunScope } from "../noteRuns.js";
import type { QmdEditorHandle } from "./qmdEditor.js";
import { renderNoteOutline } from "./noteOutline.js";
import { holdsFocus } from "./problemNav.js";
import { shortcutLabel } from "./qmdCommands.js";

/** What an editor's cells and headings ask of the note: run a scope given in item-local keys, whether the note has a runner, and jump to the next / previous problem across the note's items (D12). */
export interface NoteActions { runScope(scope: import("../noteRuns.js").RunScope): void; canRun(): boolean; jumpProblem?(dir: -1 | 1): void }

/** One editor of the note, in note order. */
export interface NoteBarEditor { readonly itemId: string; readonly handle: import("./qmdEditor.js").QmdEditorHandle }

/** The title of a run control while the note has no runner. */
export const NO_RUNNER_TITLE = "No runner for this note";
const RUN_ALL_KEY = "Mod-Shift-Enter";
const NEXT_PROBLEM_KEY = "F8";
const PREVIOUS_PROBLEM_KEY = "Shift-F8";

/**
 * The cells of every editor in order, as the run coordinator drives them: section keys prefixed with the item id, so a section never spans
 * items (D8), and a run that ended ok or with an error marked as an upstream change on every later editor (D7).
 */
function noteCells(editors: readonly NoteBarEditor[], running: { language: string | null }): NotebookCell[] {
  return editors.flatMap(({ itemId, handle }, index) => handle.notebook(itemId).map((cell): NotebookCell => ({
    key: cell.key,
    itemId: cell.itemId,
    language: cell.language,
    ...(cell.code === undefined ? {} : { code: cell.code }),
    sectionKeys: cell.sectionKeys.map((section) => `${itemId}#${section}`),
    run: async () => {
      running.language = cell.language;
      const end = await cell.run().finally(() => { running.language = null; });
      if (end === "ok" || end === "error") for (const later of editors.slice(index + 1)) later.handle.markUpstreamChange(cell.language, Date.now());
      return end;
    },
    cancel: () => cell.cancel(),
    setQueue: (state) => cell.setQueue(state),
  })));
}

/** A scope in an item's local keys as the coordinator's note-wide keys. */
function noteScope(itemId: string, scope: RunScope): RunScope {
  switch (scope.kind) {
    case "above":
    case "below":
      return { kind: scope.kind, cell: `${itemId}#${scope.cell}` };
    case "section":
      return { kind: "section", section: `${itemId}#${scope.section}` };
    default:
      return scope;
  }
}

type BarOptions = Parameters<typeof mountNoteBar>[1];

/** Selects the next (dir 1) or previous problem output after the caret of item `itemId`, then from the edge of each following (preceding) editor, wrapping round to that item itself. */
function jumpProblem(editors: () => readonly NoteBarEditor[], itemId: string, dir: -1 | 1): void {
  const list = editors();
  const index = list.findIndex((editor) => editor.itemId === itemId);
  if (index === -1) return;
  if (list[index]!.handle.revealProblem(dir, "caret")) return;
  const others = dir > 0 ? [...list.slice(index + 1), ...list.slice(0, index)] : [...list.slice(0, index).reverse(), ...list.slice(index + 1).reverse()];
  for (const editor of [...others, list[index]!]) if (editor.handle.revealProblem(dir, "edge")) return;
}

/** The note menu's Next / Previous problem: from the focused editor, else from the edge of the first (last) editor. */
function jumpFromMenu(editors: () => readonly NoteBarEditor[], from: NoteBarEditor | undefined, dir: -1 | 1): void {
  if (from) { jumpProblem(editors, from.itemId, dir); return; }
  const list = editors();
  for (const editor of dir > 0 ? list : [...list].reverse()) if (editor.handle.revealProblem(dir, "edge")) return;
}

/** The outline panel under the bar (D15): opens and closes it, and keeps the open state in the first editor's view state. */
function createOutlinePanel(editors: () => readonly NoteBarEditor[]): { panel: HTMLElement; isOpen(): boolean; toggle(): void; sync(): void; refresh(): void; destroy(): void } {
  const panel = renderElement("div", { class: "qmd-outline-panel" });
  panel.hidden = true;
  let outline: ReturnType<typeof renderNoteOutline> | null = null;
  const show = (open: boolean): void => {
    if (open === (outline !== null)) return;
    panel.hidden = !open;
    if (open) outline = renderNoteOutline(panel, editors);
    else { outline?.destroy(); outline = null; }
  };
  return {
    panel,
    isOpen: () => outline !== null,
    toggle: () => {
      const open = outline === null;
      editors()[0]?.handle.setOutlineOpen(open);
      show(open);
    },
    sync: () => {
      const first = editors()[0];
      if (first) show(first.handle.outlineOpen());
    },
    refresh: () => outline?.refresh(),
    destroy: () => { outline?.destroy(); outline = null; panel.remove(); },
  };
}

/** The entries of the ⋯ note menu, opened from `from`, the editor that held the focus. */
function noteMenuEntries(options: BarOptions, run: (scope: RunScope) => void, outline: { isOpen(): boolean; toggle(): void }, from?: NoteBarEditor): MenuEntry[] {
  const can = options.canRun();
  const runEntry = (label: string, scope: RunScope, hint?: string): MenuEntry => ({
    label, ...(hint ? { hint } : {}), ...(can ? {} : { disabled: true, title: NO_RUNNER_TITLE }), onSelect: () => run(scope),
  });
  const handles = (): QmdEditorHandle[] => options.editors().map((editor) => editor.handle);
  const entries: MenuEntry[] = [
    runEntry("Run all", { kind: "all" }, shortcutLabel(RUN_ALL_KEY)),
    runEntry("Restart and run all", { kind: "restartAll" }),
    "separator",
    { label: "Collapse all", onSelect: () => { for (const handle of handles()) handle.collapseAll(); } },
    { label: "Expand all", onSelect: () => { for (const handle of handles()) handle.expandAll(); } },
    { label: "Next problem", hint: shortcutLabel(NEXT_PROBLEM_KEY), onSelect: () => jumpFromMenu(() => options.editors(), from, 1) },
    { label: "Previous problem", hint: shortcutLabel(PREVIOUS_PROBLEM_KEY), onSelect: () => jumpFromMenu(() => options.editors(), from, -1) },
  ];
  const own = (options.menuActions ?? []).map(({ label, run: act }): MenuEntry => ({ label, onSelect: act }));
  if (own.length > 0) entries.push("separator", ...own);
  if (options.tools?.available?.() !== false) entries.push(...(own.length > 0 ? ["separator" as const] : []), { label: "Outline", checked: outline.isOpen(), onSelect: outline.toggle });
  return entries;
}

/** A bar button: its icon and its label (a span, so a compact bar can show the icon alone). */
function barButton(className: string, icon: IconName, label: string, title = label): HTMLButtonElement {
  return renderElement("button", { class: className, type: "button", title, "aria-label": label },
    renderElement("span", { class: "qmd-note-bar-icon", html: renderIcon(icon), "aria-hidden": "true" }), renderElement("span", { class: "qmd-note-bar-label" }, label));
}

/** A compact bar's controls show their name, shortcut and what they do in a hover card, as the LaTeX editor's toolbar; the card replaces the title. */
function attachBarCards(parts: { runAll: HTMLButtonElement; advanced: HTMLButtonElement; tools: HTMLButtonElement | null; more: HTMLButtonElement }, canRun: () => boolean): void {
  attachHoverCard(parts.runAll, () => (canRun()
    ? { label: `Run all (${shortcutLabel(RUN_ALL_KEY)})`, description: "Run every cell of the note in order, from the first item to the last." }
    : { label: "Run all", description: NO_RUNNER_TITLE }));
  attachHoverCard(parts.advanced, () => ({ label: "Advanced", description: "Show every cell's code and the line numbers." }));
  if (parts.tools) attachHoverCard(parts.tools, () => ({ label: "Tools", description: "Format the note (style, review, structure, boxes) or try code in its sessions in the console." }));
  attachHoverCard(parts.more, () => ({ label: "Note actions", description: "Run, collapse or expand every cell, go to a problem, open the outline." }));
}

/** Calls `act` with the editor that held the focus before a press on `button` (pressing moves the focus off the editor, so it is read on mousedown). */
function onPress(options: BarOptions, button: HTMLButtonElement, act: (from?: NoteBarEditor) => void): void {
  const focusedEditor = (): NoteBarEditor | undefined => options.editors().find((editor) => holdsFocus(editor.handle));
  let pressedFrom: NoteBarEditor | undefined;
  button.addEventListener("mousedown", () => { pressedFrom = focusedEditor(); });
  button.addEventListener("click", () => {
    const from = focusedEditor() ?? pressedFrom;
    pressedFrom = undefined;
    act(from);
  });
}

/**
 * The bar: Run all, the Advanced switch, the Tools toggle (with `options.tools`) and ⋯, whose menu lists `menuEntries(from)`, `from` being the
 * editor that held the focus before the press. `toggleAdvanced` flips the switch.
 */
function renderBar(options: BarOptions, run: (scope: RunScope) => void, menuEntries: (from?: NoteBarEditor) => MenuEntry[], toggleAdvanced: () => void): { bar: HTMLElement; runAll: HTMLButtonElement; advanced: HTMLButtonElement; tools: HTMLButtonElement | null } {
  const runAll = renderElement("button", { class: "qmd-note-run-all", type: "button", "aria-label": "Run all" },
    renderElement("span", { class: "qmd-note-run-icon", html: renderIcon("play"), "aria-hidden": "true" }), renderElement("span", { class: "qmd-note-bar-label" }, "Run all"));
  runAll.addEventListener("click", () => run({ kind: "all" }));
  const advanced = barButton("qmd-note-advanced", "code", "Advanced", "Show every cell's code and the line numbers");
  advanced.setAttribute("aria-pressed", "false");
  advanced.addEventListener("click", toggleAdvanced);
  const more = renderElement("button", { class: "qmd-note-more", type: "button", "aria-label": "Note actions", title: "Note actions", "aria-haspopup": "menu" },
    renderElement("span", { class: "qmd-note-bar-icon", html: renderIcon("more"), "aria-hidden": "true" }));
  onPress(options, more, (from) => showMenu(more, menuEntries(from), options.menuRoot ? { root: options.menuRoot } : {}));
  const tools = options.tools ? barButton("qmd-note-tools-toggle", "layers", "Tools", "Show or hide the note's tools") : null;
  tools?.setAttribute("aria-pressed", "false");
  const bar = renderElement("div", { class: `qmd-note-bar${options.compact ? " is-compact" : ""}` },
    ...(options.start ? [options.start] : []), runAll, advanced, ...(options.end ? [options.end] : []), ...(tools ? [tools] : []), more);
  if (options.compact) attachBarCards({ runAll, advanced, tools, more }, () => options.canRun());
  return { bar, runAll, advanced, tools };
}

/** The bar's run coordinator, with the language of the cell it runs now and a signal when a run starts, moves on or ends. */
export type NoteBarRuns = ReturnType<typeof createNoteRuns> & { readonly language: string | null; onChange(listener: () => void): () => void };

/** An action of the host on the whole note, listed in the ⋯ menu. */
export interface NoteMenuAction { readonly label: string; run(): void }

/** A host's Tools column as the bar's Tools toggle drives it; `available` false (a note sharing its host with a paper or code) hides the toggle
 * and the menu's Outline. */
export interface NoteBarTools { isOpen(): boolean; toggle(): void; available?(): boolean }

/** The run coordinator behind the bar, and the mark its restarted runs leave; `place` puts the mark in the bar. */
function createBarRuns(options: BarOptions, place: (el: HTMLElement) => void): { runs: NoteBarRuns; cleanRun: CleanRunMark } {
  const cleanRun = createCleanRunMark({
    cells: () => noteCells(options.editors(), { language: null }),
    onProblem: () => jumpFromMenu(() => options.editors(), undefined, 1),
    place,
  });
  const running = { language: null as string | null };
  const listeners = new Set<() => void>();
  const coordinator = createNoteRuns({
    cells: () => noteCells(options.editors(), running), flush: () => options.flush(), restart: (language) => options.restart(language),
    onProgress: () => { for (const listener of [...listeners]) listener(); },
  });
  const runs: NoteBarRuns = {
    run: (scope) => {
      // A run asked for during another one joins it, so only a restarted run of its own can vouch for the note.
      const clean = scope.kind === "restartAll" && !coordinator.running;
      if (clean) cleanRun.begin();
      const result = coordinator.run(scope);
      if (clean) result.then((ended) => cleanRun.end(ended), () => undefined);
      return result;
    },
    stop: () => coordinator.stop(),
    get running() { return coordinator.running; },
    get language() { return coordinator.running ? running.language : null; },
    onChange(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  return { runs, cleanRun };
}

/**
 * Appends the note bar to `host`: Run all (Mod-Shift-Enter), the Advanced switch, with `tools` the Tools toggle, and the ⋯ note menu; then the note
 * outline panel (D15) under the bar, which the menu's Outline opens and closes. The switch sets every editor; the bar follows the first editor's flag and hands it to editors that differ (an item
 * added later). Mounting reads only the first editor; the handles are read on an action, when the menu opens, while the outline shows and on refresh().
 * Without a runner the run controls are disabled and say why; refresh() re-reads canRun, the first editor's outline and Advanced flags and the outline.
 * `compact` (a notes file's bar, which looks like the LaTeX editor's toolbar) shows the controls as icons whose hover cards give their name and shortcut.
 * `start` goes before Run all (a host's back button) and `end` before Tools and ⋯ (the buttons a host moves over from its own header), so Tools and ⋯
 * close every note's bar alike. Tools has an icon of its own (layers): a host's panel-right button (the reader's paper) stays apart from it.
 */
export function mountNoteBar(host: HTMLElement, options: { editors(): readonly NoteBarEditor[]; flush(): Promise<void> | void; restart(language: string): Promise<void>; canRun(): boolean; menuRoot?: ShadowRoot; tools?: NoteBarTools; menuActions?: readonly NoteMenuAction[]; compact?: boolean; start?: HTMLElement; end?: HTMLElement }): { refresh(): void; destroy(): void; actionsFor(itemId: string): NoteActions; readonly runs: NoteBarRuns } {
  const { runs, cleanRun } = createBarRuns(options, (el) => advanced.after(el));
  const run = (scope: RunScope): void => { if (options.canRun()) void runs.run(scope); };
  const outline = createOutlinePanel(() => options.editors());
  let on = false;
  const setAdvanced = (next: boolean): void => {
    on = next;
    for (const { handle } of options.editors()) if (handle.advanced() !== on) handle.setAdvanced(on);
    bar.classList.toggle("is-advanced", on);
    advanced.setAttribute("aria-pressed", String(on));
  };
  const syncTools = (): void => {
    if (!toolsButton) return;
    toolsButton.hidden = options.tools?.available?.() === false;
    toolsButton.setAttribute("aria-pressed", String(options.tools?.isOpen() ?? false));
  };
  const { bar, runAll, advanced, tools: toolsButton } = renderBar(options, run, (from) => noteMenuEntries(options, run, outline, from), () => setAdvanced(!on));
  toolsButton?.addEventListener("click", () => { options.tools!.toggle(); syncTools(); });

  function refresh(): void {
    const can = options.canRun();
    runAll.disabled = !can;
    // A compact bar says this in Run all's hover card, which replaced the title.
    if (!options.compact) runAll.title = can ? `Run all (${shortcutLabel(RUN_ALL_KEY)})` : NO_RUNNER_TITLE;
    setAdvanced(options.editors()[0]?.handle.advanced() ?? on);
    outline.sync();
    outline.refresh();
    syncTools();
  }

  refresh();
  host.append(bar, outline.panel);
  return {
    refresh,
    destroy: () => { cleanRun.destroy(); outline.destroy(); bar.remove(); },
    actionsFor: (itemId) => ({ runScope: (scope) => run(noteScope(itemId, scope)), canRun: () => options.canRun(), jumpProblem: (dir) => jumpProblem(() => options.editors(), itemId, dir) }),
    runs,
  };
}
