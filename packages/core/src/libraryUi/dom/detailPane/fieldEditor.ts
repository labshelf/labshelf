/**
 * The Details tab's editable record: the Publication, Identifiers and Other groups with one row per field (empty ones
 * show "—"), and the inline editor that turns a value into a field. A click on a value (Enter or Space on a focused one)
 * edits it; link values (DOI, URL) stay links and are edited with their pencil button. Enter saves (Shift+Enter is a new
 * line in a text box), Escape cancels, leaving the field saves. An empty value removes the field.
 */
import { extractDoi, normalizeDoiCandidate } from "../../../import/identifiers/index.js";
import { applyPaperFieldsPatch, checkCiteKey, isPaperFieldsChange, type PaperFieldsPatch } from "../../../library/index.js";
import type { PaperRecord } from "../../../model/index.js";
import { DESCRIPTION_MAX_LENGTH, deriveSourceKind } from "../../../sources/index.js";
import { escapeHtml } from "../../../ui/index.js";
import { showDialog } from "../../../ui/dom/index.js";
import type { HostToUi } from "../../protocol/index.js";
import { copyBtn, renderField, renderIconButton, renderSection, type FieldEdit, type PaneState, type PaperView } from "./paneState.js";

type Kind = "text" | "long" | "lines" | "comma" | "year" | "doi" | "url" | "citeKey";

interface FieldDef {
  key: keyof PaperFieldsPatch;
  label: string;
  kind: Kind;
}

const F = (key: keyof PaperFieldsPatch, label: string, kind: Kind = "text"): FieldDef => ({ key, label, kind });

const PUBLICATION_FIELDS: readonly FieldDef[] = [
  F("title", "Title", "long"), F("authors", "Authors", "lines"), F("journal", "Publication"), F("publisher", "Publisher"),
  F("year", "Year", "year"), F("volume", "Volume"), F("issue", "Issue"), F("pages", "Pages"),
];
const IDENTIFIER_FIELDS: readonly FieldDef[] = [F("doi", "DOI", "doi"), F("url", "URL", "url"), F("issn", "ISSN"), F("citeKey", "Cite key", "citeKey")];
const OTHER_FIELDS: readonly FieldDef[] = [F("language", "Language"), F("keywords", "Keywords", "comma")];
// A book has an edition and an ISBN but no volume, issue, pages or ISSN; the other kinds of source have an address, and their own section says the rest.
const ADDRESS = F("url", "Address", "url");
const BOOK_PUBLICATION: readonly FieldDef[] = [F("title", "Title", "long"), F("authors", "Authors", "lines"), F("publisher", "Publisher"), F("edition", "Edition"), F("year", "Year", "year")];
const BOOK_IDENTIFIERS: readonly FieldDef[] = [F("doi", "DOI", "doi"), F("isbn", "ISBN"), ADDRESS, F("citeKey", "Cite key", "citeKey")];
const SOURCE_PUBLICATION: readonly FieldDef[] = [F("title", "Title", "long"), F("authors", "Authors", "lines"), F("year", "Year", "year")];
const SOURCE_IDENTIFIERS: readonly FieldDef[] = [ADDRESS, F("citeKey", "Cite key", "citeKey")];
const SUMMARY = F("summary", "Abstract", "long");
const DESCRIPTION = F("description", "Description", "long");
const ALL = [...PUBLICATION_FIELDS, ...IDENTIFIER_FIELDS, ...OTHER_FIELDS, ...BOOK_PUBLICATION, ...BOOK_IDENTIFIERS, SUMMARY, DESCRIPTION];

/** The pane may edit fields: the host can write them and the pane is not read-only. */
export function canEditFields(pane: PaneState): boolean {
  return !pane.ctx.readOnly && !!pane.ctx.caps.editFields;
}

// The value as the editor starts it: authors one per line, keywords separated by commas.
function draftOf(p: PaperRecord, key: keyof PaperFieldsPatch): string {
  const value = (p as unknown as Record<string, unknown>)[key];
  if (Array.isArray(value)) return value.join(key === "authors" ? "\n" : ", ");
  return value === undefined || value === null ? "" : String(value);
}

function linkLine(href: string, text: string, cls: string, label: string, copy: string): string {
  return `<a class="link-btn ${cls}" href="${escapeHtml(href)}" target="_blank" rel="noopener" title="${escapeHtml(href)}">${escapeHtml(text)}</a>${copyBtn(copy, label)}`;
}

// The value as the row shows it; empty when the field is not set.
function displayHtml(p: PaperRecord, f: FieldDef): string {
  if (f.kind === "doi") return p.doi ? linkLine(`https://doi.org/${p.doi}`, p.doi, "mono", "DOI", p.doi) : "";
  if (f.kind === "url") return p.url && !/^https?:\/\//i.test(p.url) ? escapeHtml(p.url) : p.url ? linkLine(p.url, p.url.replace(/^https?:\/\/(www\.)?/, ""), "url", "URL", p.url) : "";
  if (f.kind === "citeKey") return `<span class="mono">${escapeHtml(p.citeKey)}</span>${copyBtn(p.citeKey, "cite key")}`;
  if (f.kind === "lines") return (p.authors ?? []).map((a) => `<span class="kv-author">${escapeHtml(a)}</span>`).join("");
  const text = draftOf(p, f.key);
  return text ? escapeHtml(text) : "";
}

