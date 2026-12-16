/** The menu of the selected items: how one opens, copying, reading status, organizing and the Trash. */
import { showMenu, type MenuAnchor, type MenuEntry } from "../../ui/dom/index.js";
import { listPlacePapers } from "../store/index.js";
import { PAPERS_DIR, PAPER_STATUSES, STATUS_LABEL } from "../../library/index.js";
import { listPapersUnder, type ListPaper } from "../listModel.js";
import {
  attachPdf, askFindBetterPdf, askRemove, trashPapers, restorePapers, copyCitation, findPdf, findFixablePapers, runHostFileAction, createTextLayer, pickMoveFolder, askAddTags, setReadingStatus,
  addSourceVersion, checkSourceUpdate, openItem, verifySource,
} from "./flows/index.js";
import { type UiContext, KEY_HINT } from "./uiContext.js";
import { isPrePublication } from "../../model/index.js";
import { deriveSourceKind, isPaperItem } from "../../sources/index.js";
import { SOURCE_KIND_ICON, deriveOpenBlocker, isReadAsPdf } from "../sourceModel.js";

/** How an item that is not a paper opens, and the checks its kind has. */
function sourceEntries(ctx: UiContext, p: ListPaper): MenuEntry[] {
  const kind = deriveSourceKind(p);
  const blocker = p.hasPdf ? null : deriveOpenBlocker(p, ctx.caps);
  const entries: MenuEntry[] = [{
    icon: p.hasPdf ? "book-open" : SOURCE_KIND_ICON[kind], label: p.hasPdf ? "Open PDF" : "Open", hint: "Enter", disabled: blocker !== null,
    ...(blocker ? { title: blocker } : {}), onSelect: () => openItem(ctx, p.id),
  }];
  if (p.hasPdf && ctx.caps.openExternal) entries.push({ icon: "external", label: "Open in Default PDF App", onSelect: () => runHostFileAction(ctx, "paper.openExternal", p.id) });
  if (ctx.caps.attachPdf && !ctx.readOnly && !p.hasPdf && isReadAsPdf(p)) entries.push({ icon: "paperclip", label: "Attach PDF…", onSelect: () => attachPdf(ctx, p.id) });
  if (ctx.caps.checkSources && !ctx.readOnly && kind === "repo") {
    entries.push({ icon: "refresh", label: "Check for Updates", onSelect: () => checkSourceUpdate(ctx, p.id) });
    entries.push({ icon: "plus", label: "Add New Version", onSelect: () => addSourceVersion(ctx, p.id) });
  }
  if (ctx.caps.checkSources && kind === "dataset") entries.push({ icon: "check", label: "Verify Files", onSelect: () => verifySource(ctx, p.id) });
  return [...entries, "separator"];
}

function openEntries(ctx: UiContext, p: ListPaper): MenuEntry[] {
  if (!isPaperItem(p)) return sourceEntries(ctx, p);
  const lastPage = ctx.store.get().stats[p.id]?.lastPage ?? 0;
  const entries: MenuEntry[] = [{
    icon: "book-open", label: lastPage > 1 ? `Continue Reading (p. ${lastPage})` : "Open PDF", hint: "Enter",
    disabled: !p.hasPdf, onSelect: () => openItem(ctx, p.id),
  }];
  if (ctx.caps.openExternal) entries.push({ icon: "external", label: "Open in Default PDF App", disabled: !p.hasPdf, onSelect: () => runHostFileAction(ctx, "paper.openExternal", p.id) });
  if (ctx.caps.findPdf && !p.hasPdf) entries.push({ icon: "search", label: "Find PDF", onSelect: () => findPdf(ctx, p.id) });
  if (ctx.caps.findPdf && p.hasPdf && isPrePublication(p.pdfVersion)) {
    entries.push({ icon: "search", label: "Find Published Version…", onSelect: () => { void askFindBetterPdf(ctx, p.id); } });
  }
  if (ctx.caps.attachPdf) entries.push({ icon: "paperclip", label: "Attach PDF…", onSelect: () => attachPdf(ctx, p.id) });
  return [...entries, "separator"];
}

function copyEntries(ctx: UiContext, ids: string[]): MenuEntry[] {
  return [
    { icon: "key", label: ids.length > 1 ? `Copy ${ids.length} Cite Keys` : "Copy Cite Key", hint: `${KEY_HINT.mod}C`, onSelect: () => copyCitation(ctx, ids, "key") },
    { icon: "quote", label: "Copy BibTeX", onSelect: () => copyCitation(ctx, ids, "bibtex") },
    { label: "Copy APA Reference", onSelect: () => copyCitation(ctx, ids, "apa") },
    "separator",
  ];
}

