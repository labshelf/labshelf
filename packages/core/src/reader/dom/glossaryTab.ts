// The reader's Glossary tab: the paper's terms in order of first appearance, with edit, hide, add, Regenerate and Refine with AI.
import type { GlossaryOrigin, GlossaryTerm } from "../../glossary/entry.js";
import { normalizePdfText } from "../../text/index.js";
import { renderIcon } from "../../ui/index.js";
import { attachHoverCard, renderElement, renderEmptyNotice } from "../../ui/dom/index.js";
import { loadCoreMath, renderMathInto } from "../../qmd/dom/index.js";
import { renderReaderIconButton } from "./elements.js";
import type { GlossaryDraft, GlossaryState, GlossaryStore } from "./glossaryStore.js";
import type { HostBridge } from "./readerSession.js";
import type { SidebarPanel } from "./sidebar.js";

const ORIGIN_LABEL: Record<GlossaryOrigin, string> = { auto: "Auto", ai: "AI", user: "Yours" };
/** A selection of at most this many words is taken as a term; a longer one as its definition. */
const TERM_MAX_WORDS = 5;
const TERM_MAX_CHARS = 200;
const SENTENCE_MAX_CHARS = 600;

/** The entries in order of first appearance: by anchor page, then file order; entries without a page last. */
function orderGlossaryTerms(terms: readonly GlossaryTerm[]): GlossaryTerm[] {
  return terms
    .map((term, index) => ({ term, index, page: term.anchor?.page ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.page - b.page || a.index - b.index)
    .map(({ term }) => term);
}

const collapse = (text: string): string => normalizePdfText(text).replace(/\s+/g, " ").trim();

/** The sentence of `text` holding `phrase` (case-insensitive), or "" when `text` does not hold it. */
export function deriveSentenceAround(text: string, phrase: string): string {
  const flat = collapse(text);
  const needle = collapse(phrase);
  if (!needle) { return ""; }
  let at = flat.indexOf(needle);
  if (at < 0) { at = flat.toLowerCase().indexOf(needle.toLowerCase()); }
  if (at < 0) { return ""; }
  let start = 0;
  for (const m of flat.slice(0, at).matchAll(/[.!?]\s+/g)) { start = (m.index ?? 0) + m[0].length; }
  const after = /[.!?](\s|$)/.exec(flat.slice(at + needle.length));
  const end = after ? at + needle.length + (after.index ?? 0) + 1 : flat.length;
  const sentence = flat.slice(start, end).trim();
  return sentence.length > SENTENCE_MAX_CHARS ? "" : sentence;
}

/**
 * What Add to glossary proposes for a selection: a short selection (at most five words) is the term, defined by its sentence
 * in `pageText`; a longer one is the definition of a term still to be named. The quote is the sentence when found, else the selection.
 */
export function deriveGlossaryDraft(selection: string, page: number, pageText: string): GlossaryDraft {
  const text = collapse(selection);
  if (text.split(" ").length <= TERM_MAX_WORDS) {
    const sentence = deriveSentenceAround(pageText, text);
    return { term: text.slice(0, TERM_MAX_CHARS), definition: sentence, page, quote: sentence || text };
  }
  return { term: "", definition: text, page, quote: text };
}

interface TermForm {
  el: HTMLFormElement;
  term: HTMLInputElement;
  symbol: HTMLInputElement;
  definition: HTMLTextAreaElement;
}

function renderField(label: string, control: HTMLElement): HTMLElement {
  return renderElement("label", { class: "rd-glossary-field" }, renderElement("span", { class: "rd-glossary-field-label", text: label }), control);
}

function renderTermForm(title: string, values: { term: string; symbol?: string | undefined; definition: string }, onSubmit: (form: TermForm) => void, onCancel: () => void, extra: HTMLElement[] = []): TermForm {
  const term = renderElement("input", { class: "ls-input", type: "text", value: values.term });
  const symbol = renderElement("input", { class: "ls-input", type: "text", value: values.symbol ?? "", placeholder: "LaTeX, optional" });
  const definition = renderElement("textarea", { class: "ls-input rd-glossary-definition-input", rows: "4" });
  definition.value = values.definition;
  const save = renderElement("button", { class: "ls-btn ls-btn-primary", type: "submit", text: "Save" });
  const cancel = renderElement("button", { class: "ls-btn", type: "button", text: "Cancel" });
  const el = renderElement("form", { class: "rd-glossary-form", "aria-label": title },
    renderField("Term", term), renderField("Symbol", symbol), renderField("Definition", definition),
    renderElement("div", { class: "rd-glossary-form-actions" }, ...extra, cancel, save));
  const form: TermForm = { el, term, symbol, definition };
  el.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!term.value.trim()) { term.focus(); return; }
    onSubmit(form);
  });
  cancel.addEventListener("click", onCancel);
  el.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } });
  return form;
}

