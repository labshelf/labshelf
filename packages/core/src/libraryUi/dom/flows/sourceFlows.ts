/**
 * The flows of sources of other kinds than papers: the add forms with their progress, Cancel and failures, a new version of a
 * repo, the checks of repos and datasets, and opening an item by its kind.
 */
import { describeSourceError, deriveSourceKind } from "../../../sources/index.js";
import { mountFormDialog, openProgressDialog, renderElement, renderIcon, showToast } from "../../../ui/dom/index.js";
import type { AddableSourceKind, HostToUi, SourceAddResult } from "../../protocol/index.js";
import { deriveOpenBlocker } from "../../sourceModel.js";
import type { UiContext } from "../uiContext.js";
import { showPaper } from "./paperFlows.js";
import { SOURCE_FORMS, checkSourceForm, type SourceField } from "./sourceForms.js";

// ---- Requests the host answers by id

// One entry per running add; the host's `source.addResult` settles it, and a cancelled one is forgotten.
const running = new Map<string, (result: SourceAddResult) => void>();
let requests = 0;

function startRequest(settle: (result: SourceAddResult) => void): string {
  const id = `source-${Date.now().toString(36)}-${++requests}`;
  running.set(id, (result) => { running.delete(id); settle(result); });
  return id;
}

function cancelRequest(ctx: UiContext, id: string): void {
  if (running.delete(id)) ctx.transport.post({ type: "source.cancel", requestId: id });
}

type SourceReply = Extract<HostToUi, { type: "source.addResult" | "source.updateResult" | "source.verifyResult" }>;

/** Takes in the host's answer to an add or a check. */
export function onSourceReply(ctx: UiContext, m: SourceReply): void {
  if (m.type === "source.addResult") running.get(m.requestId)?.(m.result);
  else if (m.type === "source.updateResult") ctx.store.setSourceCheck(m.id, { update: m.result });
  else ctx.store.setSourceCheck(m.id, { verify: m.result });
}

const LISTED_WITHIN_MS = 15_000;

// The host may answer before its next snapshot lists the new item.
function showWhenListed(ctx: UiContext, id: string): void {
  const isListed = (): boolean => ctx.store.get().papers.some((p) => p.id === id);
  if (isListed()) { showPaper(ctx, id); return; }
  let stop = (): void => undefined;
  const timer = setTimeout(() => stop(), LISTED_WITHIN_MS);
  stop = ctx.store.select((s) => s.papers, () => {
    if (!isListed()) return;
    clearTimeout(timer);
    // After the store has told its other listeners about the snapshot.
    queueMicrotask(() => { stop(); showPaper(ctx, id); });
  });
}

/** Tells how an add that wrote something, or found the item, ended, and selects the item. */
function showAdded(ctx: UiContext, result: Extract<SourceAddResult, { status: "added" | "duplicate" }>): void {
  if (result.status === "added") {
    showToast([`Added "${result.title}"`, ...result.notices].map((s) => s.replace(/\.$/, "")).join(". "), "ok");
    showWhenListed(ctx, result.id);
    return;
  }
  const trashed = ctx.store.get().trashed.find((p) => p.id === result.id);
  if (trashed) { showToast(`"${trashed.title}" is in the Trash. Restore it from there.`, "info"); return; }
  showToast("Already in your sources", "info");
  showWhenListed(ctx, result.id);
}

// ---- Add form

interface FormRow { field: SourceField; control: HTMLInputElement | HTMLSelectElement; error: HTMLElement; element: HTMLElement }

function buildRow(kind: AddableSourceKind, field: SourceField): FormRow {
  const id = `ls-source-${kind}-${field.key}`;
  const control = field.options
    ? renderElement("select", { id, class: "ls-input" }, ...field.options.map((o) => renderElement("option", { value: o.value, text: o.label })))
    : renderElement("input", { id, class: "ls-input", type: "text", autocomplete: "off", spellcheck: String(field.key === "description"), ...(field.type === "url" ? { inputmode: "url" } : {}), ...(field.placeholder ? { placeholder: field.placeholder } : {}) });
  const error = renderElement("div", { class: "ls-source-error", id: `${id}-error`, hidden: true });
  control.setAttribute("aria-describedby", error.id);
  const element = renderElement("div", { class: "ls-source-field" }, renderElement("label", { for: id, text: field.label }), control,
    ...(field.hint ? [renderElement("div", { class: "ls-source-hint", text: field.hint })] : []), error);
  return { field, control, error, element };
}

function paintErrors(rows: readonly FormRow[], errors: Readonly<Record<string, string>>): void {
  for (const { field, control, error } of rows) {
    const text = errors[field.key] ?? "";
    error.textContent = text;
    error.hidden = text === "";
    control.setAttribute("aria-invalid", String(text !== ""));
  }
  rows.find(({ field }) => errors[field.key])?.control.focus();
}

