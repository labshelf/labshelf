// Keeps the Glossary surface synchronized while preserving unfinished dialogs.
import { renderElement, renderEmptyNotice, renderIcon, mountOverlay, mountFormDialog } from "../../ui/dom/index.js";
import type { GlossaryTerm } from "../space.js";
import type { PaperPickItem } from "../spacesProtocol.js";
import { parseTermDraft } from "../parseSpaceDrafts.js";
import type { TermPatch } from "../spaceMutationParse.js";
import type { SuggestionGroup } from "../../glossary/inherit/compose.js";
import { renderOverviewAction, type OverviewContext, type SpaceBody } from "./mountOverview.js";
import type { PapersTree } from "../spaceViews.js";

const ORIGIN_LABEL = { auto: "Auto", ai: "AI", user: "Yours" } as const;
const originBadge = (term: GlossaryTerm): HTMLElement => renderElement("span", { class: "gl-badge", text: ORIGIN_LABEL[term.origin ?? "user"] });
const isAdopted = (term: GlossaryTerm): boolean => term.source?.termId !== undefined;
const isProject = (ctx: OverviewContext, id: string): boolean => ctx.data.space.projects.includes(id);
/** Opens a glossary source: a linked project or a paper. */
function openSource(ctx: OverviewContext, id: string): void {
  ctx.end.post(isProject(ctx, id) ? { type: "openProject", projectId: id } : { type: "openPaper", paperId: id });
}
function sourceLink(ctx: OverviewContext, label: string, id: string): HTMLButtonElement {
  const link = renderOverviewAction(label, () => openSource(ctx, id));
  link.classList.add("gl-src-link"); link.title = label;
  return link;
}
/** The own entries as shown: resolved by the host's view when it sent one, else the stored entries without hidden stubs. */
const ownTerms = (ctx: OverviewContext): readonly GlossaryTerm[] =>
  ctx.data.glossary.view?.own.map(resolved => resolved.entry) ?? ctx.data.glossary.terms.filter(term => term.hidden !== true);

function termSource(ctx: OverviewContext, term: GlossaryTerm, papers?: readonly PaperPickItem[]): HTMLElement | null {
  const source = term.source;
  if (!source) return null;
  const project = isProject(ctx, source.paperId) ? ctx.data.projects.find(item => item.projectId === source.paperId)?.title : undefined;
  const title = project ?? (papers ? papers.find(paper => paper.id === source.paperId)?.title : paperTitle(ctx.data.papers, source.paperId));
  const label = `${isAdopted(term) ? "From " : ""}${title ?? source.paperId}${source.page === undefined ? "" : `, p. ${source.page}`}`;
  const missing = papers && !title && !isProject(ctx, source.paperId);
  return renderElement("div", { class: "gl-src" }, sourceLink(ctx, label, source.paperId), missing ? renderElement("span", { text: "Not in your Library" }) : null);
}

function termList(ctx: OverviewContext, terms: readonly GlossaryTerm[], edit: (term: GlossaryTerm) => void, remove: (term: GlossaryTerm) => void, papers?: readonly PaperPickItem[]): HTMLElement {
  const counts = new Map<string, number>();
  for (const term of terms) { const key = symbolKey(term); if (key) counts.set(key, (counts.get(key) ?? 0) + 1); }
  const list = renderElement("ul", { class: "gl-list" });
  for (const term of terms) {
    const conflict = (counts.get(symbolKey(term)) ?? 0) > 1;
    const body = renderElement("div", { class: "gl-term-body" },
      conflict ? renderElement("div", { class: "gl-flag" }, renderElement("span", { html: renderIcon("warning") }), "Another term uses this symbol.") : null,
      renderElement("div", { class: "gl-term-head" }, renderElement("span", { class: "gl-term-name", text: term.term }), originBadge(term)),
      renderElement("div", { class: "gl-def", text: term.definition }),
      termSource(ctx, term, papers));
    body.append(renderElement("div", { class: "gl-actions" }, renderOverviewAction("Edit", () => edit(term), ctx.readOnly),
      renderOverviewAction("Delete", () => remove(term), ctx.readOnly)));
    list.append(renderElement("li", { class: `gl-term${conflict ? " conflict" : ""}` }, renderElement("div", { class: "gl-term-not", text: term.symbol ?? "" }), body));
  }
  return list;
}
const symbolKey = (term: GlossaryTerm): string => term.symbol?.normalize("NFKC").trim().toLowerCase() ?? "";
function paperTitle(tree: PapersTree, id: string): string | undefined {
  const paper = tree.papers.find(item => item.id === id);
  if (paper && !paper.missing) return paper.title;
  for (const folder of tree.folders) { const title = paperTitle(folder, id); if (title) return title; }
  return undefined;
}

