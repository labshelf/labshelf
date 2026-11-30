// The console's variables: a probe that lists a session's variables through the host, one request in flight per language, and the drawer under the
// transcript that shows the selected session's variables, each a button that writes its name into the console's input.
import { renderElement } from "../../../ui/dom/index.js";
import { renderIcon } from "../../../ui/icons/index.js";
import type { CellLanguage, CellVariable, VariablesResult } from "../../compute/index.js";

export type VariablesPort = (language: CellLanguage) => Promise<VariablesResult>;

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

/** A variable: its name in mono and its value muted, ellipsised; the title gives name, type and value in full. A click hands the name to `pick`. */
function variableButton(variable: CellVariable, pick: (name: string) => void): HTMLButtonElement {
  const button = renderElement("button", { class: "qmd-console-variable", type: "button", title: `${variable.name} · ${variable.type}\n${variable.summary}\nClick to write it in the console` },
    renderElement("span", { class: "qmd-console-variable-name" }, variable.name),
    renderElement("span", { class: "qmd-console-variable-type" }, variable.type),
    renderElement("span", { class: "qmd-console-variable-value" }, variable.summary));
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", () => pick(variable.name));
  return button;
}

export interface VariablesDrawer {
  readonly el: HTMLElement;
  /** Shows `result` (undefined while none came yet); the count beside the title follows it. */
  show(result: VariablesResult | undefined): void;
}

/** The drawer: a head (chevron, Variables, the count) that folds the list, kept folded in `folded` while the column lives; `pick` receives a clicked name. */
export function variablesDrawer(folded: { value: boolean }, pick: (name: string) => void): VariablesDrawer {
  const count = renderElement("span", { class: "qmd-console-count" });
  const toggle = renderElement("button", { class: "qmd-console-drawer-head", type: "button", "aria-expanded": String(!folded.value) },
    renderElement("span", { class: "qmd-console-chevron", html: renderIcon("chevron-down"), "aria-hidden": "true" }), "Variables", count);
  toggle.addEventListener("mousedown", (event) => event.preventDefault());
  const list = renderElement("div", { class: "qmd-console-variables", role: "list", "aria-label": "Variables" });
  const el = renderElement("section", { class: "qmd-console-drawer" }, toggle, list);
  const sync = (): void => { toggle.setAttribute("aria-expanded", String(!folded.value)); list.hidden = folded.value; };
  toggle.addEventListener("click", () => { folded.value = !folded.value; sync(); });
  sync();

  function show(result: VariablesResult | undefined): void {
    const note = (text: string): HTMLElement => renderElement("p", { class: "qmd-console-muted" }, text);
    count.textContent = result?.state === "ok" ? String(result.variables.length) + (result.truncated ? "+" : "") : "";
    if (!result) list.replaceChildren(note("Listing…"));
    else if (result.state === "none") list.replaceChildren(note("No session yet: run something to start one."));
    else if (result.state === "failed") list.replaceChildren(note(`Could not list variables: ${result.error}`));
    else if (result.variables.length === 0) list.replaceChildren(note("No variables yet"));
    else list.replaceChildren(...result.variables.map((variable) => variableButton(variable, pick)));
  }
  return { el, show };
}
