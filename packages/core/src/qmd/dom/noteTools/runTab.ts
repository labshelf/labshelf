// The Tools column's Run tab (plan note-tools D8): Run all, Restart and run all and Stop; a row per language of the note's cells with its state and
// Restart (its state Running, else Ready / Not started from the variables probe); the problems of every item editor, each revealing its output, with
// Previous / Next problem. Also the column's shared button and section, and the variables probe the Variables tab shares.
import { renderElement } from "../../../ui/dom/index.js";
import { renderIcon, type IconName } from "../../../ui/icons/index.js";
import { cellLanguageLabel, toCellLanguage, type CellLanguage, type VariablesResult } from "../../compute/index.js";
import { jumpFromMenu, NEXT_PROBLEM_KEY, NO_RUNNER_TITLE, PREVIOUS_PROBLEM_KEY, RUN_ALL_KEY, type NoteBarEditor } from "../noteBar.js";
import { renderBadge } from "../noteOutline.js";
import { shortcutLabel } from "../qmdCommands.js";
import type { ToolsContext, ToolsTabView } from "./noteTools.js";

/** A column button: its glyph, its word and an optional shortcut hint. A press never takes the focus from the editor (D6), so the caret stays put. */
export function toolButton(label: string, icon: IconName | null, hint?: string): HTMLButtonElement {
  const button = renderElement("button", { class: "qmd-note-tools-button", type: "button" },
    ...(icon ? [renderElement("span", { class: "qmd-note-tools-icon", html: renderIcon(icon), "aria-hidden": "true" })] : []),
    renderElement("span", { class: "qmd-note-tools-label" }, label),
    ...(hint ? [renderElement("span", { class: "qmd-note-tools-hint" }, hint)] : []));
  button.addEventListener("mousedown", (event) => event.preventDefault());
  return button;
}

/** A titled section of a tab: its title in bold over its content, with `aside` (a count, a button) at the title's end. */
export function toolsSection(title: string, ...children: HTMLElement[]): HTMLElement {
  return renderElement("section", { class: "qmd-note-tools-section" },
    renderElement("div", { class: "qmd-note-tools-section-head" }, renderElement("h3", { class: "qmd-note-tools-section-title" }, title)), ...children);
}

/** Puts `aside` at the end of `section`'s title line. */
export function sectionAside(section: HTMLElement, ...aside: HTMLElement[]): HTMLElement {
  section.querySelector(".qmd-note-tools-section-head")!.append(...aside);
  return section;
}

/** The languages of every editor's cells, in note order. */
function noteLanguages(editors: readonly NoteBarEditor[]): string[] {
  return [...new Set(editors.flatMap(({ itemId, handle }) => handle.notebook(itemId).map((cell) => cell.language)))];
}

function languageLabel(language: string): string {
  const known = toCellLanguage(language);
  return known ? cellLanguageLabel(known) : language;
}

export type VariablesPort = (language: CellLanguage) => Promise<VariablesResult>;

/** The runnable languages (python, r, mathematica) of every editor's cells, in order of first use. */
export function runnableLanguages(editors: readonly NoteBarEditor[]): CellLanguage[] {
  const found = editors.flatMap(({ itemId, handle }) => handle.notebook(itemId).map((cell) => toCellLanguage(cell.language)));
  return [...new Set(found.filter((language): language is CellLanguage => language !== undefined))];
}

export interface VariablesProbe {
  /** Asks for `language`'s variables; while a request of it is in flight, asks once more after it instead of sending a second. */
  request(language: CellLanguage): void;
  /** Drops every answer still to come. */
  stop(): void;
}

/** Lists variables through `port`, one request in flight per language: only the latest answer of a language reaches `apply`; a rejection is a `failed` result. */
export function createVariablesProbe(port: VariablesPort, apply: (language: CellLanguage, result: VariablesResult) => void): VariablesProbe {
  const inFlight = new Set<CellLanguage>();
  const again = new Set<CellLanguage>();
  let stopped = false;
  function request(language: CellLanguage): void {
    if (stopped) return;
    if (inFlight.has(language)) { again.add(language); return; }
    inFlight.add(language);
    void port(language)
      .catch((error: unknown): VariablesResult => ({ state: "failed", error: error instanceof Error ? error.message : String(error) }))
      .then((result) => {
        inFlight.delete(language);
        if (stopped) return;
        if (again.delete(language)) request(language);
        else apply(language, result);
      });
  }
  return { request, stop: () => { stopped = true; } };
}

/** Disables `button` without a runner, titled with why. */
function gate(button: HTMLButtonElement, can: boolean, title: string): void {
  button.disabled = !can;
  button.title = can ? title : NO_RUNNER_TITLE;
}

/** The session state a row shows: Running while a run of it is in flight, else the probe's Ready or Not started, else none. */
function sessionState(running: boolean, probed: "ready" | "none" | undefined): HTMLElement[] {
  if (running) {
    return [renderElement("span", { class: "qmd-note-tools-session-state is-running" },
      renderElement("span", { class: "qmd-note-tools-icon", html: renderIcon("loader"), "aria-hidden": "true" }), "Running")];
  }
  return probed ? [renderElement("span", { class: `qmd-note-tools-session-state is-${probed}` }, probed === "ready" ? "Ready" : "Not started")] : [];
}

/** The dot before a session's name, coloured by its state; the state's word beside it says the same, so the colour is never alone. */
function sessionDot(running: boolean, probed: "ready" | "none" | undefined): HTMLElement {
  const state = running ? "running" : probed ?? "unknown";
  return renderElement("span", { class: `qmd-note-tools-dot is-${state}`, "aria-hidden": "true" });
}