/** The dialog fields; an adopted term edits only its term, definition and symbol, since its source is the entry it came from. */
function termFields(term?: GlossaryTerm) {
  const name = renderElement("input", { class: "ls-input", name: "term", required: true, value: term?.term ?? "" });
  const definition = renderElement("textarea", { class: "ls-input", name: "definition", required: true, tabindex: "0", text: term?.definition ?? "" });
  const symbol = renderElement("input", { class: "ls-input", name: "symbol", value: term?.symbol ?? "" });
  const paper = renderElement("select", { class: "ls-input", name: "paperId", tabindex: "0" });
  const page = renderElement("input", { class: "ls-input", type: "number", name: "page", min: "1", step: "1", value: term?.source?.page?.toString() ?? "" });
  let initialized = false;
  const paintPapers = (papers: readonly PaperPickItem[], loaded = true): void => {
    const selected = initialized ? paper.value : term?.source?.paperId ?? "";
    initialized = true;
    paper.replaceChildren(renderElement("option", { value: "", text: "No source paper" }));
    if (selected && !papers.some(item => item.id === selected)) paper.append(renderElement("option", { value: selected, text: loaded ? `${selected} — Not in your Library` : selected }));
    for (const item of papers) paper.append(renderElement("option", { value: item.id, text: item.title }));
    paper.value = selected;
    page.disabled = !selected;
  };
  paper.addEventListener("change", () => { page.disabled = !paper.value; if (!paper.value) page.value = ""; });
  const body = renderElement("div", { class: "gl-fields" },
    renderElement("label", {}, "Term", name), renderElement("label", {}, "Definition", definition), renderElement("label", {}, "Symbol (optional)", symbol),
    term && isAdopted(term) ? null : renderElement("label", {}, "Source paper (optional)", paper),
    term && isAdopted(term) ? null : renderElement("label", {}, "Page (optional)", page));
  paintPapers([], false);
  return { body, name, definition, symbol, paper, page, paintPapers };
}

function termDialog(ctx: OverviewContext, term?: GlossaryTerm): () => void {
  const fields = termFields(term);
  const error = renderElement("p", { role: "alert", class: "gl-error" });
  const label = term ? "Edit term" : "Add term";
  const form = renderElement("form", { class: "ls-dialog gl-dialog", role: "dialog", "aria-modal": "true", "aria-label": label, novalidate: true },
    renderElement("h2", { text: label }), fields.body, error);
  const unsubscribe = ctx.end.subscribe(message => { if (message.type === "papers") fields.paintPapers(message.items); });
  const close = mountFormDialog(form, { submitLabel: "Save", unsubscribe, ...(ctx.signal ? { signal: ctx.signal } : {}) });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (ctx.readOnly || ctx.signal?.aborted) return;
    if (term && isAdopted(term)) {
      const patch = readPatch(fields, error, term);
      if (!patch) return;
      if (Object.keys(patch).length) ctx.end.post({ type: "overrideTerm", id: ctx.data.space.id, termId: term.id, patch });
      close(); return;
    }
    const draft = readDraft(fields, error);
    if (!draft) return;
    ctx.end.post(term ? { type: "updateTerm", id: ctx.data.space.id, termId: term.id, term: draft }
      : { type: "addTerm", id: ctx.data.space.id, term: draft });
    close();
  });
  fields.name.focus(); ctx.end.post({ type: "listPapers" });
  return close;
}