/** Opens the add form of `kind`; a failure keeps it open with what was typed, and Cancel stops a running add. */
export function askAddSource(ctx: UiContext, kind: AddableSourceKind): void {
  const spec = SOURCE_FORMS[kind];
  const folder = ctx.store.get().folder;
  const rows = spec.fields.map((field) => buildRow(kind, field));
  const status = renderElement("div", { class: "ls-source-status", role: "status", "aria-live": "polite", hidden: true });
  const failure = renderElement("div", { class: "ls-source-error", role: "alert", hidden: true });
  const form = renderElement("form", { class: "ls-dialog ls-source-form", role: "dialog", "aria-modal": "true", "aria-label": spec.title, novalidate: true },
    renderElement("h2", { text: spec.title }), ...rows.map((row) => row.element), failure, status);
  let requestId: string | null = null;
  const close = mountFormDialog(form, {
    submitLabel: spec.submit,
    unsubscribe: () => { if (requestId !== null) { cancelRequest(ctx, requestId); requestId = null; } },
  });
  const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const setBusy = (busy: boolean): void => {
    for (const { control } of rows) control.disabled = busy;
    submit.disabled = busy;
    status.hidden = !busy;
    status.innerHTML = busy ? `<span class="spin">${renderIcon("loader")}</span>` : "";
    if (busy) status.append(spec.busy);
  };
  const settle = (result: SourceAddResult): void => {
    requestId = null;
    if (result.status === "added" || result.status === "duplicate") { close(); showAdded(ctx, result); return; }
    setBusy(false);
    if (result.status === "failed") { failure.textContent = describeSourceError(result.code, result.error); failure.hidden = false; }
    submit.focus();
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (requestId !== null) return;
    const values = Object.fromEntries(rows.map(({ field, control }) => [field.key, control.value.trim()]));
    const errors = checkSourceForm(kind, values);
    paintErrors(rows, errors);
    failure.hidden = true;
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    requestId = startRequest(settle);
    ctx.transport.post({ type: "source.add", requestId, folder, form: spec.build(values) });
  });
  rows[0]?.control.focus();
}

// ---- Repos and datasets

/** Adds the repo's current commit as an item of its own, with a progress dialog that can cancel it. */
export function addSourceVersion(ctx: UiContext, id: string): void {
  const dialog = openProgressDialog({ title: "Add new version", message: SOURCE_FORMS.repo.busy, cancellable: true });
  const requestId = startRequest((result) => {
    dialog.close();
    if (result.status === "cancelled") return;
    if (result.status === "failed") { showToast(`Could not add the new version. ${describeSourceError(result.code, result.error)}`, "error"); return; }
    if (result.status === "added") ctx.store.clearSourceUpdate(id);
    showAdded(ctx, result);
  });
  dialog.signal.addEventListener("abort", () => cancelRequest(ctx, requestId), { once: true });
  ctx.transport.post({ type: "source.addVersion", requestId, id });
}

export function checkSourceUpdate(ctx: UiContext, id: string): void {
  if (ctx.store.get().sourceChecks[id]?.update === "busy") return;
  ctx.store.setSourceCheck(id, { update: "busy" });
  ctx.transport.post({ type: "source.checkUpdate", id });
}

export function verifySource(ctx: UiContext, id: string): void {
  if (ctx.store.get().sourceChecks[id]?.verify === "busy") return;
  ctx.store.setSourceCheck(id, { verify: "busy" });
  ctx.transport.post({ type: "source.verify", id });
}

// ---- Open by kind

/**
 * Opens an item the way its kind is read: a paper, or a book with a PDF, in the reader; anything else through the host's
 * `source.open`, `file` naming one file of a repo or dataset. Says why when this app cannot open it.
 */
export function openItem(ctx: UiContext, id: string, options: { page?: number | undefined; file?: string | undefined } = {}): void {
  const s = ctx.store.get();
  const item = [...s.papers, ...s.trashed].find((p) => p.id === id);
  const kind = item ? deriveSourceKind(item) : "paper";
  if (kind === "paper" || (kind === "book" && item && s.pdfDirs.has(item.path))) {
    ctx.transport.post(options.page ? { type: "paper.open", id, page: options.page } : { type: "paper.open", id });
    return;
  }
  const blocker = item ? deriveOpenBlocker(item, ctx.caps) : null;
  if (blocker) { showToast(blocker, "info"); return; }
  ctx.transport.post(options.file === undefined ? { type: "source.open", id } : { type: "source.open", id, file: options.file });
}
