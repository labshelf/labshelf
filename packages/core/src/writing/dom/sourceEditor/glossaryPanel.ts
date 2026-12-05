// The project Glossary panel: the project's own notation (adopted entries link their source paper and say when edited or stale) and the
// suggestions of its papers grouped by concept, with adopt, hide, edit, add and remove passed to the host. Looks like the Space Glossary tab.
import { renderElement, renderEmptyNotice, mountFormDialog } from "../../../ui/dom/index.js";
import type { GlossaryTerm } from "../../../glossary/entry.js";
import type { GlossaryView, ResolvedEntry, SuggestionGroup } from "../../../glossary/inherit/compose.js";
import { formatSuggestionLabel, isAdoptedTerm, preferredSuggestionSource, renderOriginBadge } from "../../../glossary/dom/glossaryParts.js";

type TermPatch = { readonly term?: string; readonly symbol?: string; readonly definition?: string };

/** The paper titles the view knows, from its suggestion sources; an adopted entry's paper is named by them. */
function paperLabels(view: GlossaryView): Map<string, string> {
  const labels = new Map<string, string>();
  for (const group of view.suggestions) { for (const source of group.sources) { if (!labels.has(source.sourceId)) labels.set(source.sourceId, source.label); } }
  return labels;
}

function termFields(entry?: GlossaryTerm) {
  const name = renderElement("input", { class: "ls-input", name: "term", required: true, value: entry?.term ?? "" });
  const symbol = renderElement("input", { class: "ls-input", name: "symbol", value: entry?.symbol ?? "", placeholder: "LaTeX, e.g. \\eta" });
  const definition = renderElement("textarea", { class: "ls-input", name: "definition", required: true, text: entry?.definition ?? "" });
  const body = renderElement("div", { class: "gl-fields" },
    renderElement("label", {}, "Term", name), renderElement("label", {}, "Symbol (optional)", symbol), renderElement("label", {}, "Definition", definition));
  return { body, name, symbol, definition };
}

