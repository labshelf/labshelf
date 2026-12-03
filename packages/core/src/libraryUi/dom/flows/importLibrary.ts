// The library import and export flows: the export dialog, the host's import preview with its confirmation, and the
// progress and summary of a running library task.
import { mountFormDialog, openProgressDialog, renderCheckboxField, renderElement, showToast, type ProgressDialog } from "../../../ui/dom/index.js";
import type { HostToUi } from "../../protocol/index.js";
import type { UiContext } from "../uiContext.js";
import { showImportPreview, type ImportPreview } from "./importPreviewDialog.js";

type ExportChoice = { embedHighlights: boolean } | undefined;

// The export dialog; `settle` runs once, in the same task as the click or key that closes it.
function openExportDialog(settle: (choice: ExportChoice) => void): void {
  let settled = false;
  const finish = (choice: ExportChoice): void => { if (!settled) { settled = true; settle(choice); } };
  const highlights = renderCheckboxField({ id: "ls-export-highlights", label: "Put highlights into the exported PDFs", checked: true });
  const form = renderElement("form", { class: "ls-dialog", role: "dialog", "aria-modal": "true", "aria-label": "Export" },
    renderElement("h2", { text: "Export" }), highlights.element);
  const close = mountFormDialog(form, { submitLabel: "Export", unsubscribe: () => finish(undefined) });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    finish({ embedHighlights: highlights.control.checked });
    close();
  });
  form.querySelector<HTMLButtonElement>("button[type=submit]")?.focus();
}

/** Asks whether the exported PDFs carry their highlights; resolves undefined on Cancel or Escape. */
export function showExportDialog(): Promise<{ embedHighlights: boolean } | undefined> {
  return new Promise((resolve) => openExportDialog(resolve));
}

/** Export library… and Export folder…: asks about highlights, then asks the host to export the library or `folder`. */
export function exportLibrary(ctx: UiContext, folder?: string): void {
  openExportDialog((choice) => {
    if (!choice) return;
    const { embedHighlights } = choice;
    ctx.transport.post(folder === undefined ? { type: "exportLibrary", embedHighlights } : { type: "exportLibrary", folder, embedHighlights });
  });
}

/** Import library…: the host picks the source and answers with `importLibraryPreview`. */
export function sendImportLibraryRequest(ctx: UiContext): void {
  ctx.transport.post({ type: "importLibrary" });
}

/** Shows the host's preview and tells it whether to go on; nothing is written before the answer. */
export async function onImportPreview(ctx: UiContext, preview: ImportPreview): Promise<void> {
  const confirmed = await showImportPreview(preview);
  ctx.transport.post({ type: "importLibraryConfirm", requestId: preview.requestId, confirmed });
}

type TaskMessage = Extract<HostToUi, { type: "libraryTaskProgress" | "libraryTaskDone" }>;

/** Keeps one progress dialog per running library task; returns the handler of its progress and done messages. */
export function createLibraryTasks(ctx: UiContext): (m: TaskMessage) => void {
  const running = new Map<string, ProgressDialog>();
  const progress = (requestId: string, label: string): void => {
    const shown = running.get(requestId);
    if (shown) { shown.update(label); return; }
    const dialog = openProgressDialog({ title: "Library", message: label, cancellable: true });
    running.set(requestId, dialog);
    dialog.signal.addEventListener("abort", () => {
      running.delete(requestId);
      ctx.transport.post({ type: "cancelLibraryTask", requestId });
    }, { once: true });
  };
  return (m) => {
    if (m.type === "libraryTaskProgress") { progress(m.requestId, m.label); return; }
    running.get(m.requestId)?.close();
    running.delete(m.requestId);
    showToast(m.summary, "ok");
  };
}
