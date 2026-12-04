// The note console: the Tools column's workbench over the note's own sessions. Code typed here runs in the session the note's cells use (so it sees
// their variables and they see its), its result shows in a transcript and is never stored; an entry that works becomes a cell of the note with Add as
// cell. Above: the session picker with its state, Restart and Clear. Under the transcript: the session's variables, a click writing a name in the input.
import { renderElement } from "../../../ui/dom/index.js";
import { showToast } from "../../../ui/dom/index.js";
import { renderIcon, type IconName } from "../../../ui/icons/index.js";
import { cellLanguageLabel, type CellLanguage, type CellResult, type VariablesResult } from "../../compute/index.js";
import { NO_RUNNER_TITLE } from "../noteBar.js";
import { renderEntry, type ConsoleEntry, type EntryActions } from "./consoleEntry.js";
import { createVariablesProbe, variablesDrawer, type VariablesPort } from "./variables.js";

/** Runs `code` in the note's `language` session without storing the result; aborting `signal` stops it. */
export type RunCodePort = (language: CellLanguage, code: string, signal: AbortSignal) => Promise<CellResult>;

export interface ConsoleContext {
  /** The languages the console offers: the note's runnable ones, in order of first use. */
  languages(): CellLanguage[];
  /** The language a run of the note's cells is running now, else null. */
  runningLanguage(): string | null;
  runCode?: RunCodePort;
  canRun(): boolean;
  restart(language: CellLanguage): Promise<void>;
  variables?: VariablesPort;
  /** Adds a cell to the note where the user was last writing; false when it could not go there. */
  insertCell(language: CellLanguage, code: string): boolean;
}

/** What the console keeps while its column lives, so closing and opening the column loses nothing. */
export interface ConsoleMemory {
  selected: CellLanguage | undefined;
  entries: ConsoleEntry[];
  history: Partial<Record<CellLanguage, string[]>>;
  drafts: Partial<Record<CellLanguage, string>>;
  variablesFolded: { value: boolean };
  nextId: number;
}

export const createConsoleMemory = (): ConsoleMemory => ({ selected: undefined, entries: [], history: {}, drafts: {}, variablesFolded: { value: false }, nextId: 1 });

export interface ConsoleView { readonly el: HTMLElement; refresh(): void; sessionsChanged(): void; focus(): void; destroy(): void }

const MAX_INPUT_ROWS = 12;
const isMac = (): boolean => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

function iconButton(className: string, icon: IconName, label: string, onClick: () => void): HTMLButtonElement {
  const button = renderElement("button", { class: `ls-icon-btn ${className}`, type: "button", title: label, "aria-label": label, html: renderIcon(icon) });
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", onClick);
  return button;
}

/** The state a session shows: Running while the console or the note runs it, else Ready (a session lives) or Not started from the variables answer. */
function sessionState(running: boolean, probed: VariablesResult | undefined): "running" | "ready" | "none" | undefined {
  if (running) return "running";
  if (probed?.state === "ok") return "ready";
  return probed?.state === "none" ? "none" : undefined;
}
const STATE_WORDS = { running: "Running", ready: "Ready", none: "Not started" } as const;