function readDraft(fields: ReturnType<typeof termFields>, error: HTMLElement) {
  const name = fields.name.value.trim();
  const definition = fields.definition.value.trim();
  fields.name.setAttribute("aria-invalid", String(!name));
  fields.definition.setAttribute("aria-invalid", String(!definition));
  if (!name || !definition) { error.textContent = "Enter a term and definition."; return undefined; }
  const page = fields.page.value ? Number(fields.page.value) : undefined;
  const draft = parseTermDraft({ term: name, definition,
    ...(fields.symbol.value.trim() ? { symbol: fields.symbol.value.trim() } : {}),
    ...(fields.paper.value ? { source: { paperId: fields.paper.value, ...(page === undefined ? {} : { page }) } } : {}),
  });
  if (!draft) error.textContent = "Enter a whole page number greater than zero.";
  return draft;
}

/** The fields of an adopted term the user changed, recorded as overrides; undefined when the form is invalid. */
function readPatch(fields: ReturnType<typeof termFields>, error: HTMLElement, term: GlossaryTerm): TermPatch | undefined {
  const name = fields.name.value.trim();
  const definition = fields.definition.value.trim();
  const symbol = fields.symbol.value.trim();
  fields.name.setAttribute("aria-invalid", String(!name));
  fields.definition.setAttribute("aria-invalid", String(!definition));
  if (!name || !definition) { error.textContent = "Enter a term and definition."; return undefined; }
  return { ...(name === term.term ? {} : { term: name }), ...(definition === term.definition.trim() ? {} : { definition }),
    ...(symbol === (term.symbol ?? "").trim() ? {} : { symbol }) };
}

function deleteTerm(ctx: OverviewContext, term: GlossaryTerm): () => void {
  const box = renderElement("div", { class: "ls-dialog", role: "alertdialog", "aria-modal": "true", "aria-label": "Delete term" },
    renderElement("div", { class: "ls-dialog-head" }, renderElement("span", { html: renderIcon("warning") }),
      renderElement("div", {}, renderElement("div", { class: "ls-dialog-title", text: "Delete term?" }),
        renderElement("div", { class: "ls-dialog-msg", text: `Delete “${term.term}” from this Space's glossary?` }))));
  const overlay = mountOverlay(box, () => {}, ctx.signal ? { signal: ctx.signal } : {});
  const cancel = renderElement("button", { class: "ls-btn", type: "button", text: "Cancel" });
  const remove = renderElement("button", { class: "ls-btn ls-btn-danger", type: "button", text: "Delete" });
  cancel.addEventListener("click", overlay.close);
  remove.addEventListener("click", () => {
    if (!ctx.readOnly && !ctx.signal?.aborted) ctx.end.post({ type: "removeTerm", id: ctx.data.space.id, termId: term.id });
    overlay.close();
  });
  box.append(renderElement("div", { class: "ls-dialog-actions" }, cancel, remove));
  cancel.focus();
  return overlay.close;
}

