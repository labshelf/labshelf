// The Consult chooser (plan local-sync, consult-window D2): a command-palette search bar over a ConsultClient, anchored at the top centre like
// VS Code's quick open. The bar holds a search input and the four kinds (Paper, Notes, Manuscript, Code) as a segmented radiogroup; below it a
// list only as tall as its rows, filtered as one types over label, detail and group, with Browse… (code, when the host can show a file dialog)
// and Link output… as action rows at its bottom. A status row ("Listing…", an error, "Nothing to consult here.") sits above the list.
// Keys: in the input ↑/↓ move through the rows, Enter picks the active row, Tab / Shift+Tab switch to the next / previous kind (the query is
// kept); on a focused kind ←/→/↑/↓ switch kinds, Tab / Shift+Tab or typing go back to the input. Escape or a click outside closes it.
import { renderElement, renderHighlightedHtml } from "../../../ui/dom/dom.js";
import { mountOverlay } from "../../../ui/dom/widgets/dialog.js";
import { renderIcon, type IconName } from "../../../ui/icons/index.js";
import type { ConsultEntry, ConsultKind } from "../consultRequests.js";
import { askConsult, type ConsultClient } from "./consultClient.js";

export interface ConsultChooserOptions {
  client: ConsultClient;
  /** The kind last chosen, kept by the caller; the chooser starts on it and writes it on each switch. */
  memory?: { kind?: ConsultKind };
  onPick(entry: ConsultEntry): void;
  onError?(error: unknown): void;
  /** Adds a Link output… row, for a surface that links outputs; it closes the chooser first. */
  onLinkOutput?(): void;
  /** Adds an Insert from note… row on the Notes list, for a surface that inserts from notes; it closes the chooser first. */
  onInsertFromNote?(): void;
}

const KINDS: ReadonlyArray<{ kind: ConsultKind; label: string; placeholder: string }> = [
  { kind: "paper", label: "Paper", placeholder: "Search papers…" },
  { kind: "notes", label: "Notes", placeholder: "Search notes…" },
  { kind: "manuscript", label: "Manuscript", placeholder: "Search manuscript files…" },
  { kind: "code", label: "Code", placeholder: "Search code files…" },
];

/** A heading row or a selectable row: a listed entry or an action. */
type Row =
  | { type: "group"; label: string }
  | { type: "entry"; entry: ConsultEntry }
  | { type: "action"; label: string; detail: string; icon: IconName; run(): void };

/** The entries with those of one group together, groups in the order they first appear; ungrouped entries last, under "Other" when groups exist. */
function groupEntries(entries: readonly ConsultEntry[]): Row[] {
  const groups: string[] = [];
  for (const entry of entries) { if (entry.group !== undefined && !groups.includes(entry.group)) { groups.push(entry.group); } }
  const rows: Row[] = [];
  for (const group of groups) {
    rows.push({ type: "group", label: group });
    for (const entry of entries) { if (entry.group === group) { rows.push({ type: "entry", entry }); } }
  }
  const loose = entries.filter((entry) => entry.group === undefined);
  if (groups.length > 0 && loose.length > 0) { rows.push({ type: "group", label: "Other" }); }
  for (const entry of loose) { rows.push({ type: "entry", entry }); }
  return rows;
}

/** The rows whose entry matches every token over label, detail and group; a heading stays only while a matching entry follows it. */
function filterRows(rows: readonly Row[], tokens: readonly string[]): Row[] {
  const matches = (entry: ConsultEntry): boolean => {
    const text = `${entry.label} ${entry.detail ?? ""} ${entry.group ?? ""}`.toLowerCase();
    return tokens.every((token) => text.includes(token));
  };
  const kept: Row[] = [];
  let heading: Row | undefined;
  for (const row of rows) {
    if (row.type === "group") { heading = row; continue; }
    if (row.type === "entry" && !matches(row.entry)) { continue; }
    if (heading) { kept.push(heading); heading = undefined; }
    kept.push(row);
  }
  return kept;
}

function errorSentence(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "Could not reach the library.";
}

let chooserCount = 0;

class ConsultChooser {
  private kind: ConsultKind;
  private seq = 0;
  private done = false;
  private rows: Row[] = [];
  private canBrowse = false;
  /** The selectable rows as shown (entries, then actions), and the index of the active one. */
  private shown: Array<Exclude<Row, { type: "group" }>> = [];
  private active = 0;
  private statusText = "";
  private statusError = false;
  private readonly id = `ls-consult-${++chooserCount}`;
  private readonly radios = new Map<ConsultKind, HTMLButtonElement>();
  private readonly input = renderElement("input", {
    class: "ls-consult-input", type: "text", role: "combobox", spellcheck: "false", autocomplete: "off",
    "aria-autocomplete": "list", "aria-expanded": "true", "aria-controls": `${this.id}-list`, "aria-label": "Search",
  });
  private readonly status = renderElement("div", { class: "ls-consult-status", role: "status", "aria-live": "polite" });
  private readonly entriesEl = renderElement("div", { class: "ls-consult-entries", role: "presentation" });
  private readonly actionsEl = renderElement("div", { class: "ls-consult-actions", role: "presentation" });
  private readonly list = renderElement("div", { class: "ls-consult-list", role: "listbox", id: `${this.id}-list`, "aria-label": "Results" }, this.entriesEl, this.actionsEl);
  private readonly overlay;