/** Mounts the console into `panel` over `ctx`, keeping what it holds in `memory`. */
export function mountConsole(panel: HTMLElement, ctx: ConsoleContext, memory: ConsoleMemory): ConsoleView {
  const probes = new Map<CellLanguage, VariablesResult>();
  const picker = renderElement("div", { class: "qmd-console-sessions", role: "tablist", "aria-label": "Session" });
  const state = renderElement("span", { class: "qmd-console-state" });
  const restart = iconButton("qmd-console-restart", "refresh", "Restart the session", () => void restartSession());
  const clear = iconButton("qmd-console-clear", "trash", "Clear the console", () => { memory.entries = memory.entries.filter((entry) => entry.language !== memory.selected); renderLog(); });
  const head = renderElement("div", { class: "qmd-console-head" }, picker, state, restart, clear);
  const log = renderElement("div", { class: "qmd-console-log", role: "list", "aria-label": "Console", "aria-live": "polite" });
  const input = renderElement("textarea", { class: "qmd-console-input", rows: 1, spellcheck: "false", "aria-label": "Code to run" });
  const run = iconButton("qmd-console-run", "play", "Run", () => submit());
  const hint = renderElement("div", { class: "qmd-console-hint" }, `${isMac() ? "⇧↩" : "Shift+Enter"} run · ↑↓ history`);
  const drawer = variablesDrawer(memory.variablesFolded, (name) => writeInInput(name));
  const el = renderElement("div", { class: "qmd-console" }, head, log, drawer.el, renderElement("div", { class: "qmd-console-compose" }, input, run), hint);
  panel.append(el);
  const prober = ctx.variables ? createVariablesProbe(ctx.variables, (language, result) => { probes.set(language, result); syncHead(); if (language === memory.selected) drawer.show(result); }) : null;
  let historyAt = -1;
  let shownLanguages: string | undefined;
  let destroyed = false;

  const selected = (): CellLanguage | undefined => memory.selected;
  const consoleRunning = (language: CellLanguage): boolean => memory.entries.some((entry) => entry.kind === "run" && entry.language === language && !entry.result);

  const actions: EntryActions = {
    addAsCell: (entry) => {
      if (ctx.insertCell(entry.language, entry.code)) return true;
      showToast("Put the caret in the note, in the visual editor, to add the cell there.", "info");
      return false;
    },
    edit: (code) => { input.value = code; grow(); input.focus(); input.setSelectionRange(code.length, code.length); },
    copy: (code) => { void navigator.clipboard?.writeText(code).catch(() => showToast("The clipboard refused the copy.", "error")); },
  };

  function writeInInput(text: string): void {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    input.setRangeText(text, start, end, "end");
    grow();
    input.focus();
  }

  function grow(): void {
    input.rows = Math.min(MAX_INPUT_ROWS, Math.max(1, input.value.split("\n").length));
    if (memory.selected) memory.drafts[memory.selected] = input.value;
  }

  function syncHead(): void {
    const language = selected();
    const can = ctx.canRun() && ctx.runCode !== undefined;
    for (const tab of picker.querySelectorAll<HTMLButtonElement>("[data-language]")) {
      const tabLanguage = tab.dataset.language as CellLanguage;
      tab.setAttribute("aria-selected", String(tabLanguage === language));
      const dot = sessionState(consoleRunning(tabLanguage) || ctx.runningLanguage() === tabLanguage, probes.get(tabLanguage));
      tab.querySelector(".qmd-console-dot")!.className = `qmd-console-dot is-${dot ?? "unknown"}`;
    }
    const now = language ? sessionState(consoleRunning(language) || ctx.runningLanguage() === language, probes.get(language)) : undefined;
    state.textContent = now ? STATE_WORDS[now] : "";
    state.className = `qmd-console-state is-${now ?? "unknown"}`;
    const label = language ? cellLanguageLabel(language) : "";
    for (const button of [restart, clear, run, input] as (HTMLButtonElement | HTMLTextAreaElement)[]) button.disabled = !language;
    // Without a session to work in, the session controls and the variables have nothing to act on.
    restart.hidden = clear.hidden = !language;
    drawer.el.hidden = !prober || !language;
    restart.disabled = !language || !can;
    restart.title = can ? `Restart the ${label} session: its variables are dropped` : NO_RUNNER_TITLE;
    restart.setAttribute("aria-label", restart.title);
    run.disabled = !language || !can;
    run.title = can ? `Run in ${label}` : NO_RUNNER_TITLE;
    input.placeholder = language ? `${label} code` : "";
  }

  function renderPicker(languages: readonly CellLanguage[]): void {
    picker.replaceChildren(...languages.map((language) => {
      const tab = renderElement("button", { class: "qmd-console-session", type: "button", role: "tab", "data-language": language },
        renderElement("span", { class: "qmd-console-dot", "aria-hidden": "true" }), cellLanguageLabel(language));
      tab.addEventListener("mousedown", (event) => event.preventDefault());
      tab.addEventListener("click", () => select(language));
      return tab;
    }));
  }

  function emptyState(language: CellLanguage): HTMLElement {
    const label = cellLanguageLabel(language);
    return renderElement("div", { class: "qmd-console-empty" },
      renderElement("p", { class: "qmd-console-empty-title" }, `Try code in this note's ${label} session`),
      renderElement("p", {}, "It runs where the note's cells run, so it sees their variables and they see yours. Nothing is written to the note until you pick Add as cell on a result."));
  }

  function renderLog(): void {
    const language = selected();
    if (!language) { log.replaceChildren(renderElement("p", { class: "qmd-console-muted" }, "Add a Python, R or Mathematica cell to the note to use the console.")); return; }
    const entries = memory.entries.filter((entry) => entry.language === language);
    log.replaceChildren(...(entries.length === 0 ? [emptyState(language)] : entries.map((entry) => renderEntry(entry, actions))));
    log.scrollTop = log.scrollHeight;
    syncHead();
  }

  function replaceEntry(entry: ConsoleEntry): void {
    const shown = log.querySelector(`[data-entry="${entry.id}"]`);
    if (!shown) { if (entry.language === selected()) renderLog(); return; }
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
    shown.replaceWith(renderEntry(entry, actions));
    if (atEnd) log.scrollTop = log.scrollHeight;
    syncHead();
  }

  function select(language: CellLanguage): void {
    memory.selected = language;
    input.value = memory.drafts[language] ?? "";
    historyAt = -1;
    grow();
    renderLog();
    drawer.show(probes.get(language));
    prober?.request(language);
  }

  function submit(): void {
    const language = selected();
    const code = input.value.trim();
    if (!language || code === "" || !ctx.runCode || !ctx.canRun()) return;
    const history = (memory.history[language] ??= []);
    if (history.at(-1) !== code) history.push(code);
    historyAt = -1;
    input.value = "";
    grow();
    const entry: ConsoleEntry & { kind: "run" } = { kind: "run", id: memory.nextId++, language, code, controller: new AbortController() };
    memory.entries.push(entry);
    renderLog();
    void ctx.runCode(language, code, entry.controller!.signal)
      .catch((error: unknown): CellResult => ({ status: "error", language, error: error instanceof Error ? error.message : String(error), durationMs: 0 }))
      .then((result) => {
        entry.result = entry.controller!.signal.aborted ? { ...result, status: "cancelled" } : result;
        delete entry.controller;
        if (destroyed) return;
        replaceEntry(entry);
        prober?.request(language);
      });
  }

  async function restartSession(): Promise<void> {
    const language = selected();
    if (!language || !ctx.canRun()) return;
    const failed = await ctx.restart(language).then(() => undefined, (error: unknown) => (error instanceof Error ? error.message : String(error)));
    if (destroyed) return;
    memory.entries.push({ kind: "restart", id: memory.nextId++, language, ...(failed !== undefined ? { failed } : {}) });
    renderLog();
    prober?.request(language);
  }

  /** ↑ on the first line walks back through the session's history, ↓ on the last line forward, ending on an empty input. */
  function browse(dir: -1 | 1): boolean {
    const history = memory.selected ? memory.history[memory.selected] ?? [] : [];
    if (history.length === 0) return false;
    const before = input.value.slice(0, input.selectionStart ?? 0);
    const after = input.value.slice(input.selectionEnd ?? 0);
    if (dir < 0 ? before.includes("\n") : after.includes("\n")) return false;
    const next = historyAt < 0 ? (dir < 0 ? history.length - 1 : -1) : historyAt + dir;
    if (next < 0 || next >= history.length) {
      if (dir > 0 && historyAt >= 0) { historyAt = -1; input.value = ""; grow(); return true; }
      return dir < 0 && historyAt >= 0;
    }
    historyAt = next;
    input.value = history[next]!;
    grow();
    input.setSelectionRange(input.value.length, input.value.length);
    return true;
  }

  input.addEventListener("input", () => { historyAt = -1; grow(); });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.shiftKey || event.metaKey || event.ctrlKey)) { event.preventDefault(); submit(); return; }
    if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.shiftKey && !event.altKey && browse(event.key === "ArrowUp" ? -1 : 1)) event.preventDefault();
  });

  function refresh(): void {
    const languages = ctx.languages();
    const signature = languages.join();
    if (signature !== shownLanguages) {
      shownLanguages = signature;
      renderPicker(languages);
      const keep = memory.selected !== undefined && languages.includes(memory.selected);
      if (keep) select(memory.selected!);
      else if (languages[0]) select(languages[0]);
      else { memory.selected = undefined; renderLog(); }
    }
    syncHead();
  }

  refresh();
  return {
    el,
    refresh,
    sessionsChanged: () => { for (const language of ctx.languages()) prober?.request(language); },
    focus: () => input.focus(),
    destroy: () => { destroyed = true; prober?.stop(); el.remove(); },
  };
}
