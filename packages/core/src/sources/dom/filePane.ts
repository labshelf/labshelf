// The centre of the source viewer: the open file as code or rendered Markdown, the bar that acts on the selected lines, and the states without text.
import { renderElement, renderIcon } from "../../ui/dom/index.js";
import type { LineRange } from "../anchors/index.js";
import { describeSourceError } from "../errorCode.js";
import type { ViewerFailure, ViewerFileContent, ViewerNote, ViewerPlace } from "../viewer/protocol.js";
import { mountCodePane, type CodePane, type CodePlace } from "./codePane.js";
import { RENDERED_MAX_CHARS, isMarkdownPath, renderSourceMarkdown } from "./renderedMarkdown.js";
import { createTabStrip } from "./tabStrip.js";
import { formatLines } from "./viewerText.js";

export interface FilePaneHandlers {
  onAddNote(place: ViewerPlace): void;
  onCopyCitation(place: ViewerPlace): void;
  onMark(noteId: string): void;
  onLink(url: string): void;
  onRetry(path: string): void;
  onFetch(): void;
}

export interface FilePane {
  el: HTMLElement;
  showEmpty(text: string): void;
  showLoading(path: string): void;
  showContent(path: string, content: ViewerFileContent): void;
  showUnavailable(failure: ViewerFailure): void;
  /** Says what a fetch that was asked for is doing. */
  setFetching(busy: boolean, error?: string): void;
  setNotes(notes: readonly ViewerNote[]): void;
  /** Shows the source and selects `lines`; false when no text is shown. */
  reveal(lines: LineRange): boolean;
  focus(): void;
  /** Forgets where each file was read, for another source with the same paths. */
  forget(): void;
  destroy(): void;
}

type Mode = "rendered" | "source";

const STATE_TEXT = {
  binary: "This file is not text, so it cannot be shown here.",
  "too-large": "This file is too large to show here.",
  missing: "This file is not in the pinned version.",
} as const;

function describeUnavailable(failure: ViewerFailure): string {
  if (failure.code === "commit-gone") return "The origin no longer has this commit, so its files cannot be fetched from there. Your notes are kept.";
  return `The files of this source are not on this computer. ${describeSourceError(failure.code, failure.error)}`;
}

function createButton(label: string, run: () => void): HTMLButtonElement {
  const el = renderElement("button", { type: "button", class: "ls-btn", text: label });
  el.addEventListener("click", run);
  return el;
}

class FileView implements FilePane {
  readonly el: HTMLElement;
  private readonly path = renderElement("span", { class: "sv-path" });
  private readonly lines = renderElement("span", { class: "sv-lines", "aria-live": "polite" });
  private readonly add = renderElement("button", { type: "button", class: "ls-btn ls-btn-ghost sv-add-note", html: `${renderIcon("note")} Add note` });
  private readonly copy = renderElement("button", { type: "button", class: "ls-btn ls-btn-ghost sv-copy-citation", html: `${renderIcon("quote")} Copy citation` });
  private readonly body = renderElement("div", { class: "sv-file" });
  private readonly modes = createTabStrip<Mode>("How the file is shown", [{ id: "rendered", label: "Rendered" }, { id: "source", label: "Source" }], (next) => {
    this.mode = next;
    this.drawText();
  });
  private open: { path: string; text: string } | undefined;
  private code: CodePane | undefined;
  private selected: LineRange | undefined;
  private notes: readonly ViewerNote[] = [];
  private mode: Mode = "rendered";
  private fetch: { button: HTMLButtonElement; note: HTMLElement } | undefined;
  private readonly places = new Map<string, CodePlace>();

  constructor(private readonly handlers: FilePaneHandlers) {
    this.add.addEventListener("click", () => this.act(handlers.onAddNote));
    this.copy.addEventListener("click", () => this.act(handlers.onCopyCitation));
    const bar = renderElement("div", { class: "sv-file-bar", role: "toolbar", "aria-label": "File" },
      this.path, this.modes.el, renderElement("span", { class: "sv-spring" }), this.lines, this.add, this.copy);
    this.el = renderElement("section", { class: "sv-centre", "aria-label": "File" }, bar, this.body);
    this.showEmpty("Getting the files of this commit… The first time can take a few minutes.");
  }