export function mountGlossaryPanel(host: HTMLElement, actions: { adopt(sourceId: string, termId: string): void; hide(key: string, label: string): void; edit(termId: string, patch: { readonly term?: string; readonly symbol?: string; readonly definition?: string }): void; add(input: { readonly term: string; readonly definition: string; readonly symbol?: string }): void; remove(termId: string): void; openPaper(paperId: string): void }): { update(view: import("../../../glossary/inherit/compose.js").GlossaryView, readOnlyReason?: string): void; destroy(): void } {
  let view: GlossaryView = { own: [], suggestions: [] };
  let reason: string | undefined;
  let controller = new AbortController();
  let closeDialog: (() => void) | undefined;
  let armedRemove: string | undefined;
  const expanded = new Set<string>();
  const readOnly = (): boolean => reason !== undefined;

  const action = (label: string, run: () => void): HTMLButtonElement | null => {
    if (readOnly()) return null;
    const button = renderElement("button", { type: "button", class: "ls-btn ls-btn-ghost", text: label });
    button.addEventListener("click", () => { if (!readOnly()) run(); });
    return button;
  };

  const paperLink = (label: string, paperId: string): HTMLAnchorElement => {
    const link = renderElement("a", { class: "gl-src-link", href: "#", title: label, text: label });
    link.addEventListener("click", (event) => { event.preventDefault(); actions.openPaper(paperId); });
    return link;
  };

  const openDialog = (entry?: GlossaryTerm): void => {
    closeDialog?.();
    const fields = termFields(entry);
    const error = renderElement("p", { role: "alert", class: "gl-error" });
    const title = entry ? "Edit term" : "Add term";
    const form = renderElement("form", { class: "ls-dialog gl-dialog", role: "dialog", "aria-modal": "true", "aria-label": title, novalidate: true },
      renderElement("h2", { text: title }), fields.body, error);
    const close = mountFormDialog(form, { submitLabel: entry ? "Save" : "Add", signal: controller.signal, unsubscribe: () => { if (closeDialog === close) closeDialog = undefined; } });
    closeDialog = close;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (readOnly()) return;
      const term = fields.name.value.trim();
      const definition = fields.definition.value.trim();
      const symbol = fields.symbol.value.trim();
      fields.name.setAttribute("aria-invalid", String(!term));
      fields.definition.setAttribute("aria-invalid", String(!definition));
      if (!term || !definition) { error.textContent = "Enter a term and definition."; return; }
      if (entry) {
        const patch: TermPatch = { ...(term === entry.term ? {} : { term }), ...(definition === entry.definition.trim() ? {} : { definition }),
          ...(symbol === (entry.symbol ?? "").trim() ? {} : { symbol }) };
        if (Object.keys(patch).length > 0) actions.edit(entry.id, patch);
      } else {
        actions.add({ term, definition, ...(symbol ? { symbol } : {}) });
      }
      close();
    });
    fields.name.focus();
  };

  const ownRow = ({ entry, live }: ResolvedEntry, labels: ReadonlyMap<string, string>): HTMLElement => {
    const adopted = isAdoptedTerm(entry);
    const source = entry.source;
    const head = renderElement("div", { class: "gl-term-head" }, renderElement("span", { class: "gl-term-name", text: entry.term }), renderOriginBadge(entry),
      adopted && (entry.overridden?.length ?? 0) > 0 ? renderElement("span", { class: "gl-badge gl-edited", text: "edited" }) : null);
    const sourceLine = source === undefined ? null : renderElement("div", { class: "gl-src" },
      adopted ? "from " : null, paperLink(labels.get(source.paperId) ?? source.paperId, source.paperId),
      source.page === undefined ? null : `, p. ${source.page}`);
    const stale = adopted && !live
      ? renderElement("div", { class: "gl-stale", role: "note", text: "The source paper no longer has this entry; your copy is kept." }) : null;
    const body = renderElement("div", { class: "gl-term-body" }, head, renderElement("div", { class: "gl-def", text: entry.definition }), sourceLine, stale);
    if (!readOnly()) {
      const hint = renderElement("span", { class: "gl-remove-hint", role: "status", text: armedRemove === entry.id ? "Click again to remove" : "" });
      const remove = action("Remove", () => {
        if (armedRemove === entry.id) { armedRemove = undefined; actions.remove(entry.id); return; }
        armedRemove = entry.id; hint.textContent = "Click again to remove";
      });
      remove?.addEventListener("blur", () => { if (armedRemove === entry.id) { armedRemove = undefined; hint.textContent = ""; } });
      body.append(renderElement("div", { class: "gl-actions" }, action("Edit", () => openDialog(entry)), remove, hint));
    }
    return renderElement("li", { class: "gl-term" }, renderElement("div", { class: "gl-term-not", text: entry.symbol ?? "" }), body);
  };

  const suggestionRow = (group: SuggestionGroup): HTMLElement => {
    const preferred = preferredSuggestionSource(group);
    const papers = renderElement("ul", { class: "gl-sug-sources" });
    for (const source of group.sources) {
      papers.append(renderElement("li", { class: "gl-sug-source" },
        renderElement("div", { class: "gl-term-head" }, paperLink(source.label, source.sourceId), renderOriginBadge(source.entry),
          source.entry.symbol ? renderElement("span", { class: "gl-sug-symbol", text: source.entry.symbol }) : null),
        renderElement("div", { class: "gl-sug-def", text: source.entry.definition }),
        action("Adopt this", () => actions.adopt(source.sourceId, source.entry.id))));
    }
    const more = renderElement("details", { class: "gl-sug-more" },
      renderElement("summary", { text: group.sources.length === 1 ? "1 paper" : `${group.sources.length} papers` }), papers);
    more.open = expanded.has(group.key);
    more.addEventListener("toggle", () => { if (more.open) expanded.add(group.key); else expanded.delete(group.key); });
    const buttons = [preferred ? action("Adopt", () => actions.adopt(preferred.sourceId, preferred.entry.id)) : null,
      action("Hide", () => actions.hide(group.key, group.label))];
    return renderElement("li", { class: "gl-sug" },
      renderElement("div", { class: "gl-sug-label", text: formatSuggestionLabel(group, true) }),
      preferred?.entry.definition ? renderElement("div", { class: "gl-sug-def", text: preferred.entry.definition }) : null,
      buttons.some(Boolean) ? renderElement("div", { class: "gl-actions" }, ...buttons) : null,
      more);
  };

  const render = (): void => {
    const labels = paperLabels(view);
    const own = renderElement("ul", { class: "gl-list" });
    for (const resolved of view.own) own.append(ownRow(resolved, labels));
    const suggestions = renderElement("ul", { class: "gl-sug-list" });
    for (const group of view.suggestions) suggestions.append(suggestionRow(group));
    host.replaceChildren(renderElement("section", { class: "ls-glossary-panel", "aria-label": "Glossary" },
      renderElement("div", { class: "gl-bar" }, renderElement("h2", { text: "Glossary" }), action("Add term", () => openDialog())),
      reason === undefined ? null : renderElement("p", { class: "gl-readonly", role: "status", text: reason }),
      renderElement("section", { class: "gl-section", "aria-label": "Your notation" }, renderElement("h3", { text: "Your notation" }),
        view.own.length > 0 ? own : renderEmptyNotice({ text: "No terms yet.", hint: "Add a term with its symbol and definition, or adopt a suggestion.", inline: true })),
      renderElement("section", { class: "gl-section", "aria-label": "Suggestions from papers" }, renderElement("h3", { text: "Suggestions from papers" }),
        view.suggestions.length > 0 ? suggestions : renderEmptyNotice({ text: "No suggestions yet.", hint: "Terms found in the project's papers appear here.", inline: true }))));
  };

  render();
  return {
    update(next, readOnlyReason) {
      view = next;
      reason = readOnlyReason === undefined || readOnlyReason === "" ? undefined : readOnlyReason;
      if (reason !== undefined) { armedRemove = undefined; closeDialog?.(); controller.abort(); controller = new AbortController(); }
      render();
    },
    destroy() { closeDialog?.(); controller.abort(); host.replaceChildren(); },
  };
}