export class GlossaryTab implements SidebarPanel {
  readonly el = renderElement("div", { class: "rd-panel rd-glossary", role: "tabpanel", "aria-label": "Glossary" });
  readonly actions: readonly HTMLElement[];
  private readonly addButton = renderReaderIconButton(renderIcon("plus"), "Add term");
  private readonly regenerateButton = renderReaderIconButton(renderIcon("refresh"), "Regenerate");
  private readonly refineButton = renderReaderIconButton(renderIcon("sparkles"), "Refine with AI");
  private readonly notice = renderElement("p", { class: "rd-glossary-notice", hidden: true });
  private readonly status = renderElement("p", { class: "rd-glossary-status", role: "status", "aria-live": "polite" });
  private readonly addSlot = renderElement("div", { class: "rd-glossary-add" });
  private readonly list = renderElement("div", { class: "rd-glossary-list", role: "list", "aria-label": "Glossary terms" });
  private addForm: { form: TermForm; draft: GlossaryDraft } | null = null;
  /** The entry being edited and its form, kept across the host's updates so an edit in progress survives them. */
  private editing: { id: string; form: TermForm } | null = null;
  private state: GlossaryState | undefined;

  constructor(private readonly host: Pick<HostBridge, "post" | "on">, store: GlossaryStore, private readonly goToPage: (page: number) => void) {
    this.actions = [this.addButton, this.regenerateButton, this.refineButton];
    attachHoverCard(this.addButton, () => ({ label: "Add term" }));
    attachHoverCard(this.regenerateButton, () => ({ label: "Regenerate", description: "Find the paper's terms again" }));
    attachHoverCard(this.refineButton, () => ({ label: this.refineButton.getAttribute("aria-label") ?? "Refine with AI" }));
    this.addButton.addEventListener("click", () => this.openAdd({ term: "", definition: "" }));
    this.regenerateButton.addEventListener("click", () => this.regenerate());
    this.refineButton.addEventListener("click", () => this.host.post({ command: "glossaryRefine" }));
    this.el.append(this.notice, this.status, this.addSlot, this.list);
    host.on("glossarySummary", (msg) => {
      const open = this.addForm;
      if (open && open.form.term.value.trim() === msg.term) { open.form.definition.value = msg.definition; }
    });
    store.subscribe((state) => { this.state = state; this.render(); });
    this.render();
  }

  onShow(): void { this.render(); }
  onHide(): void { /* forms keep their text while the tab is hidden */ }

  /** Opens the add form with `draft`; a read-only glossary shows its reason instead. */
  openAdd(draft: GlossaryDraft): void {
    if (this.state?.readOnlyReason) { this.render(); return; }
    const suggest = renderElement("button", { class: "ls-btn", type: "button", text: "Suggest definition" });
    const form = renderTermForm("Add term", { term: draft.term, definition: draft.definition }, (f) => {
      const symbol = f.symbol.value.trim();
      this.host.post({
        command: "glossaryAdd", term: f.term.value.trim(), definition: f.definition.value.trim(),
        ...(symbol ? { symbol } : {}), ...(draft.page !== undefined ? { page: draft.page } : {}), ...(draft.quote ? { quote: draft.quote } : {}),
      });
      this.closeAdd();
    }, () => this.closeAdd(), [suggest]);
    suggest.addEventListener("click", () => {
      const term = form.term.value.trim();
      if (term) { this.host.post({ command: "glossarySummarize", term }); } else { form.term.focus(); }
    });
    this.addForm = { form, draft };
    this.addSlot.replaceChildren(form.el);
    (draft.term ? form.definition : form.term).focus();
  }

