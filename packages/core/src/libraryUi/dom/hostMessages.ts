/**
 * Applies what the host sends: snapshots, navigation, selection, per-paper data, OCR jobs and the citation map go to the store, notices
 * and progress become toasts, PDF, add-paper and Ask-the-author replies open their dialogs, and library imports and exports show their preview,
 * progress and summary.
 */
import { showToast } from "../../ui/dom/index.js";
import type { HostToUi } from "../protocol/index.js";
import { createLibraryTasks, onAddNoPdf, onAddSources, onAuthorNeedsAccess, onFindMiss, onImportPreview, onPdfMissing, onSourceReply, showPaper } from "./flows/index.js";
import type { UiContext } from "./uiContext.js";
import { receiveCiteKeyUses } from "./detailPane/fieldEditor.js";

// PLATFORM: the webview has no ILogger; the console goes to the host's webview log, so a failure carries its context there.
function reportFilesFailure(ctx: UiContext, id: string, message: string): void {
  const title = ctx.store.get().papers.find((p) => p.id === id)?.title ?? id;
  console.warn("LabShelf library: could not list the files of a paper", { id, title, message });
  showToast(`Could not list the files of “${title}”: ${message}`, "error");
}

function applyData(ctx: UiContext, m: HostToUi): boolean {
  switch (m.type) {
    case "snapshot":
      ctx.store.applySnapshot(m.snapshot);
      // A record may have changed under the paper on show (its PDF, its file size); ask again for what it shows.
      ctx.data.invalidate(null);
      return true;
    case "details":
      ctx.data.received(m.id);
      // canRunCells may come on the message or in its payload; the view reads the payload.
      ctx.store.setDetails(m.id, m.canRunCells === true ? { ...m.details, canRunCells: true } : m.details);
      return true;
    case "files":
      if (m.state.status === "failed") reportFilesFailure(ctx, m.id, m.state.message);
      ctx.store.setFiles(m.id, m.state);
      return true;
    case "similar": ctx.store.setSimilar(m.id, m.items); return true;
    case "citeKeyUses": receiveCiteKeyUses(m); return true;
    case "sidecarChanged": ctx.data.invalidate(m.id); return true;
    case "jobs": ctx.store.setJobs(m.jobs); return true;
    case "citationMap.show": ctx.store.showCitationMap(m.state); return true;
    case "citationMap.imported": ctx.store.removeMissingWork(m.workId); return true;
    case "citationMap.importFailed": ctx.store.setCitationImporting(m.workId, false); return true;
    default: return false;
  }
}

/** Starts handling host messages; returns the function that stops it. */
export function attachHostMessages(ctx: UiContext): () => void {
  // One toast per progress key, replaced or dismissed by the next message with that key.
  const progress = new Map<string, () => void>();
  const showProgress = (key: string, text: string | null): void => {
    progress.get(key)?.();
    progress.delete(key);
    if (text) progress.set(key, showToast(text, "info"));
  };
  const libraryTask = createLibraryTasks(ctx);
  return ctx.transport.subscribe((m: HostToUi) => {
    if (applyData(ctx, m)) return;
    switch (m.type) {
      case "navigate": ctx.store.openFolder(m.folder); return;
      case "searchTag": ctx.store.searchTag(m.tag); return;
      case "reveal": showPaper(ctx, m.id); return;
      case "select": ctx.store.selectOnly(m.id); return;
      case "notice": showToast(m.text, m.kind); return;
      case "progress": showProgress(m.key, m.text); return;
      case "pdf.busy": ctx.store.setPdfBusy(m.id, m.busy); return;
      case "pdf.missing": void onPdfMissing(ctx, m.id); return;
      case "pdf.findResult": void onFindMiss(ctx, m.id, m.miss); return;
      case "author.needsSiteAccess": void onAuthorNeedsAccess(ctx, m.id); return;
      case "add.sources": void onAddSources(ctx, m.folder, m.sources); return;
      case "add.noPdf": void onAddNoPdf(ctx, m.folder, m.sourceId, m.title, m.miss); return;
      case "source.addResult": case "source.updateResult": case "source.verifyResult": onSourceReply(ctx, m); return;
      case "importLibraryPreview": void onImportPreview(ctx, m.preview); return;
      case "libraryTaskProgress": case "libraryTaskDone": libraryTask(m); return;
      // The Notes tab's run statuses listen for their own request ids.
      case "paper.cellState": return;
    }
  });
}