  showEmpty(text: string): void { this.setPath(""); this.showState(text); }
  showLoading(path: string): void { this.setPath(path); this.showState("Loading the file…"); }

  showContent(path: string, content: ViewerFileContent): void {
    this.setPath(path);
    if (content.status === "text") {
      this.clear();
      this.open = { path, text: content.text };
      this.drawText();
    } else if (content.status === "failed") {
      this.showState(`The file could not be read. ${describeSourceError(content.code, content.error)}`, createButton("Try again", () => this.handlers.onRetry(path)));
    } else { this.showState(STATE_TEXT[content.status]); }
  }

  showUnavailable(failure: ViewerFailure): void {
    this.setPath("");
    const note = renderElement("p", { class: "sv-state-note" });
    this.fetch = { button: createButton("Fetch again", this.handlers.onFetch), note };
    this.showState(describeUnavailable(failure), this.fetch.button, note);
  }

  setFetching(busy: boolean, error?: string): void {
    if (!this.fetch) return;
    this.fetch.button.disabled = busy;
    this.fetch.note.textContent = busy ? "Fetching the files of the pinned version…" : error ?? "";
  }

  setNotes(notes: readonly ViewerNote[]): void { this.notes = notes; this.code?.setNotes(notes); }

  reveal(lines: LineRange): boolean {
    if (!this.open) return false;
    if (!this.code) { this.mode = "source"; this.drawText(); }
    this.code?.reveal(lines);
    return true;
  }

  focus(): void {
    if (this.code) this.code.focus();
    else this.body.querySelector<HTMLElement>(".sv-rendered, button")?.focus();
  }

  forget(): void { this.clear(); this.open = undefined; this.places.clear(); }
  destroy(): void { this.clear(); }

  private setPath(path: string): void { this.path.textContent = path; this.path.title = path; }

  private act(run: (place: ViewerPlace) => void): void {
    if (this.open && this.selected) run({ path: this.open.path, lines: this.selected });
  }

  private setSelected(range: LineRange | undefined): void {
    this.selected = range;
    this.add.disabled = !range;
    this.copy.disabled = !range;
    this.lines.textContent = range ? formatLines(range) : this.code ? "Select lines to add a note or cite them" : "";
  }

  private clear(): void {
    if (this.code && this.open) this.places.set(this.open.path, this.code.place());
    this.code?.destroy();
    this.code = undefined;
    this.body.replaceChildren();
  }

  private showState(text: string, ...actions: HTMLElement[]): void {
    this.clear();
    this.open = undefined;
    this.modes.el.hidden = true;
    this.setSelected(undefined);
    this.body.append(renderElement("div", { class: "sv-state", role: "status" }, renderElement("p", { text }), ...actions));
  }

  private drawText(): void {
    const { open } = this;
    if (!open) return;
    this.clear();
    const canRender = isMarkdownPath(open.path) && open.text.length <= RENDERED_MAX_CHARS;
    this.modes.el.hidden = !canRender;
    this.modes.select(this.mode);
    if (canRender && this.mode === "rendered") {
      this.body.append(renderSourceMarkdown(open.text, this.handlers.onLink));
      this.setSelected(undefined);
      this.lines.textContent = "Show the source to select lines";
      return;
    }
    // The view reports a restored selection while it mounts, so the bar is reset before it.
    this.setSelected(undefined);
    this.code = mountCodePane(this.body, open, { onSelect: (lines) => this.setSelected(lines), onMark: this.handlers.onMark }, this.places.get(open.path));
    this.code.setNotes(this.notes);
    if (!this.selected) this.setSelected(undefined);
  }
}

export function createFilePane(handlers: FilePaneHandlers): FilePane {
  return new FileView(handlers);
}
