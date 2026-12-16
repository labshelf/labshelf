// The Bring notes dialog: the notes of another version grouped by how surely their text was found here, and the ones the user confirms to bring.
import { mountOverlay, renderElement } from "../../ui/dom/index.js";
import type { BringGroup } from "../bringNotes.js";
import type { BringCandidate, ViewerPlace, ViewerVersion } from "../viewer/protocol.js";
import { createCandidateRow, type CandidateRow } from "./bringCandidate.js";
import type { ViewerRequests } from "./viewerRequests.js";
import { formatNoteCount, formatVersion } from "./viewerText.js";

const GROUPS: readonly { id: BringGroup; label: string; about: string }[] = [
  { id: "exact", label: "Exact", about: "The same text, on the same lines." },
  { id: "moved", label: "Moved", about: "The same text, in another place." },
  { id: "changed", label: "Changed", about: "The text was edited. Compare it before bringing the note." },
  { id: "ambiguous", label: "Ambiguous", about: "It is not certain which place is the right one. Choose it." },
  { id: "lost", label: "Lost", about: "The text was not found in this version. These notes stay in the other one." },
  { id: "unverified", label: "Text differs", about: "The other version's text is not the one these notes were written on, so they cannot be placed." },
];

class BringDialog {
  private rows: CandidateRow[] = [];
  private applying = false;
  private readonly body = renderElement("div", { class: "sv-bring-body" }, renderElement("p", { role: "status", text: "Looking for the lines of each note in this version…" }));
  private readonly error = renderElement("div", { class: "sv-error", role: "alert" });
  private readonly bring = renderElement("button", { type: "button", class: "ls-btn ls-btn-primary sv-bring-apply", text: "Bring notes", disabled: true });
  private readonly overlay: { close(): void };
  private readonly cancelPlan: () => void;

  constructor(private readonly from: ViewerVersion, private readonly requests: ViewerRequests, private readonly onBrought: (count: number) => void) {
    const title = `Bring notes from ${formatVersion(from)}`;
    const cancel = renderElement("button", { type: "button", class: "ls-btn", text: "Cancel" });
    const box = renderElement("div", { class: "ls-dialog sv-bring", role: "dialog", "aria-modal": "true", "aria-label": title },
      renderElement("h2", { class: "ls-dialog-title", text: title }), this.body, this.error, renderElement("div", { class: "ls-dialog-actions" }, cancel, this.bring));
    this.overlay = mountOverlay(box, () => this.cancelPlan());
    cancel.addEventListener("click", () => this.close());
    this.bring.addEventListener("click", () => this.apply());
    cancel.focus();
    this.cancelPlan = requests.send({ type: "bring.plan", fromId: from.id }, (answer) => {
      if (answer.type === "bring.plan.result") this.showPlan(answer.candidates, answer.searchedAll);
      else if (answer.type === "failed") { this.body.replaceChildren(); this.error.textContent = `The notes could not be compared. ${answer.error}`; }
    });
  }

  close(): void { this.cancelPlan(); this.overlay.close(); }

  private listChosen(): { noteId: string; to: ViewerPlace }[] { return this.rows.flatMap((row) => row.chosen() ?? []); }

  private refresh(): void {
    const count = this.listChosen().length;
    this.bring.textContent = `Bring ${formatNoteCount(count)}`;
    this.bring.disabled = this.applying || count === 0;
  }

  private showPlan(candidates: readonly BringCandidate[], searchedAll: boolean): void {
    this.body.replaceChildren();
    if (candidates.length === 0) { this.body.append(renderElement("p", { role: "status", text: "The other version has no notes on lines." })); return; }
    if (!searchedAll) {
      this.body.append(renderElement("p", { class: "sv-bring-partial", role: "status", text: "Not every file of this version was searched, so a note listed as lost may still have its lines here, and a place may not be the only one." }));
    }
    for (const group of GROUPS) {
      const rows = candidates.filter((candidate) => candidate.group === group.id).map((candidate) => createCandidateRow(candidate, () => this.refresh()));
      if (rows.length === 0) continue;
      this.rows.push(...rows);
      const heading = `${group.label} (${rows.length})`;
      this.body.append(renderElement("section", { class: "sv-bring-group", "data-group": group.id, "aria-label": heading },
        renderElement("h3", { text: heading }), renderElement("p", { class: "sv-bring-about", text: group.about }),
        renderElement("div", { role: "list" }, ...rows.map((row) => row.el))));
    }
    this.refresh();
  }

  private apply(): void {
    const notes = this.listChosen();
    if (this.applying || notes.length === 0) return;
    this.applying = true;
    this.error.textContent = "";
    this.refresh();
    this.requests.send({ type: "bring.apply", fromId: this.from.id, notes }, (answer) => {
      this.applying = false;
      // Closing the dialog does not undo a bring already asked for, so its result is reported either way.
      if (answer.type === "done") { this.overlay.close(); this.onBrought(notes.length); return; }
      this.error.textContent = answer.type === "failed" ? `The notes were not brought. ${answer.error}` : "";
      this.refresh();
    });
  }
}

export function openBringDialog(from: ViewerVersion, requests: ViewerRequests, onBrought: (count: number) => void): { close(): void } {
  return new BringDialog(from, requests, onBrought);
}