  constructor(private readonly options: ConsultChooserOptions) {
    this.kind = options.memory?.kind ?? "paper";
    const icon = renderElement("span", { class: "ls-consult-search-icon", "aria-hidden": "true", html: renderIcon("search") });
    const bar = renderElement("div", { class: "ls-consult-bar" }, icon, this.input, this.renderKinds());
    const box = renderElement("div", { class: "ls-quick ls-consult-chooser", role: "dialog", "aria-modal": "true", "aria-label": "Consult" },
      bar, renderElement("div", { class: "ls-consult-results" }, this.status, this.list));
    this.input.addEventListener("input", () => { this.active = 0; this.render(); });
    this.input.addEventListener("keydown", (event) => this.onInputKey(event));
    this.overlay = mountOverlay(box, () => { this.done = true; });
    this.syncKinds();
    this.input.focus();
    void this.load();
  }

  close(): void {
    if (this.done) { return; }
    this.done = true;
    this.overlay.close();
  }

  private renderKinds(): HTMLElement {
    const group = renderElement("div", { class: "ls-consult-kinds", role: "radiogroup", "aria-label": "What to consult" });
    for (const { kind, label } of KINDS) {
      const button = renderElement("button", { type: "button", class: "ls-consult-kind", role: "radio", "aria-checked": "false", text: label });
      button.addEventListener("click", () => this.switchTo(kind));
      button.addEventListener("keydown", (event) => this.onKindKey(event, kind));
      this.radios.set(kind, button);
      group.append(button);
    }
    return group;
  }

