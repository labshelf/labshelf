/**
 * Renders the detail pane for the selected paper (head, tabs) or a multi-selection, rebuilt from the store on every
 * change. Scroll, focus and caret survive a rebuild, and nothing is rebuilt under a button being pressed.
 */
import type { UiContext } from "../uiContext.js";
import { openItem } from "../flows/index.js";
import { runDetailsAction } from "./detailPaneActions.js";
import {
  onTagInput, onTagKeydown, renderPaperHeadHtml, renderCitationMenuButton, renderMoreMenuButton, renderSelectionBanner, renderReadingStatusMenuButton, renderTagRowHtml,
} from "./detailHeader.js";
import { derivePaperView, type PaneState } from "./paneState.js";
import { fillAttachmentRows, type AttachmentRows } from "./attachments.js";
import { cancelFieldEdit, commitFieldEdit, startFieldEdit } from "./fieldEditor.js";
import { typesetAbstractMath } from "./abstractMath.js";
import {
  renderAnnotationListHtml, renderAnnotationsTabHtml, renderDetailsTabHtml, renderPaperTabBarHtml, renderRelatedTabHtml, renderUsedInTabHtml, renderPaperLine,
} from "./detailTabs.js";
import type { PaperRecord } from "../../../model/index.js";
import { listPlacePapers } from "../../store/index.js";
import { escapeHtml, renderIcon } from "../../../ui/index.js";

/** The tags every paper in the selection has, in the first paper's order. */
function commonTags(papers: readonly PaperRecord[]): string[] {
  const [first, ...rest] = papers;
  return (first?.tags ?? []).filter((t) => rest.every((p) => (p.tags ?? []).some((x) => x.toLowerCase() === t.toLowerCase())));
}

function selectedPapers(pane: PaneState, ids: readonly string[]): PaperRecord[] {
  const byId = new Map(listPlacePapers(pane.ctx.store.get()).map((p) => [p.id, p]));
  return ids.map((id) => byId.get(id)).filter((p): p is PaperRecord => !!p);
}

function multiDetailHtml(pane: PaneState, ids: string[]): string {
  const papers = selectedPapers(pane, ids);
  const status = papers.every((p) => p.status === papers[0]?.status) ? papers[0]?.status ?? null : null;
  return `<div class="detail-head">` +
    `<div class="detail-title">${escapeHtml(String(ids.length))} sources selected</div>` +
    `<div class="detail-byline muted-text">Drag them onto a subfolder chip or a path segment, or use the actions below.</div>` +
    `<div class="detail-toolbar"><button class="ls-btn ls-button-soft" type="button" data-action="move">${renderIcon("folder-move")}<span>Move to…</span></button>` +
      renderCitationMenuButton() + `<span class="tb-spacer"></span>${renderMoreMenuButton()}</div>` +
    `<div class="detail-status-row">${renderReadingStatusMenuButton(status)}${renderTagRowHtml(pane.ctx, commonTags(papers), pane.tagEditing)}</div>` + (pane.ctx.caps.textLayer ? renderSelectionBanner(pane.ctx, ids) : "") +
  `</div>` +
  `<div class="sel-list">${papers.map((p) => renderPaperLine(p, "selectOnly", "Show only this source")).join("")}</div>`;
}

function singleHtml(pane: PaneState, id: string): string {
  pane.ctx.data.ensureDetails(id);
  const tab = pane.tab;
  if (tab === "related") pane.ctx.data.ensureSimilar(id);
  if (tab === "details") pane.ctx.data.ensureFiles(id);
  const v = derivePaperView(pane.ctx, id);
  if (!v) return "";
  const body = tab === "annotations" ? renderAnnotationsTabHtml(pane, v)
    : tab === "usedIn" ? renderUsedInTabHtml(pane, v)
    : tab === "related" ? renderRelatedTabHtml(pane, v)
    : renderDetailsTabHtml(pane, v);
  return renderPaperHeadHtml(pane, v) + renderPaperTabBarHtml(pane, v) + `<div class="tab-body">${body}</div>`;
}

interface Pane extends PaneState {
  pointerDown: boolean;
  /** The Attachments rows of the last render, put back when the files did not change. */
  fileRows: AttachmentRows | null;
}

