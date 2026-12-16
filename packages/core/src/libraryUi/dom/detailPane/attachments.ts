/**
 * The Details tab's Attachments section: the paper's files as the list's files tray shows them, with the same rows and
 * actions. The section is markup like the rest of the pane, and its rows, which carry listeners, go into it after each render.
 */
import { buildFailedRow, buildLoadingRow, buildPaperFileRows, deriveAttachmentEntries } from "../list/tray.js";
import { type PaneState, type PaperView, renderIconButton, renderMuted, renderSection } from "./paneState.js";
import { escapeHtml } from "../../../ui/index.js";
import { isReadAsPdf } from "../../sourceModel.js";

function listedEntries(pane: PaneState, v: PaperView) {
  const state = pane.ctx.store.get().files[v.p.id];
  return state?.status === "ready" ? deriveAttachmentEntries(v.p, state.files, v.details?.notes) : null;
}

export function renderAttachmentsSectionHtml(pane: PaneState, v: PaperView): string {
  const entries = listedEntries(pane, v);
  const body = entries && !entries.length ? renderMuted("No files") : `<div class="attach-files" data-id="${escapeHtml(v.p.id)}"></div>`;
  // The host attaches only a PDF; once there is one, replacing it is Find a Better PDF in the paper menu.
  const caps = pane.ctx.caps;
  const attach = caps.attachPdf && !pane.ctx.readOnly && isReadAsPdf(v.p) && !v.p.hasPdf ? renderIconButton("attachPdf", "plus", "Attach PDF…") : "";
  // What the Info section's PDF line offered before the files moved here: the PDF in its default app, and the paper's folder.
  const external = caps.openExternal && v.p.hasPdf ? renderIconButton("openExternal", "external", "Open in the default PDF app") : "";
  const reveal = caps.reveal ? renderIconButton("reveal", "folder", pane.ctx.labels.revealPaper ?? "Reveal folder") : "";
  return renderSection("attachments", "Attachments", body, pane.collapsed, { ...(entries ? { count: entries.length } : {}), actions: external + reveal + attach });
}

/** What the rows were last built from, and the rows, so a render that changed nothing about the files keeps them (and a short note being typed). */
export interface AttachmentRows {
  inputs: readonly unknown[];
  rows: HTMLElement[];
}

// The pane's rows take the keyboard focus, which the tray leaves to the list's own keys.
function focusable(rows: HTMLElement[]): HTMLElement[] {
  for (const row of rows) {
    if (!row.dataset["kind"]) continue;
    row.tabIndex = 0;
    row.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.target !== row) return;
      e.preventDefault();
      row.click();
    });
  }
  return rows;
}

/** Fills the rendered section with the paper's file rows; returns what to pass to the next call. */
export function fillAttachmentRows(pane: PaneState, last: AttachmentRows | null): AttachmentRows | null {
  const slot = pane.el.querySelector<HTMLElement>(".attach-files");
  const id = slot?.dataset["id"];
  if (!slot || !id) return null;
  const s = pane.ctx.store.get();
  const record = s.papers.find((p) => p.id === id);
  const state = s.files[id];
  const inputs = [id, record, state, s.details[id]?.notes];
  if (last && inputs.every((x, i) => x === last.inputs[i])) {
    slot.replaceChildren(...last.rows);
    return last;
  }
  const rows = !state || state.status === "loading" ? [buildLoadingRow()]
    : state.status === "failed" ? [buildFailedRow(state.message)]
    : record ? focusable(buildPaperFileRows(pane.ctx, id, deriveAttachmentEntries(record, state.files, s.details[id]?.notes))) : [];
  slot.replaceChildren(...rows);
  return { inputs, rows };
}
