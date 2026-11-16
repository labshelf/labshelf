// The Tools column's Variables tab (plan note-tools D13): the host lists a language's variables only when asked (the tab shown, a run of the note
// ended, a restart, Refresh), never polled, so it costs nothing while hidden.
import { renderElement } from "../../../ui/dom/index.js";
import { cellLanguageLabel, type CellLanguage, type CellVariable, type VariablesResult } from "../../compute/index.js";
import type { ToolsContext, ToolsTabView } from "./noteTools.js";
import { createVariablesProbe, runnableLanguages, sectionAside, toolButton, toolsSection, type VariablesPort } from "./runTab.js";

/** A table cell whose full text is its title, so an ellipsised value can still be read. */
const textCell = (text: string): HTMLElement => renderElement("td", { title: text }, text);

/** The Name / Type / Value table of `variables`. */
function variablesTable(variables: readonly CellVariable[]): HTMLElement {
  return renderElement("div", { class: "qmd-note-tools-box" }, renderElement("table", { class: "qmd-note-tools-table" },
    renderElement("thead", {}, renderElement("tr", {}, ...["Name", "Type", "Value"].map((head) => renderElement("th", { scope: "col" }, head)))),
    renderElement("tbody", {}, ...variables.map((variable) => renderElement("tr", {}, textCell(variable.name), textCell(variable.type), textCell(variable.summary))))));
}

const note = (text: string): HTMLElement => renderElement("p", { class: "qmd-note-tools-empty" }, text);

/** What a result shows: the none wording, the failed text, 'No variables', or the table with 'Showing the first 200' when truncated. */
function resultView(language: CellLanguage, result: VariablesResult): HTMLElement[] {
  if (result.state === "none") return [note(`No running ${cellLanguageLabel(language)} session. Run a cell to see its variables.`)];
  if (result.state === "failed") return [note(`Could not list variables: ${result.error}`)];
  if (result.variables.length === 0) return [note("No variables")];
  return [variablesTable(result.variables), ...(result.truncated ? [note("Showing the first 200")] : [])];
}

/** The language picker: one option per language, the choice kept only while the tab shows. */
function languagePicker(languages: readonly CellLanguage[], selected: CellLanguage, onPick: (language: CellLanguage) => void): HTMLSelectElement {
  const picker = renderElement("select", { class: "qmd-note-tools-language", "aria-label": "Language" },
    ...languages.map((language) => renderElement("option", { value: language }, cellLanguageLabel(language))));
  picker.value = selected;
  picker.addEventListener("change", () => onPick(picker.value as CellLanguage));
  return picker;
}

/** Mounts the Variables tab into `panel` over `port`, listing at once; refresh() follows the note's languages, sessionsChanged() lists again. */
export function mountVariablesTab(panel: HTMLElement, ctx: ToolsContext, port: VariablesPort): ToolsTabView {
  const controls = renderElement("div", { class: "qmd-note-tools-actions" });
  const status = renderElement("p", { class: "qmd-note-tools-empty", hidden: true });
  const body = renderElement("div", { class: "qmd-note-tools-variables" });
  const refreshButton = toolButton("Refresh", "refresh");
  refreshButton.classList.add("is-quiet");
  panel.append(sectionAside(toolsSection("Variables", controls, status, body), refreshButton));
  let languages: CellLanguage[] = [];
  let selected: CellLanguage | undefined;
  const probe = createVariablesProbe(port, (language, result) => {
    if (language !== selected) return;
    status.replaceChildren();
    status.hidden = true;
    body.replaceChildren(...resultView(language, result));
  });
  const list = (): void => {
    if (!selected) return;
    status.textContent = "Listing…";
    status.hidden = false;
    probe.request(selected);
  };
  refreshButton.addEventListener("click", list);
  const pick = (language: CellLanguage): void => {
    selected = language;
    body.replaceChildren();
    list();
  };

  function refresh(): void {
    const next = runnableLanguages(ctx.editors());
    if (next.join() === languages.join()) return;
    languages = next;
    const keep = selected !== undefined && languages.includes(selected);
    controls.replaceChildren(...(languages.length > 1 ? [languagePicker(languages, keep ? selected! : languages[0]!, pick)] : []));
    controls.hidden = languages.length <= 1;
    refreshButton.disabled = languages.length === 0;
    if (languages.length === 0) { selected = undefined; status.replaceChildren(); status.hidden = true; body.replaceChildren(note("No code cells")); }
    else if (!keep) pick(languages[0]!);
  }

  refresh();
  return {
    refresh,
    sessionsChanged: list,
    destroy: () => { probe.stop(); panel.replaceChildren(); },
  };
}
