// The Tools column's Sessions section: a row per language of the note's cells with its state (Running while a run of it is in flight, else Ready / Not
// started from the variables probe) and an icon Restart. With the host's variables port a runnable language's row is a disclosure over its variables,
// listed from the same probe answer as its state, so one request per language serves both. The host lists variables only when asked (the section
// mounted, a run of the note ended, a restart), never polled.
import { renderElement } from "../../../ui/dom/index.js";
import { renderIcon } from "../../../ui/icons/index.js";
import { cellLanguageLabel, toCellLanguage, type CellLanguage, type CellVariable, type VariablesResult } from "../../compute/index.js";
import { NO_RUNNER_TITLE, type NoteBarEditor } from "../noteBar.js";
import type { NoteToolsOptions } from "./noteTools.js";
import { toolsNote, toolsSection } from "./sections.js";

type VariablesPort = (language: CellLanguage) => Promise<VariablesResult>;

/** The languages of every editor's cells, in note order. */
function noteLanguages(editors: readonly NoteBarEditor[]): string[] {
  return [...new Set(editors.flatMap(({ itemId, handle }) => handle.notebook(itemId).map((cell) => cell.language)))];
}

/** The runnable languages (python, r, mathematica) of every editor's cells, in order of first use. */
function runnableLanguages(editors: readonly NoteBarEditor[]): CellLanguage[] {
  const found = editors.flatMap(({ itemId, handle }) => handle.notebook(itemId).map((cell) => toCellLanguage(cell.language)));
  return [...new Set(found.filter((language): language is CellLanguage => language !== undefined))];
}

function languageLabel(language: string): string {
  const known = toCellLanguage(language);
  return known ? cellLanguageLabel(known) : language;
}

interface VariablesProbe {
  /** Asks for `language`'s variables; while a request of it is in flight, asks once more after it instead of sending a second. */
  request(language: CellLanguage): void;
  /** Drops every answer still to come. */
  stop(): void;
}