function render(pane: Pane): void {
  const ids = [...pane.ctx.store.get().selected];
  const key = [...ids].sort().join("|");
  const active = document.activeElement as HTMLInputElement | null;
  const inPane = !!active && pane.el.contains(active);
  if (key === pane.key && pane.pointerDown) { pane.stale = true; return; }
  if (key !== pane.key) {
    Object.assign(pane, { key, abstractOpen: false, authorsOpen: false, usesOpen: new Set(), annFilter: "", annColor: null, tagEditing: false, edit: null });
    pane.el.scrollTop = 0;
  }
  pane.stale = false;
  const keep = inPane && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")
    ? { cls: active.classList[0]!, start: active.selectionStart, end: active.selectionEnd } : null;
  const scroll = pane.el.scrollTop;
  pane.el.innerHTML = ids.length === 0 ? "" : ids.length > 1 ? multiDetailHtml(pane, ids) : singleHtml(pane, ids[0]!);
  // Before the scroll and focus come back, so a short note being typed in a file row keeps its field.
  pane.fileRows = fillAttachmentRows(pane, pane.fileRows);
  void typesetAbstractMath(pane.el);
  pane.el.scrollTop = scroll;
  if (!keep) {
    if (pane.tagEditing) pane.el.querySelector<HTMLInputElement>(".tag-input")?.focus();
    else if (pane.edit && !pane.edit.busy) focusFieldInput(pane);
    return;
  }
  const field = pane.el.querySelector<HTMLInputElement>(`.${keep.cls}`);
  field?.focus();
  if (field && keep.start !== null) field.setSelectionRange(keep.start, keep.end);
}

// A field that just opened takes the focus with its caret at the end.
function focusFieldInput(pane: Pane): void {
  const field = pane.el.querySelector<HTMLInputElement | HTMLTextAreaElement>(".field-input");
  if (!field || document.activeElement === field) return;
  field.focus();
  field.setSelectionRange(field.value.length, field.value.length);
}

function editField(pane: Pane, key: string): void {
  const id = [...pane.ctx.store.get().selected][0];
  const p = pane.ctx.store.get().papers.find((q) => q.id === id);
  // The field being left is saved first; it stays open when its value cannot be saved or a confirmation is up.
  if (pane.edit && pane.edit.key !== key) void commitFieldEdit(pane, () => {});
  if (p && !pane.edit) startFieldEdit(pane, p, key);
  render(pane);
}

function saveField(pane: Pane): void {
  void commitFieldEdit(pane, () => render(pane));
}

// Leaving a field saves it, unless a rebuild only moved the focus to its replacement.
function leaveField(pane: Pane): void {
  setTimeout(() => {
    if (!pane.edit || pane.edit.busy || document.activeElement?.classList.contains("field-input")) return;
    saveField(pane);
  }, 0);
}

function onFieldKey(pane: Pane, e: KeyboardEvent, t: HTMLInputElement | HTMLTextAreaElement): void {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    cancelFieldEdit(pane);
    render(pane);
  } else if (e.key === "Enter" && !(t.tagName === "TEXTAREA" && e.shiftKey)) {
    e.preventDefault();
    if (pane.edit) pane.edit.draft = t.value;
    saveField(pane);
  }
}

function toggleSection(pane: Pane, head: HTMLElement): void {
  const sec = head.dataset["sec"]!;
  const closed = !pane.collapsed[sec];
  pane.collapsed = { ...pane.collapsed, [sec]: closed };
  pane.ctx.prefs.save({ secCollapsed: pane.collapsed });
  head.classList.toggle("collapsed", closed);
  head.setAttribute("aria-expanded", String(!closed));
  pane.el.querySelector(`[data-sec-body="${sec}"]`)?.classList.toggle("hidden", closed);
}

function onClick(pane: Pane, e: MouseEvent): void {
  const target = e.target as HTMLElement;
  const el = target.closest<HTMLElement>("[data-action]");
  if (el && !(el as HTMLButtonElement).disabled && pane.ctx.store.get().selected.size > 0) {
    // Links keep their own navigation; everything else is ours.
    if (el.tagName !== "A") e.preventDefault();
    e.stopPropagation();
    if (el.dataset["action"] === "editField") { editField(pane, el.dataset["field"] ?? ""); return; }
    runDetailsAction(pane, el, () => render(pane));
    if (el.dataset["action"] === "tab") {
      // Deep in a long tab, switching lands at the top of the new one, under the sticky tab bar.
      const bar = pane.el.querySelector<HTMLElement>(".detail-tabs");
      if (bar) pane.el.scrollTop = Math.min(pane.el.scrollTop, bar.offsetTop);
    }
    return;
  }
  const head = target.closest<HTMLElement>(".sec-head");
  if (head) toggleSection(pane, head);
}