function editorHtml(edit: FieldEdit, f: FieldDef): string {
  const attrs = `class="field-input mini-input" data-field="${f.key}" aria-label="${escapeHtml(f.label)}" spellcheck="${f.kind === "long"}"`;
  const multi = f.kind === "long" || f.kind === "lines";
  const field = multi
    ? `<textarea ${attrs}${f.key === "description" ? ` maxlength="${DESCRIPTION_MAX_LENGTH}"` : ""} rows="${f.key === "summary" ? 8 : 3}">${escapeHtml(edit.draft)}</textarea>`
    : `<input ${attrs} value="${escapeHtml(edit.draft)}"${f.kind === "year" ? ` inputmode="numeric"` : ""}/>`;
  const hint = f.kind === "lines" ? "One author per line" : f.kind === "comma" ? "Separate keywords with commas" : "";
  return field + (edit.error ? `<div class="field-error" role="alert">${escapeHtml(edit.error)}</div>`
    : hint ? `<div class="field-hint muted-text">${hint}</div>` : "");
}

const EMPTY = `<span class="kv-empty">—</span>`;

/** One field as a label and its value, an editor while it is being edited. */
function renderFieldRow(pane: PaneState, p: PaperRecord, f: FieldDef): string {
  if (pane.edit?.key === f.key) return renderField(f.label, editorHtml(pane.edit, f));
  const shown = displayHtml(p, f);
  if (!canEditFields(pane)) return renderField(f.label, shown ? `<span class="kv-line">${shown}</span>` : EMPTY);
  const link = (f.kind === "doi" || f.kind === "url") && shown;
  if (link) {
    const pencil = renderIconButton("editField", "edit", `Edit ${f.label}`, ` data-field="${f.key}"`);
    return renderField(f.label, `<span class="kv-line">${shown}${pencil}</span>`);
  }
  return `<div class="kv-label">${escapeHtml(f.label)}</div>` +
    `<div class="kv-value kv-editable" data-action="editField" data-field="${f.key}" role="button" tabindex="0" title="Edit ${escapeHtml(f.label)}">` +
    `<span class="kv-line">${shown || EMPTY}</span></div>`;
}

/**
 * The record's groups, each its own folding section; `extra` closes the Other group (the text layer line).
 * Only the fields that make sense for the item's kind are shown; a value in another field stays in the record, untouched by edits here.
 */
export function renderRecordSectionsHtml(pane: PaneState, v: PaperView, extra: string): string {
  const grid = (fields: readonly FieldDef[], more = ""): string => `<div class="kv-grid">${fields.map((f) => renderFieldRow(pane, v.p, f)).join("")}${more}</div>`;
  const kind = deriveSourceKind(v.p);
  if (kind === "paper") {
    return renderSection("infoPublication", "Publication", grid(PUBLICATION_FIELDS), pane.collapsed) +
      renderSection("infoIds", "Identifiers", grid(IDENTIFIER_FIELDS), pane.collapsed) +
      renderSection("infoOther", "Other", grid(OTHER_FIELDS, extra), pane.collapsed);
  }
  const book = kind === "book";
  return renderSection("infoPublication", book ? "Publication" : "Source", grid(book ? BOOK_PUBLICATION : SOURCE_PUBLICATION), pane.collapsed) +
    renderSection("infoIds", "Identifiers", grid(book ? BOOK_IDENTIFIERS : SOURCE_IDENTIFIERS), pane.collapsed) +
    (extra ? renderSection("infoOther", "Other", grid([], extra), pane.collapsed) : "");
}

/** The abstract or the description while it is edited, or undefined when it is not. */
export function renderFieldEditorHtml(pane: PaneState, key: "summary" | "description"): string | undefined {
  return pane.edit?.key === key ? editorHtml(pane.edit, key === "summary" ? SUMMARY : DESCRIPTION) : undefined;
}

type FieldParse = { patch: PaperFieldsPatch } | { error: string };

const list = (text: string, sep: RegExp): string[] | null => {
  const items = text.split(sep).map((x) => x.trim()).filter(Boolean);
  return items.length ? items : null;
};

/**
 * Reads what was typed into the field `key` of `p`; `papers` is the library, for the cite key's uniqueness.
 * @returns the patch to save (empty values remove the field), or why the value cannot be saved
 */