export function mountSpaceGlossary(root: HTMLElement, initial: OverviewContext): SpaceBody {
  let controller = new AbortController();
  const ctx = { ...initial, readOnly: locked(initial), signal: controller.signal };
  let papers: readonly PaperPickItem[] | undefined;
  let closeDialog: (() => void) | undefined;
  const edit = (term?: GlossaryTerm): void => { closeDialog?.(); closeDialog = termDialog(ctx, term); };
  const remove = (term: GlossaryTerm): void => { closeDialog?.(); closeDialog = deleteTerm(ctx, term); };
  const render = (): void => {
    const add = renderOverviewAction("Add term", () => edit(), ctx.readOnly);
    const main = renderElement("section", { class: "gl-main", "aria-label": "Glossary" },
      renderElement("div", { class: "gl-bar" }, renderElement("h2", { text: "Glossary" }), add));
    const reason = ctx.data.readOnlyReason ?? ctx.data.glossary.readOnlyReason;
    if (reason) main.append(renderElement("p", { role: "status", text: reason }));
    const terms = ownTerms(ctx);
    main.append(terms.length ? termList(ctx, terms, edit, remove, papers)
      : renderEmptyNotice({ text: "No terms yet.", hint: "Add a term, its definition and an optional paper source, or adopt a suggestion." }));
    root.replaceChildren(renderElement("div", { class: "gl-grid" }, main, suggestionColumn(ctx)));
  };
  render();
  const unsubscribe = ctx.end.subscribe(message => {
    if (message.type === "papers") { papers = message.items; render(); }
  });
  ctx.end.post({ type: "listPapers" });
  return {
    update(data) {
      ctx.data = data; ctx.readOnly = !!data.readOnlyReason || !!data.glossary.readOnlyReason;
      if (ctx.readOnly) { closeDialog?.(); controller.abort(); controller = new AbortController(); ctx.signal = controller.signal; }
      render();
    },
    dispose() { unsubscribe(); closeDialog?.(); controller.abort(); root.replaceChildren(); },
  };
}
function locked(ctx: OverviewContext): boolean {
  return ctx.readOnly || !!ctx.data.readOnlyReason || !!ctx.data.glossary.readOnlyReason;
}
const SUGGESTIONS_TITLE = "Suggestions from papers and projects";
/** "learning rate — η in 12 papers, α in 3": the symbols with the number of sources using each; "sources" once a linked project is among them. */
function groupLabel(ctx: OverviewContext, group: SuggestionGroup): string {
  const ids = new Set(group.sources.map(source => source.sourceId));
  const papersOnly = [...ids].every(id => !isProject(ctx, id));
  const noun = (count: number): string => papersOnly ? (count === 1 ? "paper" : "papers") : (count === 1 ? "source" : "sources");
  const parts = group.symbols.length ? group.symbols.map(({ symbol, count }, index) => `${symbol} in ${count}${index === 0 ? ` ${noun(count)}` : ""}`)
    : [`in ${ids.size} ${noun(ids.size)}`];
  return `${group.label} — ${parts.join(", ")}`;
}
/** The entry Adopt takes: the first one using the most common symbol, else the first. */
function preferredSource(group: SuggestionGroup): SuggestionGroup["sources"][number] | undefined {
  const top = group.symbols[0]?.symbol;
  return group.sources.find(source => top !== undefined && source.entry.symbol === top) ?? group.sources[0];
}
function suggestionGroup(ctx: OverviewContext, group: SuggestionGroup): HTMLElement {
  const id = ctx.data.space.id;
  const adopt = (source: SuggestionGroup["sources"][number]): void => {
    if (!ctx.readOnly && !ctx.signal?.aborted) ctx.end.post({ type: "adoptTerm", id, sourceId: source.sourceId, termId: source.entry.id });
  };
  const preferred = preferredSource(group);
  const sources = renderElement("ul", { class: "gl-sug-sources" });
  for (const source of group.sources) {
    sources.append(renderElement("li", { class: "gl-sug-source" },
      renderElement("div", { class: "gl-term-head" }, sourceLink(ctx, source.label, source.sourceId), originBadge(source.entry),
        source.entry.symbol ? renderElement("span", { class: "gl-sug-symbol", text: source.entry.symbol }) : null),
      renderElement("div", { class: "gl-sug-def", text: source.entry.definition }),
      renderOverviewAction("Adopt this", () => adopt(source), ctx.readOnly)));
  }
  return renderElement("li", { class: "gl-sug" },
    renderElement("div", { class: "gl-sug-label", text: groupLabel(ctx, group) }),
    preferred?.entry.definition ? renderElement("div", { class: "gl-sug-def", text: preferred.entry.definition }) : null,
    renderElement("div", { class: "gl-actions" },
      renderOverviewAction("Adopt", () => { if (preferred) adopt(preferred); }, ctx.readOnly || !preferred),
      renderOverviewAction("Hide", () => {
        if (!ctx.readOnly && !ctx.signal?.aborted) ctx.end.post({ type: "hideSuggestion", id, key: group.key, label: group.label });
      }, ctx.readOnly)),
    renderElement("details", { class: "gl-sug-more" },
      renderElement("summary", { text: group.sources.length === 1 ? "1 source" : `${group.sources.length} sources` }), sources));
}
function suggestionColumn(ctx: OverviewContext): HTMLElement {
  const groups = ctx.data.glossary.view?.suggestions ?? [];
  const list = renderElement("ul", { class: "gl-sug-list" });
  for (const group of groups) list.append(suggestionGroup(ctx, group));
  return renderElement("aside", { class: "gl-side", "aria-label": SUGGESTIONS_TITLE },
    renderElement("h2", { class: "gl-side-title", text: SUGGESTIONS_TITLE }),
    groups.length ? list : renderEmptyNotice({ text: "No suggestions yet.", hint: "Terms found in the Space's papers and linked projects appear here.", inline: true }));
}