/** The Sessions list: a row per language with its state and Restart; with the host's variables port, probe() asks every runnable language's state. */
function sessionList(ctx: ToolsContext): { el: HTMLElement; render(can: boolean): void; probe(): void; stop(): void } {
  const el = renderElement("div", { class: "qmd-note-tools-list", role: "list", "aria-label": "Sessions" });
  let shown = "";
  /** The probe's answer per language: ready (a session lives) or none; a failed probe shows no state. */
  const probes = new Map<string, "ready" | "none">();
  const prober = ctx.variables ? createVariablesProbe(ctx.variables, (language, result) => {
    if (result.state === "failed") probes.delete(language);
    else probes.set(language, result.state === "ok" ? "ready" : "none");
    render(ctx.canRun());
  }) : null;

  function render(can: boolean): void {
    const running = ctx.runs.running ? ctx.runs.language : null;
    const languages = noteLanguages(ctx.editors());
    const signature = JSON.stringify([can, running, languages, [...probes]]);
    if (signature === shown) return;
    shown = signature;
    el.replaceChildren(...languages.map((language) => {
      const restart = toolButton("Restart", "refresh");
      gate(restart, can, `Restart the ${languageLabel(language)} session`);
      restart.addEventListener("click", () => {
        if (!ctx.canRun()) return;
        void (async () => { await ctx.flush(); await ctx.restart(language); })().catch(() => undefined);
      });
      const probed = probes.get(toCellLanguage(language) ?? language);
      return renderElement("div", { class: "qmd-note-tools-session", role: "listitem" }, sessionDot(language === running, probed),
        renderElement("span", { class: "qmd-note-tools-session-name" }, languageLabel(language)), ...sessionState(language === running, probed), restart);
    }));
    el.classList.toggle("qmd-note-tools-box", languages.length > 0);
    if (languages.length === 0) el.append(renderElement("p", { class: "qmd-note-tools-empty" }, "No code cells"));
  }
  const probe = (): void => { if (prober) for (const language of runnableLanguages(ctx.editors())) prober.request(language); };
  return { el, render, probe, stop: () => prober?.stop() };
}

/** The Problems list of every editor, each revealing its output, rebuilt only when it changed. */
function problemList(ctx: ToolsContext): { el: HTMLElement; count: HTMLElement; render(): void } {
  const el = renderElement("div", { class: "qmd-note-tools-list", role: "list", "aria-label": "Problems" });
  const count = renderElement("span", { class: "qmd-note-tools-count" });
  let shown = "";
  function render(): void {
    const rows = ctx.editors().flatMap((editor) => editor.handle.problems().map((entry) => ({ editor, entry })));
    const signature = JSON.stringify(rows.map(({ editor, entry }) => [editor.itemId, entry]));
    if (signature === shown) return;
    shown = signature;
    count.textContent = rows.length > 0 ? String(rows.length) : "";
    el.replaceChildren(...rows.map(({ editor, entry }) => {
      const button = renderElement("button", { class: `qmd-note-tools-problem is-${entry.problem}`, type: "button" },
        renderBadge(entry.problem), renderElement("span", { class: "qmd-note-tools-problem-label" }, entry.label));
      button.addEventListener("click", () => editor.handle.reveal(entry.pos));
      return renderElement("div", { role: "listitem" }, button);
    }));
    if (rows.length === 0) el.append(renderElement("p", { class: "qmd-note-tools-empty" }, "No problems"));
  }
  return { el, count, render };
}

/**
 * Mounts the Run tab into `panel`; refresh() re-reads the runner, the runs, the languages and the problems, rebuilding a list only when it changed;
 * with the host's variables port it probes every runnable language at once and on sessionsChanged().
 */
export function mountRunTab(panel: HTMLElement, ctx: ToolsContext): ToolsTabView {
  const runAll = toolButton("Run all", "play");
  runAll.addEventListener("click", () => { if (ctx.canRun()) void ctx.runs.run({ kind: "all" }); });
  const restartAll = toolButton("Restart and run all", "refresh");
  restartAll.addEventListener("click", () => { if (ctx.canRun()) void ctx.runs.run({ kind: "restartAll" }); });
  const stop = toolButton("Stop", "x");
  stop.addEventListener("click", () => ctx.runs.stop());
  const previous = toolButton("Previous problem", "chevron-up", shortcutLabel(PREVIOUS_PROBLEM_KEY));
  previous.addEventListener("click", () => jumpFromMenu(ctx.editors, ctx.active(), -1));
  const next = toolButton("Next problem", "chevron-down", shortcutLabel(NEXT_PROBLEM_KEY));
  next.addEventListener("click", () => jumpFromMenu(ctx.editors, ctx.active(), 1));
  const sessions = sessionList(ctx);
  const problems = problemList(ctx);
  panel.append(
    renderElement("div", { class: "qmd-note-tools-actions" }, runAll, restartAll, stop),
    toolsSection("Sessions", sessions.el),
    sectionAside(toolsSection("Problems", problems.el, renderElement("div", { class: "qmd-note-tools-actions" }, previous, next)), problems.count),
  );

  function refresh(): void {
    const can = ctx.canRun();
    gate(runAll, can, `Run all (${shortcutLabel(RUN_ALL_KEY)})`);
    gate(restartAll, can, "Restart and run all");
    stop.disabled = !ctx.runs.running;
    sessions.render(can);
    problems.render();
  }

  refresh();
  sessions.probe();
  return { refresh, sessionsChanged: sessions.probe, destroy: () => { sessions.stop(); panel.replaceChildren(); } };
}