function parseFieldInput(key: keyof PaperFieldsPatch, raw: string, p: PaperRecord, papers: readonly PaperRecord[]): FieldParse {
  const text = raw.trim();
  const kind = ALL.find((f) => f.key === key)?.kind ?? "text";
  switch (kind) {
    case "lines": return { patch: { [key]: list(raw, /\n/) } };
    case "comma": return { patch: { [key]: list(raw, /[,;\n]/) } };
    case "year": {
      if (!text) return { patch: { year: null } };
      return /^-?\d{1,4}$/.test(text) ? { patch: { year: Number(text) } } : { error: "Enter a year such as 2017." };
    }
    case "doi": {
      if (!text) return { patch: { doi: null } };
      const doi = extractDoi(text) ?? normalizeDoiCandidate(text);
      return doi ? { patch: { doi } } : { error: "This is not a DOI. A DOI looks like 10.1000/xyz123." };
    }
    case "citeKey": {
      const problem = text === p.citeKey ? undefined : checkCiteKey(text, p.id, papers);
      return problem ? { error: problem } : { patch: { citeKey: text } };
    }
    default:
      if (key === "title" && !text) return { error: "The title cannot be empty." };
      return { patch: { [key]: key === "summary" ? raw.trim() || null : text || null } };
  }
}

/** Opens the editor of field `key` on the shown paper. */
export function startFieldEdit(pane: PaneState, p: PaperRecord, key: string): void {
  const f = ALL.find((x) => x.key === key);
  if (!f || !canEditFields(pane)) return;
  pane.edit = { key: f.key, draft: draftOf(p, f.key), error: null, busy: false };
}

/** Closes the editor without saving. */
export function cancelFieldEdit(pane: PaneState): void {
  pane.edit = null;
}

type CiteKeyCounts = Extract<HostToUi, { type: "citeKeyUses" }>;

// One pending `paper.citeKeyUses` per paper; the host's `citeKeyUses` reply settles it.
const pendingUses = new Map<string, (uses: CiteKeyCounts | null) => void>();
const USES_TIMEOUT_MS = 15_000;

/** Settles the cite key count the pane is waiting for; called with the host's `citeKeyUses` reply. */
export function receiveCiteKeyUses(m: CiteKeyCounts): void {
  const settle = pendingUses.get(m.id);
  pendingUses.delete(m.id);
  settle?.(m);
}

// The uses of the paper's key, or null when the host does not answer in time.
function askCiteKeyUses(pane: PaneState, id: string): Promise<CiteKeyCounts | null> {
  pendingUses.get(id)?.(null);
  return new Promise((resolve) => {
    const settle = (uses: CiteKeyCounts | null): void => { clearTimeout(timer); resolve(uses); };
    const timer = setTimeout(() => { if (pendingUses.get(id) === settle) { pendingUses.delete(id); resolve(null); } }, USES_TIMEOUT_MS);
    pendingUses.set(id, settle);
    pane.ctx.transport.post({ type: "paper.citeKeyUses", id });
  });
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

function usesText(uses: CiteKeyCounts): string {
  return [
    ...uses.citations ? [`${plural(uses.citations, "citation")} in ${plural(uses.files, "file")}`] : [],
    ...uses.notes ? [plural(uses.notes, "note")] : [],
  ].join(" and ");
}

/**
 * Asks what a new cite key does to the citations and links that use the old one. A key nothing uses (or a case-only
 * change) saves at once without updating anything.
 * @returns whether to update the references, or undefined when the user cancels
 */
async function chooseCiteKeyUpdate(pane: PaneState, p: PaperRecord, to: string): Promise<boolean | undefined> {
  if (p.citeKey.toLowerCase() === to.toLowerCase()) return false;
  const uses = await askCiteKeyUses(pane, p.id);
  if (uses && uses.citations + uses.notes === 0) return false;
  const what = uses ? `${usesText(uses)} use` : "Citations and labshelf: links may use";
  const choice = await showDialog({
    title: "Change the cite key?",
    message: `${what} "${p.citeKey}". Update them to "${to}"? The source's folder keeps its name.`,
    buttons: [{ id: "rename", label: "Only rename the key" }, { id: "update", label: "Update all", primary: true }],
  });
  return choice === undefined ? undefined : choice === "update";
}

/**
 * Saves the field being edited: an invalid value stays in the editor with its error, an unchanged one closes it, and a
 * valid one is shown at once and sent to the host as `paper.setFields`.
 */
export async function commitFieldEdit(pane: PaneState, rerender: () => void): Promise<void> {
  const edit = pane.edit;
  const id = [...pane.ctx.store.get().selected][0];
  const state = pane.ctx.store.get();
  const p = state.papers.find((q) => q.id === id);
  if (!edit || edit.busy || !p) return;
  const result = parseFieldInput(edit.key, edit.draft, p, state.papers);
  if ("error" in result) { edit.error = result.error; rerender(); return; }
  if (!isPaperFieldsChange(p, result.patch)) { pane.edit = null; rerender(); return; }
  let updateReferences: boolean | undefined;
  if (result.patch.citeKey !== undefined && result.patch.citeKey !== null) {
    edit.busy = true;
    updateReferences = await chooseCiteKeyUpdate(pane, p, result.patch.citeKey);
    edit.busy = false;
    if (pane.edit !== edit) return;
    if (updateReferences === undefined) { rerender(); return; }
  }
  pane.edit = null;
  const papers = pane.ctx.store.get().papers.map((q) => (q.id === p.id ? applyPaperFieldsPatch(q, result.patch) : q));
  pane.ctx.store.set({ papers });
  pane.ctx.transport.post({ type: "paper.setFields", id: p.id, fields: result.patch, ...(updateReferences ? { updateReferences } : {}) });
  rerender();
}