  /** Shows the entry `termId` with its edit form open. */
  reveal(termId: string): void {
    const term = this.state?.terms.find((t) => t.id === termId);
    if (!term || this.state?.readOnlyReason) { return; }
    this.startEdit(term);
  }

  private closeAdd(): void {
    this.addForm = null;
    this.addSlot.replaceChildren();
  }

  private regenerate(): void { this.host.post({ command: "glossaryRegenerate" }); }

  private startEdit(term: GlossaryTerm): void {
    const form = renderTermForm(`Edit ${term.term}`, term, (f) => {
      const symbol = f.symbol.value.trim();
      this.host.post({ command: "glossaryEdit", termId: term.id, term: f.term.value.trim(), definition: f.definition.value.trim(), ...(symbol ? { symbol } : {}) });
      this.editing = null;
      this.render();
    }, () => { this.editing = null; this.render(); });
    this.editing = { id: term.id, form };
    this.render();
    form.el.scrollIntoView?.({ block: "nearest" });
    form.definition.focus();
  }

  private render(): void {
    const state = this.state;
    const readOnly = state?.readOnlyReason;
    const busy = state?.busy;
    this.notice.hidden = !readOnly;
    this.notice.textContent = readOnly ?? "";
    this.status.textContent = busy === "refining" ? "Refining with AI…" : busy === "generating" ? "Finding the paper's terms…" : "";
    for (const btn of this.actions) { btn.hidden = Boolean(readOnly); }
    this.refineButton.hidden = Boolean(readOnly) || !state?.aiAvailable;
    this.refineButton.disabled = busy !== undefined;
    this.refineButton.setAttribute("aria-label", busy === "refining" ? "Refining…" : "Refine with AI");
    this.regenerateButton.disabled = busy !== undefined;
    if (readOnly) { this.closeAdd(); this.editing = null; }
    const terms = orderGlossaryTerms(state?.terms ?? []);
    if (this.editing && !terms.some((t) => t.id === this.editing?.id)) { this.editing = null; }
    if (terms.length === 0) {
      this.list.replaceChildren(renderEmptyNotice({
        text: state ? "No terms yet" : "Loading the glossary…", icon: "book",
        ...(state && !readOnly ? { action: { label: "Regenerate", icon: "refresh" as const, onClick: () => this.regenerate() } } : {}),
      }));
      return;
    }
    this.list.replaceChildren(...terms.map((term) => (this.editing?.id === term.id ? this.editing.form.el : this.renderRow(term, !readOnly))));
  }

  private renderRow(term: GlossaryTerm, editable: boolean): HTMLElement {
    const title = renderElement("div", { class: "rd-glossary-row-title" }, renderElement("span", { class: "rd-glossary-term", text: term.term }));
    if (term.symbol) {
      const math = renderElement("span", { class: "rd-glossary-symbol" });
      title.append(math);
      void renderMathInto(math, term.symbol, false, loadCoreMath).catch(() => { math.textContent = term.symbol ?? ""; });
    }
    title.append(renderElement("span", { class: "rd-glossary-badge", text: ORIGIN_LABEL[term.origin ?? "user"] }));
    const meta = renderElement("div", { class: "rd-glossary-row-meta" });
    const page = term.anchor?.page;
    if (page !== undefined) {
      const link = renderElement("button", { class: "rd-glossary-page", type: "button", text: `p. ${page}`, "aria-label": `Go to page ${page}` });
      link.addEventListener("click", () => this.goToPage(page));
      meta.append(link);
    }
    if (editable) {
      const edit = renderElement("button", { class: "rd-glossary-action", type: "button", text: "Edit", "aria-label": `Edit ${term.term}` });
      edit.addEventListener("click", () => this.startEdit(term));
      const hide = renderElement("button", { class: "rd-glossary-action", type: "button", text: "Hide", "aria-label": `Hide ${term.term}` });
      hide.addEventListener("click", () => this.host.post({ command: "glossaryHide", termId: term.id }));
      meta.append(edit, hide);
    }
    const definition = renderElement("p", { class: "rd-glossary-definition", text: term.definition || "No definition yet" });
    if (!term.definition) { definition.classList.add("is-empty"); }
    return renderElement("div", { class: "rd-glossary-row", role: "listitem", "data-term-id": term.id }, title, definition, meta);
  }
}