/** Lists variables through `port`, one request in flight per language: only the latest answer of a language reaches `apply`; a rejection is a `failed` result. */
function createVariablesProbe(port: VariablesPort, apply: (language: CellLanguage, result: VariablesResult) => void): VariablesProbe {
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

/** A press on a column button never takes the focus from the editor, so the caret stays put. */
function keepFocus<T extends HTMLElement>(button: T): T {
  button.addEventListener("mousedown", (event) => event.preventDefault());
  return button;
}

/** The state a row shows: Running while a run of it is in flight, else Ready (a live session) or Not started from the probe; a failed or missing probe shows none. */
function stateOf(running: boolean, probed: VariablesResult | undefined): "running" | "ready" | "none" | undefined {
  if (running) return "running";
  if (probed?.state === "ok") return "ready";
  return probed?.state === "none" ? "none" : undefined;
}

const STATE_WORDS = { running: "Running", ready: "Ready", none: "Not started" } as const;

/** A variable's row: the name in mono, the value muted at the end; its title gives `name · type · value` in full. */
function variableRow(variable: CellVariable): HTMLElement {
  return renderElement("div", { class: "qmd-note-tools-variable", role: "listitem", title: `${variable.name} · ${variable.type} · ${variable.summary}` },
    renderElement("span", { class: "qmd-note-tools-variable-name" }, variable.name), renderElement("span", { class: "qmd-note-tools-variable-value" }, variable.summary));
}

/** What a probe answer lists under its row: the failed text, 'No variables', or the rows with 'Showing the first 200' when truncated; nothing for none or before the answer. */
function variablesView(language: CellLanguage, result: VariablesResult | undefined): HTMLElement[] {
  if (!result || result.state === "none") return [];
  if (result.state === "failed") return [toolsNote(`Could not list variables: ${result.error}`)];
  if (result.variables.length === 0) return [toolsNote("No variables")];
  return [renderElement("div", { class: "qmd-note-tools-variables-list", role: "list", "aria-label": `${cellLanguageLabel(language)} variables` }, ...result.variables.map(variableRow)),
    ...(result.truncated ? [toolsNote("Showing the first 200")] : [])];
}

export interface SessionsView { readonly el: HTMLElement; render(): void; probe(): void; stop(): void }

/**
 * The Sessions section over `ctx`; `collapsed` holds the languages whose variables are hidden, kept by the column while it lives. render() rebuilds the
 * rows only when what they show changed; probe() asks every runnable language once, an answer giving both its state and its variables.
 */
export function sessionsSection(ctx: NoteToolsOptions, collapsed: Set<string>): SessionsView {
  const list = renderElement("div", { class: "qmd-note-tools-list", role: "list", "aria-label": "Sessions" });
  const el = toolsSection("Sessions", [], list);
  const probes = new Map<string, VariablesResult>();
  const prober = ctx.variables ? createVariablesProbe(ctx.variables, (language, result) => { probes.set(language, result); render(); }) : null;
  let shown = "";

  function row(language: string, running: boolean): HTMLElement {
    const known = toCellLanguage(language);
    const probed = known ? probes.get(known) : undefined;
    const state = stateOf(running, probed);
    const label = languageLabel(language);
    const can = ctx.canRun();
    const restart = keepFocus(renderElement("button", { class: "ls-icon-btn qmd-note-tools-restart", type: "button", "aria-label": `Restart the ${label} session`,
      title: can ? `Restart the ${label} session` : NO_RUNNER_TITLE, html: renderIcon("refresh") }));
    restart.disabled = !can;
    restart.addEventListener("click", () => {
      if (!ctx.canRun()) return;
      void (async () => { await ctx.flush(); await ctx.restart(language); })().catch(() => undefined);
    });
    const disclosure = prober !== null && known !== undefined;
    const open = disclosure && !collapsed.has(language);
    const toggle = disclosure
      ? keepFocus(renderElement("button", { class: "qmd-note-tools-disclosure", type: "button", "aria-expanded": String(open), "aria-label": `${label} variables`,
        "data-language": language, html: renderIcon("chevron-down") }))
      : renderElement("span", { class: "qmd-note-tools-disclosure is-spacer", "aria-hidden": "true" });
    toggle.addEventListener("click", () => {
      if (open) collapsed.add(language); else collapsed.delete(language);
      render();
      [...list.querySelectorAll<HTMLElement>("button.qmd-note-tools-disclosure")].find((button) => button.dataset.language === language)?.focus();
    });
    const line = renderElement("div", { class: "qmd-note-tools-session" }, ...(prober ? [toggle] : []),
      renderElement("span", { class: `qmd-note-tools-dot is-${state ?? "unknown"}`, "aria-hidden": "true" }),
      renderElement("span", { class: "qmd-note-tools-session-name" }, label),
      ...(state ? [renderElement("span", { class: `qmd-note-tools-session-state is-${state}` },
        ...(state === "running" ? [renderElement("span", { class: "qmd-note-tools-icon", html: renderIcon("loader"), "aria-hidden": "true" })] : []), STATE_WORDS[state])] : []),
      restart);
    const variables = open && known ? variablesView(known, probed) : [];
    return renderElement("div", { class: "qmd-note-tools-session-item", role: "listitem" }, line,
      ...(variables.length > 0 ? [renderElement("div", { class: "qmd-note-tools-variables" }, ...variables)] : []));
  }

  function render(): void {
    const running = ctx.runs.running ? ctx.runs.language : null;
    const languages = noteLanguages(ctx.editors());
    const signature = JSON.stringify([ctx.canRun(), running, languages, [...probes], [...collapsed]]);
    if (signature === shown) return;
    shown = signature;
    list.replaceChildren(...languages.map((language) => row(language, language === running)));
    list.classList.toggle("qmd-note-tools-box", languages.length > 0);
    if (languages.length === 0) list.append(toolsNote("No code cells"));
  }
  const probe = (): void => { if (prober) for (const language of runnableLanguages(ctx.editors())) prober.request(language); };
  return { el, render, probe, stop: () => prober?.stop() };
}
