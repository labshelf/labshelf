// The import preview: what an import from another tool would do, shown before anything is written, with Cancel and Import.
import { renderElement, renderPickerDialog, renderTextButton } from "../../../ui/dom/index.js";

/** What the host plans to import, as the preview shows it; `rootFolder` is the new folder the papers go into. */
import type { ImportPreview } from "../../protocol/messages.js";

export type { ImportPreview };

type ImportItem = ImportPreview["items"][number];

const STATE_WORDS: Record<ImportItem["state"], string> = {
  "new": "New paper",
  "held": "Already in your library",
  "attach-pdf": "PDF added to your paper",
  "problem": "Problem",
};

/** The non-zero counts as sentences, in a fixed order. */
function countSentences(counts: ImportPreview["counts"]): string[] {
  const sentences: Array<[number, string]> = [
    [counts.new, "new papers"],
    [counts.held, "already in your library"],
    [counts.attachPdf, "PDFs added to papers you have"],
    [counts.withoutPdf, "without a PDF"],
    [counts.problems, "with problems"],
  ];
  return sentences.filter(([n]) => n > 0).map(([n, text]) => `${n} ${text}`);
}

function renderItem(item: ImportItem): HTMLElement {
  const state = item.state === "problem" && item.problem ? `${STATE_WORDS.problem}: ${item.problem}` : STATE_WORDS[item.state];
  return renderElement("li", { class: `ls-import-item ls-import-${item.state}` },
    renderElement("span", { class: "ls-import-title", text: item.title }),
    renderElement("span", { class: "ls-import-state", text: state }),
    renderElement("span", { class: "ls-import-folder", text: item.folder }));
}

/** Shows the preview; resolves true on Import, false on Cancel or Escape. Import is disabled when nothing would be added. */
export function showImportPreview(preview: ImportPreview): Promise<boolean> {
  return new Promise((resolve) => {
    const cancel = renderTextButton("Cancel");
    const accept = renderTextButton("Import", "rd-btn-primary");
    const dialog = renderPickerDialog({
      heading: `Import from ${preview.sourceLabel}`, pickers: [], leading: [], trailing: [cancel, accept],
      onDismiss: () => resolve(false),
    });
    const finish = (value: boolean): void => { dialog.close(); resolve(value); };
    cancel.addEventListener("click", () => finish(false));
    accept.addEventListener("click", () => finish(true));
    const nothingNew = preview.counts.new + preview.counts.attachPdf === 0;
    dialog.content.classList.add("ls-import-preview");
    dialog.body.classList.add("ls-import-body");
    dialog.body.append(
      renderElement("p", { text: `Papers will go into a new folder: ${preview.rootFolder}` }),
      renderElement("ul", { class: "ls-import-counts" }, ...countSentences(preview.counts).map((text) => renderElement("li", { text }))),
      ...(preview.note ? [renderElement("p", { class: "ls-import-note", text: preview.note })] : []),
      renderElement("ul", { class: "ls-import-items", "aria-label": "Papers to import" }, ...preview.items.map(renderItem)),
    );
    if (nothingNew) {
      accept.disabled = true;
      dialog.showStatus("Nothing new to import.");
      cancel.focus();
    } else {
      accept.focus();
    }
  });
}