  private onKindKey(event: KeyboardEvent, kind: ConsultKind): void {
    if (event.key === "Tab" || (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== " ")) {
      // Tab goes back to the input; a typed character lands in it.
      if (event.key === "Tab") { event.preventDefault(); }
      this.input.focus();
      return;
    }
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) { return; }
    event.preventDefault();
    const next = this.kindAfter(kind, step);
    this.switchTo(next);
    this.radios.get(next)?.focus();
  }

  private onInputKey(event: KeyboardEvent): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (this.shown.length === 0) { return; }
      const step = event.key === "ArrowDown" ? 1 : -1;
      this.setActive((this.active + step + this.shown.length) % this.shown.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.activate(this.active);
    } else if (event.key === "Tab") {
      // The overlay's focus trap may already have moved focus; the input keeps it and the kind changes instead.
      event.preventDefault();
      this.input.focus();
      this.switchTo(this.kindAfter(this.kind, event.shiftKey ? -1 : 1));
    }
  }

  private kindAfter(kind: ConsultKind, step: number): ConsultKind {
    const at = KINDS.findIndex((each) => each.kind === kind);
    return KINDS[(at + step + KINDS.length) % KINDS.length]!.kind;
  }

  private syncKinds(): void {
    for (const [kind, button] of this.radios) {
      button.setAttribute("aria-checked", String(kind === this.kind));
      button.tabIndex = kind === this.kind ? 0 : -1;
    }
    this.input.placeholder = KINDS.find((each) => each.kind === this.kind)!.placeholder;
  }

  private switchTo(kind: ConsultKind): void {
    if (this.done || kind === this.kind) { return; }
    this.kind = kind;
    if (this.options.memory) { this.options.memory.kind = kind; }
    this.syncKinds();
    void this.load();
  }

  /** The action rows: Browse… for code when the host can browse, then Link output… when the surface links outputs, and Insert from note… on the Notes list. */
  private actions(): Row[] {
    const actions: Row[] = [];
    if (this.canBrowse && this.kind === "code") {
      actions.push({ type: "action", label: "Browse…", detail: "Pick a code file anywhere on this computer", icon: "folder-open", run: () => void this.browse() });
    }
    const { onLinkOutput } = this.options;
    if (onLinkOutput) {
      // Outputs are linked from their own popup, so the chooser closes first.
      actions.push({ type: "action", label: "Link output…", detail: "A figure, table or value from a code repository", icon: "vs-link", run: () => { this.close(); onLinkOutput(); } });
    }
    const { onInsertFromNote } = this.options;
    if (onInsertFromNote && this.kind === "notes") {
      actions.push({ type: "action", label: "Insert from note…", detail: "An equation or output from a note", icon: "note", run: () => { this.close(); onInsertFromNote(); } });
    }
    return actions;
  }

  private setStatus(text: string, error = false): void {
    this.statusText = text;
    this.statusError = error;
    this.render();
  }

  private render(): void {
    const tokens = this.input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = filterRows(this.rows, tokens);
    const actions = this.actions();
    this.shown = [...rows, ...actions].filter((row): row is Exclude<Row, { type: "group" }> => row.type !== "group");
    this.active = Math.min(this.active, Math.max(0, this.shown.length - 1));
    const noMatch = !this.statusText && tokens.length > 0 && this.rows.length > 0 && rows.length === 0;
    this.status.textContent = noMatch ? "No matching entries." : this.statusText;
    this.status.classList.toggle("error", this.statusError && !noMatch);
    this.status.hidden = this.status.textContent === "";
    let index = 0;
    const renderRows = (into: HTMLElement, list: readonly Row[]): void => {
      into.replaceChildren(...list.map((row) => row.type === "group"
        ? renderElement("div", { class: "ls-quick-sep", role: "presentation", text: row.label })
        : this.renderRow(row, index++, tokens)));
    };
    renderRows(this.entriesEl, rows);
    renderRows(this.actionsEl, actions);
    this.entriesEl.hidden = rows.length === 0;
    this.actionsEl.hidden = actions.length === 0;
    this.list.hidden = this.shown.length === 0;
    this.syncActive();
  }

  private renderRow(row: Exclude<Row, { type: "group" }>, index: number, tokens: readonly string[]): HTMLElement {
    const isAction = row.type === "action";
    const label = isAction ? row.label : row.entry.label;
    const detail = isAction ? row.detail : row.entry.detail;
    const terms = isAction ? [] : [...tokens];
    const element = renderElement("div", {
      class: `ls-quick-item${isAction ? " ls-consult-action" : ""}`, role: "option", id: `${this.id}-row-${index}`, "aria-selected": "false",
      html: `${isAction ? renderIcon(row.icon) : ""}<span class="label">${renderHighlightedHtml(label, terms)}</span>${detail ? `<span class="desc">${renderHighlightedHtml(detail, terms)}</span>` : ""}`,
    });
    // The input keeps focus while the mouse picks a row.
    element.addEventListener("mousedown", (event) => event.preventDefault());
    element.addEventListener("mousemove", () => { if (this.active !== index) { this.setActive(index); } });
    element.addEventListener("click", () => this.activate(index));
    return element;
  }

  private setActive(index: number): void {
    this.active = index;
    this.syncActive();
  }

  private syncActive(): void {
    const rows = this.list.querySelectorAll<HTMLElement>('[role="option"]');
    rows.forEach((row, index) => {
      row.classList.toggle("active", index === this.active);
      row.setAttribute("aria-selected", String(index === this.active));
    });
    const current = rows[this.active];
    if (current) { this.input.setAttribute("aria-activedescendant", current.id); current.scrollIntoView?.({ block: "nearest" }); }
    else { this.input.removeAttribute("aria-activedescendant"); }
  }

  private activate(index: number): void {
    const row = this.shown[index];
    if (this.done || !row) { return; }
    if (row.type === "entry") { this.pick(row.entry); } else { row.run(); }
  }

  private fail(error: unknown): void {
    this.setStatus(errorSentence(error), true);
    this.options.onError?.(error);
  }

  private async load(): Promise<void> {
    const seq = ++this.seq;
    this.rows = [];
    this.canBrowse = false;
    this.active = 0;
    this.setStatus("Listing…");
    try {
      const value = await askConsult(this.options.client, { kind: "list", what: this.kind });
      if (this.done || seq !== this.seq) { return; }
      if (value.kind !== "entries") { throw new Error("The host answered the list with something else."); }
      this.rows = groupEntries(value.entries);
      this.canBrowse = value.canBrowse;
      this.setStatus(value.entries.length === 0 && !value.canBrowse ? "Nothing to consult here." : "");
    } catch (error) {
      if (this.done || seq !== this.seq) { return; }
      this.fail(error);
    }
  }

  private async browse(): Promise<void> {
    const seq = this.seq;
    try {
      const value = await askConsult(this.options.client, { kind: "browse" });
      if (this.done || seq !== this.seq) { return; }
      if (value.kind !== "picked") { throw new Error("The host answered Browse with something else."); }
      if (value.entry) { this.pick(value.entry); } else { this.setStatus(""); }
    } catch (error) {
      if (this.done || seq !== this.seq) { return; }
      this.fail(error);
    }
  }

  private pick(entry: ConsultEntry): void {
    if (this.done) { return; }
    this.close();
    this.options.onPick(entry);
  }
}

/** Opens the chooser; `close()` removes it without picking. */
export function openConsultChooser(options: ConsultChooserOptions): { close(): void } {
  const chooser = new ConsultChooser(options);
  return { close: () => chooser.close() };
}