function onKey(pane: Pane, e: KeyboardEvent): void {
  const t = e.target as HTMLElement;
  const ids = [...pane.ctx.store.get().selected];
  if (t.classList.contains("sec-head") && (e.key === "Enter" || e.key === " ")) { toggleSection(pane, t); e.preventDefault(); return; }
  if (t.classList.contains("field-input")) { onFieldKey(pane, e, t as HTMLInputElement); return; }
  if (t.dataset["action"] === "editField" && t.tagName !== "BUTTON" && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    editField(pane, t.dataset["field"] ?? "");
    return;
  }
  if (t.classList.contains("tag-input")) {
    const tags = ids.length === 1 ? selectedPapers(pane, ids)[0]?.tags ?? [] : commonTags(selectedPapers(pane, ids));
    if (e.key === "Escape") pane.tagEditing = false;
    onTagKeydown(pane.ctx, e, t as HTMLInputElement, ids, tags);
    if (!pane.tagEditing) render(pane);
  } else if (t.classList.contains("ann-filter") && e.key === "Escape") {
    (t as HTMLInputElement).value = "";
    onAnnFilter(pane, "");
    pane.ctx.focusList();
    e.preventDefault();
  }
}

// The filter narrows the list in place, so the field keeps its focus and caret.
function onAnnFilter(pane: Pane, value: string): void {
  pane.annFilter = value;
  const details = pane.ctx.store.get().details[[...pane.ctx.store.get().selected][0] ?? ""];
  const list = pane.el.querySelector(".ann-list");
  if (list && details) list.innerHTML = renderAnnotationListHtml(pane, details.annotations);
}

function onInput(pane: Pane, e: Event): void {
  const t = e.target as HTMLInputElement;
  const ids = [...pane.ctx.store.get().selected];
  if (t.classList.contains("field-input") && pane.edit) { pane.edit.draft = t.value; return; }
  if (t.classList.contains("ann-filter")) onAnnFilter(pane, t.value);
  else if (t.classList.contains("tag-input")) onTagInput(pane.ctx, t, ids);
}

// Leaving the tag field closes it, unless a rebuild only moved the focus to its replacement or its tag menu took the focus.
function closeTagField(pane: Pane): void {
  setTimeout(() => {
    if (!pane.tagEditing || document.activeElement?.classList.contains("tag-input") || document.querySelector(".ls-menu")) return;
    pane.tagEditing = false;
    render(pane);
  }, 0);
}

// A rebuild skipped while a button was pressed runs once it is released; after the click, so replacing the pressed
// button cannot swallow it.
function wirePointer(pane: Pane): () => void {
  const catchUp = (): void => { if (pane.stale && !pane.pointerDown) render(pane); };
  const onUp = (): void => {
    if (!pane.pointerDown) return;
    pane.pointerDown = false;
    setTimeout(catchUp, 0);
  };
  pane.el.addEventListener("mousedown", (e) => {
    pane.pointerDown = true;
    if ((e.target as HTMLElement).closest(".tag-pick")) e.preventDefault();
  }, true);
  pane.el.addEventListener("focusout", (e) => {
    if ((e.target as HTMLElement).classList.contains("tag-input")) closeTagField(pane);
    if ((e.target as HTMLElement).classList.contains("field-input")) leaveField(pane);
  });
  document.addEventListener("mouseup", onUp, true);
  return () => document.removeEventListener("mouseup", onUp, true);
}

/** Mounts the detail pane and returns the function that unmounts it. */
export function mountDetailPane(ctx: UiContext, container: HTMLElement): () => void {
  const saved = ctx.prefs.load();
  const pane: Pane = {
    ctx, el: container, tab: saved.detailTab, collapsed: saved.secCollapsed,
    abstractOpen: false, authorsOpen: false, usesOpen: new Set(), annFilter: "", annColor: null, tagEditing: false, edit: null, key: "\u0000", stale: false, pointerDown: false, fileRows: null,
  };
  container.addEventListener("click", (e) => onClick(pane, e));
  container.addEventListener("dblclick", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".rel-row[data-id]");
    if (row && !(e.target as HTMLElement).closest(".ls-icon-btn")) openItem(ctx, row.dataset["id"]!);
  });
  container.addEventListener("keydown", (e) => onKey(pane, e));
  container.addEventListener("input", (e) => onInput(pane, e));
  const offPointer = wirePointer(pane);
  const off = ctx.store.select(
    (s) => ({ selected: s.selected, papers: s.papers, trashed: s.trashed, place: s.place, stats: s.stats, details: s.details, similar: s.similar, jobs: s.jobs, folder: s.folder, pdfDirs: s.pdfDirs, pdfBusy: s.pdfBusy, files: s.files, sourceChecks: s.sourceChecks }),
    () => render(pane),
  );
  // The host's actions can change while the pane is open (the website's bridge to the extension answering late).
  const offCaps = ctx.caps.onChange?.(() => render(pane)) ?? (() => undefined);
  return () => { off(); offPointer(); offCaps(); };
}