function statusEntries(ctx: UiContext, ids: string[]): MenuEntry[] {
  const byId = new Map(ctx.store.get().papers.map((p) => [p.id, p]));
  return [...PAPER_STATUSES.map((status, i): MenuEntry => ({
    lead: `<span class="ls-dot s-${status}"></span>`,
    checked: ids.every((id) => byId.get(id)?.status === status),
    label: `Mark as ${STATUS_LABEL[status]}`,
    hint: `${KEY_HINT.alt}${i + 1}`,
    onSelect: () => setReadingStatus(ctx, ids, status),
  })), "separator"];
}

function organizeEntries(ctx: UiContext, ids: string[], one: ListPaper | null): MenuEntry[] {
  const entries: MenuEntry[] = [];
  entries.push({ icon: "tag", label: ids.length > 1 ? `Tag ${ids.length} Sources…` : "Add Tag…", onSelect: () => { void askAddTags(ctx, ids); } });
  entries.push({ icon: "folder-move", label: "Move to…", onSelect: () => { void pickMoveFolder(ctx, ids); } });
  if (ctx.caps.spaces) entries.push({ icon: "folder", label: "Add to Space…", onSelect: () => ctx.transport.post({ type: "paper.addToSpace", ids }) });
  if (one && ctx.caps.reveal) entries.push({ icon: "folder", label: ctx.labels.revealPaper ?? "Reveal Folder", onSelect: () => runHostFileAction(ctx, "paper.reveal", one.id) });
  if (one && ctx.caps.notebookFromNotes) entries.push({ icon: "code", label: "New Notebook from Notes…", onSelect: () => ctx.transport.post({ type: "paper.notebookFromNotes", id: one.id }) });
  const fix = ctx.caps.textLayer ? findFixablePapers(ctx, ids) : [];
  if (fix.length) entries.push({ icon: "file-no-text", label: ids.length > 1 ? `Make ${fix.length} Searchable` : "Make Searchable (OCR)", onSelect: () => createTextLayer(ctx, fix) });
  if (one && isPaperItem(one) && ctx.caps.fetchMetadata) entries.push({ icon: "refresh", label: "Fetch Metadata Online", onSelect: () => runHostFileAction(ctx, "paper.fetchMetadata", one.id) });
  if (one && (ctx.store.get().stats[one.id]?.annotations ?? 0) > 0) {
    entries.push({ icon: "download", label: "Export Annotations…", onSelect: () => runHostFileAction(ctx, "annotations.export", one.id) });
  }
  return [...entries, "separator"];
}

function paperMenuEntries(ctx: UiContext, ids: string[]): MenuEntry[] {
  const s = ctx.store.get();
  const one = ids.length === 1 ? listPapersUnder(listPlacePapers(s), PAPERS_DIR, s.pdfDirs).find((p) => p.id === ids[0]) ?? null : null;
  if (s.place === "trash") return trashMenuEntries(ctx, ids);
  return [
    ...(one ? openEntries(ctx, one) : []),
    ...copyEntries(ctx, ids),
    ...statusEntries(ctx, ids),
    ...organizeEntries(ctx, ids, one),
    {
      icon: "trash", label: ids.length > 1 ? `Move ${ids.length} Sources to Trash` : "Move to Trash", hint: KEY_HINT.remove,
      onSelect: () => trashPapers(ctx, ids),
    },
  ];
}

/** The menu of papers in the Trash: Restore, copy, and Delete Forever. */
function trashMenuEntries(ctx: UiContext, ids: string[]): MenuEntry[] {
  return [
    { icon: "refresh", label: ids.length > 1 ? `Restore ${ids.length} Sources` : "Restore", onSelect: () => restorePapers(ctx, ids) },
    "separator",
    ...copyEntries(ctx, ids),
    {
      icon: "trash", danger: true, label: ids.length > 1 ? `Delete ${ids.length} Sources Forever…` : "Delete Forever…", hint: KEY_HINT.remove,
      onSelect: () => { void askRemove(ctx, ids); },
    },
  ];
}

export function showPaperMenu(ctx: UiContext, at: MenuAnchor | HTMLElement, onClose?: () => void): void {
  const ids = [...ctx.store.get().selected];
  if (ids.length > 0) showMenu(at, paperMenuEntries(ctx, ids), onClose ? { onClose } : {});
}
