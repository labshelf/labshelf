// The selection popup of the source editor, in the shared pill: on a selection, fixed actions (Comment, View in PDF), actions that depend on what is selected and
// a ⋯ menu that holds the formatting; its right-click menu holds the clipboard rows, the same actions, Format ▸ and Insert ▸;
// on a press held in place, View in PDF and the insertions that fit where the click landed, or the actions of the citation, reference or drawing clicked. It also builds
// the menu of the insert strip between blocks (insertGap.ts): a comment on the block above and the insertions of a new line there.
import { startCompletion } from "@codemirror/autocomplete";
import { Compartment, EditorSelection, Prec, type EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import {
  DEFAULT_SELECTION_POPUP, SELECTION_POPUP_BUTTON_INFO, SELECTION_POPUP_INSERTS, SELECTION_POPUP_MARKERS, deriveDisplayMath, deriveExtractPath, deriveIncludeLine, deriveInsertGaps,
  deriveInsertContext, deriveListItem, deriveMarkerWrap, derivePapersByCiteKey, deriveSelectionContext, deriveTableRow, findLabelOccurrences,
  type InsertDefinition, type PaperRecord, type ProjectLabel, type SelectionContext, type SelectionPopupButtonId, type SelectionPopupPrefs,
} from "../../../index.js";
import {
  editMenuEntries, renderElement, renderPillBar, runClipboardCommand, showMenu, showToast, trackPressAndHold, type IconName, type MenuEntry, type MenuTreeEntry, type PillButton,
} from "../../../ui/dom/index.js";
import { findFigureSpans } from "./drawingBlocks.js";
import { insertTemplate } from "./formatting.js";
import { createInsertGap } from "./insertGap.js";
import { showInOpenEditor } from "./openEditors.js";
import { reviewEdit } from "./review.js";
import { closePopup, dispatchEdit, openPopup, popupField, type PopupState } from "./selectionPopupDialog.js";
import { wrapInEnvironment } from "./shortcuts.js";
import type { SourceLanguage } from "./formatting.js";

export interface SelectionPopupDeps {
  language: SourceLanguage;
  projectId: string;
  path: string;
  /** Opens the Add comment popover on the range, quoting it unless `quote` is false; without it there is no Comment button or strip entry. */
  comment?(range: { start: number; end: number }, quote?: boolean): void;
  /** Shows the 1-based line in the compiled PDF; without it there is no View in PDF button. */
  showInPdf?(line: number): void;
  papers(): Promise<readonly PaperRecord[]>;
  openPaper?(paperId: string): void;
  openNotes?(paperId: string): void;
  /** Cite from Library at the cursor; without it neither the overflow menu nor a click offers Cite…. */
  citeFromLibrary?(): void;
  /** The host's Insert Table, Insert Image and Insert Symbol, which a click on a blank line (Symbol: also in math) offers; each is absent without it. */
  inserts?: SourceInserts;
  /** The project's LaTeX labels, for going to a label of another file and counting its references there. */
  labels(): readonly ProjectLabel[];
  files: { list(): Promise<string[]>; read(path: string): Promise<string>; write(path: string, text: string): Promise<void> };
  /** Opens a project file in a tab, for a label defined in another file; without it Go to label stays in this file. */
  openFile?(path: string): void;
  editDrawing?(at: number): void;
  /** The right-click Paste of the clipboard's text, written as a paste of LabShelf's payload is; without it the text goes in as it is. */
  paste?(view: EditorView, text: string): Promise<void>;
  /** Opens the Customize Selection Popup dialog; without it the overflow menu has no such entry. */
  customize?(): void;
}

/** The host actions a click can insert with; VS Code passes its toolbar's, the browser its source tab's. */
export interface SourceInserts { table?(): void; image?(): void; symbol?(): void }

const ANY_DELAY_MS = 400;

interface Button { id: string; label: string; icon: IconName; run(view: EditorView): void }

function wrapButton(language: SourceLanguage, id: SelectionPopupButtonId, icon: IconName): Button | undefined {
  const markers = SELECTION_POPUP_MARKERS[language][id];
  if (!markers) return undefined;
  return {
    id, label: SELECTION_POPUP_BUTTON_INFO[id].label, icon,
    run: (view) => {
      const { from, to } = view.state.selection.main;
      const { text, cursor } = deriveMarkerWrap(markers, view.state.sliceDoc(from, to));
      dispatchEdit(view, { from, to, insert: text }, cursor === undefined ? EditorSelection.single(from, from + text.length) : EditorSelection.single(from + cursor));
    },
  };
}

const FORMAT_ICONS: Partial<Record<SelectionPopupButtonId, IconName>> = {
  emphasis: "italic", bold: "bold", math: "sigma", code: "code", mathBold: "bold", mathUpright: "text-box", mathText: "edit", mathDelimiters: "function-square",
};
const PROSE_FORMATS = ["emphasis", "bold", "math", "code"] as const;
const MATH_FORMATS = ["mathBold", "mathUpright", "mathText", "mathDelimiters"] as const;
const OVERFLOW_WRAPS = ["underline", "footnote", "quotes", "smallCaps"] as const;

/** Replaces the popup's buttons with a one-line input; Enter runs `done` with the text, Escape closes the popup. */
function askInline(view: EditorView, dom: HTMLElement, label: string, value: string, done: (text: string) => void): void {
  const input = renderElement("input", { class: "ls-selection-popup-input", type: "text", "aria-label": label, value });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); const text = input.value.trim(); if (text) done(text); }
    else if (event.key === "Escape") { event.preventDefault(); view.dispatch({ effects: closePopup.of(null) }); view.focus(); }
  });
  dom.replaceChildren(renderElement("span", { class: "ls-selection-popup-label", text: label }), input);
  input.focus();
  input.select();
}

export interface SelectionPopup {
  extension: Extension;
  /** The popup's settings now, and applying new ones at once. */
  control: { get(): SelectionPopupPrefs; set(next: SelectionPopupPrefs): void };
}

/** The popup of one editor: its buttons, triggers and keys. */
class SelectionPopupController implements SelectionPopup {
  private prefs: SelectionPopupPrefs;
  private citeKeys: ReadonlySet<string> = new Set();
  private papers: ReadonlyMap<string, PaperRecord> = new Map();
  private readonly compartment = new Compartment();
  readonly extension: Extension;
  readonly control: SelectionPopup["control"] = {
    get: () => this.prefs,
    set: (next) => {
      this.prefs = { ...next, hidden: [...next.hidden] };
      this.getView()?.dispatch({ effects: [this.compartment.reconfigure(this.triggers(this.prefs)), closePopup.of(null)] });
    },
  };

  constructor(private readonly deps: SelectionPopupDeps, initial: SelectionPopupPrefs, private readonly getView: () => EditorView | undefined) {
    this.prefs = initial;
    this.loadPapers();
    const tooltips = showTooltip.compute([popupField], (state): Tooltip | null => {
      const popup = state.field(popupField);
      if (!popup) return null;
      return { pos: popup.from, above: true, arrow: false, create: (v) => ({ dom: this.renderPopup(v, popup), offset: { x: 0, y: 6 } }) };
    });
    const keys = Prec.high(keymap.of([
      // Mod-. opens the popup whatever the settings say.
      { key: "Mod-.", preventDefault: true, run: (v) => this.openHere(v) },
      { key: "Escape", run: (v) => { if (!v.state.field(popupField)) return false; v.dispatch({ effects: closePopup.of(null) }); return true; } },
    ]));
    this.extension = [popupField, tooltips, keys, this.compartment.of(this.triggers(this.prefs)), createInsertGap(deps.language, (v, line) => this.gapEntries(v, line))];
  }

  private loadPapers(): void {
    void this.deps.papers().then((list) => { this.papers = derivePapersByCiteKey(list); this.citeKeys = new Set(this.papers.keys()); }).catch(() => undefined);
  }

  private contextOf(state: EditorState, from: number, to: number): SelectionContext {
    return deriveSelectionContext(this.deps.language, state.doc.toString(), from, to, { citeKeys: this.citeKeys });
  }

  private drawingAt(state: EditorState, pos: number): boolean {
    return this.deps.language === "latex" && this.deps.editDrawing !== undefined && findFigureSpans(state.doc.toString()).some((span) => pos >= span.from && pos <= span.to);
  }

  private shown(id: string): boolean { return !this.prefs.hidden.includes(id); }

  private fixedButtons(state: EditorState, popup: PopupState): Button[] {
    const { deps } = this;
    return [
      ...(deps.comment && popup.mode === "selection" && this.shown("comment") ? [{ id: "comment", label: "Comment", icon: "message" as const, run: (v: EditorView) => { v.dispatch({ effects: closePopup.of(null) }); deps.comment!({ start: popup.from, end: popup.to }); } }] : []),
      ...(deps.showInPdf && deps.language === "latex" && this.shown("viewInPdf") ? [{ id: "viewInPdf", label: "View in PDF", icon: "target" as const, run: (v: EditorView) => { v.dispatch({ effects: closePopup.of(null) }); deps.showInPdf!(state.doc.lineAt(popup.from).number); } }] : []),
    ];
  }

  /** The buttons of a citation: open the paper or its notes, choose the page. */
  private citationButtons(citation: NonNullable<SelectionContext["citation"]>, readOnly: boolean): Button[] {
    const { deps } = this;
    const buttons: Button[] = [];
    const paper = this.papers.get(citation.key);
    if (paper && deps.openPaper) buttons.push({ id: "openPaper", label: "Open paper", icon: "book-open", run: (v) => { v.dispatch({ effects: closePopup.of(null) }); deps.openPaper!(paper.id); } });
    if (paper && deps.openNotes) buttons.push({ id: "paperNotes", label: "Paper notes", icon: "file-text", run: (v) => { v.dispatch({ effects: closePopup.of(null) }); deps.openNotes!(paper.id); } });
    if (!readOnly) buttons.push({ id: "page", label: "Page…", icon: "file", run: (v) => {
      const { page } = citation;
      if (page.kind === "select") { v.dispatch({ selection: EditorSelection.single(page.from, page.to), effects: closePopup.of(null) }); v.focus(); }
      else dispatchEdit(v, { from: page.at, to: page.at, insert: page.text }, { anchor: page.cursor });
    } });
    return buttons;
  }

  /** The buttons of a reference: go to its label, rename it. */
  private referenceButtons(reference: NonNullable<SelectionContext["reference"]>, readOnly: boolean): Button[] {
    const buttons: Button[] = [{ id: "goToLabel", label: "Go to label", icon: "arrow-right", run: (v) => this.goToLabel(v, reference.name) }];
    if (!readOnly) buttons.push({ id: "renameLabel", label: "Rename label", icon: "edit", run: (v) => {
      const dom = v.dom.querySelector<HTMLElement>(".ls-selection-popup");
      if (dom) askInline(v, dom, "New label", reference.name, (name) => this.renameLabel(v, reference.name, name));
    } });
    return buttons;
  }

  /** The buttons of a multi-line selection: extract it to a file, wrap it in an environment. */
  private multilineButtons(popup: PopupState): Button[] {
    const { deps } = this;
    const buttons: Button[] = [{ id: "extractFile", label: "Extract to file…", icon: "file-minus", run: (v) => {
      const dom = v.dom.querySelector<HTMLElement>(".ls-selection-popup");
      if (dom) askInline(v, dom, "File name", deriveExtractPath(deps.language, v.state.sliceDoc(popup.from, popup.to)), (path) => { void this.extractToFile(v, popup, path); });
    } }];
    if (deps.language === "latex") buttons.push({ id: "wrapEnvironment", label: "Wrap in environment…", icon: "box", run: (v) => { v.dispatch({ effects: closePopup.of(null) }); wrapInEnvironment(v); v.focus(); } });
    return buttons;
  }

  private contextualButtons(state: EditorState, popup: PopupState, context: SelectionContext, readOnly: boolean): Button[] {
    if (!this.prefs.contextual || popup.mode === "click") return [];
    const { deps } = this;
    const { citation, reference, inlineMath } = context;
    return [
      ...(citation ? this.citationButtons(citation, readOnly) : []),
      ...(reference ? this.referenceButtons(reference, readOnly) : []),
      ...(inlineMath && !readOnly ? [{ id: "toDisplay", label: "To display", icon: "sigma-block" as const, run: (v: EditorView) => dispatchEdit(v, deriveDisplayMath(deps.language, v.state.doc.toString(), inlineMath)) }] : []),
      ...(context.kind === "multiline" && !readOnly ? this.multilineButtons(popup) : []),
      ...(!readOnly && this.drawingAt(state, popup.from) ? [{ id: "editDrawing", label: "Edit drawing", icon: "draw-pencil" as const, run: (v: EditorView) => { v.dispatch({ effects: closePopup.of(null) }); deps.editDrawing!(popup.from); } }] : []),
    ];
  }

  private goToLabel(v: EditorView, name: string): void {
    const { deps } = this;
    v.dispatch({ effects: closePopup.of(null) });
    const here = findLabelOccurrences(deps.language, v.state.doc.toString(), name).find((found) => found.definition);
    if (here) { v.dispatch({ selection: EditorSelection.single(here.from, here.to), effects: EditorView.scrollIntoView(here.from, { y: "center" }) }); v.focus(); return; }
    const elsewhere = deps.labels().find((label) => label.name === name && label.file !== deps.path);
    if (!elsewhere || !deps.openFile) { showToast(`No label ${name} in this file.`, "info"); return; }
    const file = elsewhere.file;
    deps.openFile(file);
    void deps.files.read(file).then((text) => {
      const found = findLabelOccurrences(deps.language, text, name).find((occurrence) => occurrence.definition);
      if (found) showInOpenEditor(deps.projectId, file, text.slice(0, found.from).split("\n").length - 1);
    }).catch(() => undefined);
  }

  private renameLabel(v: EditorView, from: string, to: string): void {
    if (to === from) { v.dispatch({ effects: closePopup.of(null) }); v.focus(); return; }
    const occurrences = findLabelOccurrences(this.deps.language, v.state.doc.toString(), from);
    v.dispatch({ changes: occurrences.map((found) => ({ from: found.from, to: found.to, insert: to })), effects: closePopup.of(null), userEvent: "input", annotations: reviewEdit.of(true) });
    v.focus();
    void this.countOtherReferences(from).then((count) => {
      if (count > 0) showToast(`${count} reference${count === 1 ? "" : "s"} to ${from} in other project files ${count === 1 ? "was" : "were"} left unchanged.`, "info");
    });
  }

  private async countOtherReferences(name: string): Promise<number> {
    const { deps } = this;
    const extension = deps.language === "typst" ? ".typ" : ".tex";
    try {
      const files = (await deps.files.list()).filter((file) => file.endsWith(extension) && file !== deps.path);
      const counts = await Promise.all(files.map(async (file) => findLabelOccurrences(deps.language, await deps.files.read(file), name).length));
      return counts.reduce((sum, count) => sum + count, 0);
    } catch { return 0; }
  }

  private async extractToFile(v: EditorView, popup: PopupState, path: string): Promise<void> {
    const { deps } = this;
    try {
      if ((await deps.files.list()).includes(path)) { showToast(`${path} already exists; choose another name.`, "error"); return; }
      await deps.files.write(path, `${v.state.sliceDoc(popup.from, popup.to)}\n`);
    } catch { showToast(`Could not write ${path}.`, "error"); return; }
    dispatchEdit(v, { from: popup.from, to: popup.to, insert: deriveIncludeLine(deps.language, path) });
  }

  private formattingButtons(context: SelectionContext, readOnly: boolean, popup: PopupState): Button[] {
    if (readOnly || popup.mode !== "selection") return [];
    const ids = context.kind === "prose" ? PROSE_FORMATS : context.kind === "math" ? MATH_FORMATS : [];
    return ids.filter((id) => this.shown(id)).flatMap((id) => wrapButton(this.deps.language, id, FORMAT_ICONS[id]!) ?? []);
  }

  /** Format ▸: the selection's formatting (prose or math), then the rarer prose wraps; empty off a selection or on read-only text. */
  private formatEntries(v: EditorView, context: SelectionContext, readOnly: boolean, popup: PopupState): MenuEntry[] {
    const wraps = context.kind === "prose" && !readOnly && popup.mode === "selection"
      ? OVERFLOW_WRAPS.filter((id) => this.shown(id)).flatMap((id) => wrapButton(this.deps.language, id, "edit") ?? [])
      : [];
    return [...this.formattingButtons(context, readOnly, popup), ...wraps].map((button) => ({ label: button.label, icon: button.icon, onSelect: () => button.run(v) }));
  }

  /**
   * The menu of the right click and of the pill's ⋯: the clipboard rows (right click only), the pill's own actions (right click only, since the pill shows
   * them), Format ▸ and Insert ▸ when they have rows, Cite… on a prose selection, and Customize popup….
   */
  private menuEntries(v: EditorView, popup: PopupState, rightClick: boolean): MenuTreeEntry[] {
    const { deps } = this;
    const { state } = v;
    const readOnly = state.readOnly;
    const context = this.contextOf(state, popup.from, popup.to);
    const selected = popup.mode === "selection";
    const clipboard = rightClick ? editMenuEntries({
      hasSelection: !state.selection.main.empty,
      copy: () => runClipboardCommand("copy"),
      ...(readOnly ? {} : {
        cut: () => runClipboardCommand("cut"),
        paste: (text: string) => {
          if (deps.paste) { void deps.paste(v, text); return; }
          const { from, to } = v.state.selection.main;
          dispatchEdit(v, { from, to, insert: text }, { anchor: from + text.length });
        },
      }),
      selectAll: () => { v.dispatch({ selection: { anchor: 0, head: v.state.doc.length } }); v.focus(); },
    }) : [];
    // From the right click the popup is not open, so an action that asks in the popup (Rename label, Extract to file) opens it first.
    const actions = rightClick ? [...this.fixedButtons(state, popup), ...this.contextualButtons(state, popup, context, readOnly)].map((button): MenuEntry => ({
      label: button.label, icon: button.icon, onSelect: () => { v.dispatch({ effects: openPopup.of(popup) }); button.run(v); },
    })) : [];
    const format = this.formatEntries(v, context, readOnly, popup);
    // A held press's pill already shows its insertions; the right click offers those of the caret.
    const inserts = rightClick && !selected ? this.insertButtons(state, { ...popup, mode: "click" }).map((button): MenuEntry => ({ label: button.label, icon: button.icon, onSelect: () => button.run(v) })) : [];
    const cite: MenuEntry[] = selected && !readOnly && context.kind === "prose" && deps.citeFromLibrary && this.shown("cite") ? [{ label: "Cite…", icon: "quote", onSelect: () => {
      v.dispatch({ selection: { anchor: popup.to }, effects: closePopup.of(null) });
      deps.citeFromLibrary!();
    } }] : [];
    const more: MenuTreeEntry[] = [
      ...(format.length > 0 ? [{ label: "Format", icon: "bold" as const, submenu: format }] : []),
      ...(inserts.length > 0 ? [{ label: "Insert", icon: "plus" as const, submenu: inserts }] : []),
      ...cite,
    ];
    const customize: MenuEntry[] = deps.customize && !(readOnly && !selected) ? [{ label: "Customize popup…", icon: "gear", onSelect: () => { v.dispatch({ effects: closePopup.of(null) }); deps.customize!(); } }] : [];
    const sections: MenuTreeEntry[][] = [clipboard, actions, more, customize].filter((section) => section.length > 0);
    return sections.flatMap((section, index) => (index === 0 ? section : ["separator" as const, ...section]));
  }

  /** Opens the right-click menu at the pointer; a right click off the selection first puts the caret where it landed, as the system's menu does. */
  private openContextMenu(event: MouseEvent, v: EditorView): void {
    const at = v.posAtCoords({ x: event.clientX, y: event.clientY });
    const { from, to } = v.state.selection.main;
    if (at !== null && (at < from || at > to)) v.dispatch({ selection: { anchor: at } });
    if (v.state.field(popupField)) v.dispatch({ effects: closePopup.of(null) });
    const main = v.state.selection.main;
    const popup: PopupState = main.empty ? this.tokenAt(v.state, main.head) ?? { from: main.head, to: main.head, mode: "click" } : { from: main.from, to: main.to, mode: "selection" };
    this.loadPapers();
    showMenu({ x: event.clientX, y: event.clientY }, this.menuEntries(v, popup, true));
  }

  /** The host action an insertion runs, undefined when the host has none. */
  private hostAction(insert: InsertDefinition, at: number): (() => void) | undefined {
    const { deps } = this;
    if (insert.run.kind !== "host") return undefined;
    const { action } = insert.run;
    if (action === "cite") return deps.citeFromLibrary;
    if (action === "figure") return deps.editDrawing && (() => deps.editDrawing!(at));
    return deps.inserts?.[action];
  }

  private insertButton(insert: InsertDefinition, at: number): Button | undefined {
    const { run } = insert;
    const host = this.hostAction(insert, at);
    if (run.kind === "host" && !host) return undefined;
    return { id: insert.id, label: insert.label, icon: insert.icon, run: (v) => {
      v.dispatch({ effects: closePopup.of(null) });
      if (host) host();
      else if (run.kind === "snippet") { insertTemplate(v, run.template, at, at); if (run.complete) startCompletion(v); }
      else {
        const edit = run.kind === "item" ? deriveListItem(this.deps.language, v.state.doc.toString(), at) : deriveTableRow(v.state.doc.toString(), at);
        dispatchEdit(v, edit, { anchor: edit.cursor });
      }
      v.focus();
    } };
  }

  /** The menu of the insert strip after the 1-based `line`: Comment on the block above, then what a new line there can hold. */
  private gapEntries(v: EditorView, line: number): MenuEntry[] {
    const { deps } = this;
    const { state } = v;
    const comment: MenuEntry[] = deps.comment ? [{ label: "Comment", icon: "message", onSelect: () => deps.comment!(blockAbove(deps.language, state, line), false) }] : [];
    if (state.readOnly) return comment;
    const context = deriveInsertContext(deps.language, state.doc.toString(), state.doc.line(line).to);
    // The strip opens a line of its own, so a gap after prose takes what a blank line does; inside a list or table, a new item or row.
    const where = context === "inline" ? "blankLine" : context;
    const inserts = where === undefined || where === "math" ? [] : SELECTION_POPUP_INSERTS[deps.language]
      .filter((insert) => insert.contexts.includes(where) && this.shown(insert.id) && (insert.run.kind !== "host" || this.hostAction(insert, 0) !== undefined))
      .map((insert): MenuEntry => ({ label: insert.label, icon: insert.icon, onSelect: () => this.insertInGap(v, insert, line) }));
    return [...comment, ...(comment.length > 0 && inserts.length > 0 ? ["separator" as const] : []), ...inserts];
  }

  /** Runs an insertion of the strip: a list item or table row after the line, else on a new line opened after it with its indentation. */
  private insertInGap(v: EditorView, insert: InsertDefinition, line: number): void {
    const { run } = insert;
    const end = v.state.doc.line(line);
    if (run.kind === "item" || run.kind === "row") {
      const edit = run.kind === "item" ? deriveListItem(this.deps.language, v.state.doc.toString(), end.to) : deriveTableRow(v.state.doc.toString(), end.to);
      dispatchEdit(v, edit, { anchor: edit.cursor });
      v.focus();
      return;
    }
    // After a paragraph the blank line stays between it and the new block.
    const blankAfter = line < v.state.doc.lines && v.state.doc.line(line + 1).text.trim() === "";
    const opened = `${blankAfter ? "\n\n" : "\n"}${/^\s*/.exec(end.text)![0]}`;
    const at = end.to + opened.length;
    dispatchEdit(v, { from: end.to, to: end.to, insert: opened }, { anchor: at });
    const host = this.hostAction(insert, at);
    if (host) host();
    else if (run.kind === "snippet") { insertTemplate(v, run.template, at, at); if (run.complete) startCompletion(v); }
    v.focus();
  }

  /** The insertions that fit where a click put the cursor; none on a read-only editor. */
  private insertButtons(state: EditorState, popup: PopupState): Button[] {
    if (popup.mode !== "click" || state.readOnly) return [];
    const { language } = this.deps;
    const context = deriveInsertContext(language, state.doc.toString(), popup.from);
    if (!context) return [];
    return SELECTION_POPUP_INSERTS[language].filter((insert) => insert.contexts.includes(context) && this.shown(insert.id)).flatMap((insert) => this.insertButton(insert, popup.from) ?? []);
  }

  private groupsOf(v: EditorView, popup: PopupState): { groups: Button[][]; entries: MenuTreeEntry[] } {
    const { state } = v;
    const readOnly = state.readOnly;
    const context = this.contextOf(state, popup.from, popup.to);
    return {
      groups: [this.fixedButtons(state, popup), this.contextualButtons(state, popup, context, readOnly), this.insertButtons(state, popup)],
      entries: this.menuEntries(v, popup, false),
    };
  }

  private renderPopup(v: EditorView, popup: PopupState): HTMLElement {
    const { groups, entries } = this.groupsOf(v, popup);
    const pill = groups.map((buttons): PillButton[] => buttons.map((button) => ({ label: button.label, icon: button.icon, run: () => button.run(v) })));
    const more: PillButton[] = entries.length > 0 ? [{ label: "More", icon: "more", run: (element) => showMenu(element, entries) }] : [];
    const label = popup.mode === "click" ? "Insert at the cursor" : "Selection actions";
    return renderPillBar([...pill, more], { label, pill: renderElement("div", { class: "ls-selection-popup" }) });
  }

  /**
   * Opens the popup unless it would be empty, as a click on a read-only Typst file would leave it. Opened by a selection or a held press (`auto`), it also
   * stays shut when its only button would be ⋯: the right click holds that menu.
   */
  private open(v: EditorView, popup: PopupState, auto = true): boolean {
    this.loadPapers();
    const { groups, entries } = this.groupsOf(v, popup);
    const noButtons = groups.every((buttons) => buttons.length === 0);
    if (noButtons && (auto || entries.length === 0)) return false;
    v.dispatch({ effects: openPopup.of(popup) });
    return true;
  }

  /** The token range a plain click opens the popup on: a citation key, a reference or label, or a drawing block. */
  private tokenAt(state: EditorState, pos: number): PopupState | undefined {
    const context = this.contextOf(state, pos, pos);
    const token = context.citation ?? context.reference;
    if (token) return { from: token.from, to: token.to, mode: "token" };
    return this.drawingAt(state, pos) ? { from: pos, to: pos, mode: "token" } : undefined;
  }

  /** The popup for the main selection: on the selected text, or on a cursor the click popup; Mod-. opens it even when only ⋯ would show. */
  private openHere(v: EditorView, auto = false): boolean {
    const { from, to, empty, head } = v.state.selection.main;
    return this.open(v, empty ? this.tokenAt(v.state, head) ?? { from: head, to: head, mode: "click" } : { from, to, mode: "selection" }, auto);
  }

  private triggers(current: SelectionPopupPrefs): Extension {
    let pointerDown = false;
    let pressed: EditorView | undefined;
    // A press held in place opens the insertions, or the actions of the citation, reference or drawing under it; a plain click only moves the cursor.
    const hold = trackPressAndHold(() => {
      const v = pressed;
      if (!v || !current.onClick) return;
      const { empty, head } = v.state.selection.main;
      if (empty) this.open(v, this.tokenAt(v.state, head) ?? { from: head, to: head, mode: "click" });
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handlers = EditorView.domEventHandlers({
      contextmenu: (event, v) => {
        if (!(event.target instanceof Node) || !v.contentDOM.contains(event.target)) return false;
        event.preventDefault();
        this.openContextMenu(event, v);
        return true;
      },
      mousedown: (event, v) => { pointerDown = true; pressed = v; hold.press(event, onText(v, event.target)); clearTimeout(timer); return false; },
      mouseup: (event, v) => {
        pointerDown = false;
        // Wait for CodeMirror to settle the selection of this press.
        setTimeout(() => {
          const { from, to, empty } = v.state.selection.main;
          if (!empty && (current.trigger === "any" || (current.trigger === "mouse" && event.detail === 1))) this.open(v, { from, to, mode: "selection" });
        }, 0);
        return false;
      },
      blur: (event, v) => {
        const next = (event as FocusEvent).relatedTarget;
        if (next instanceof Node && v.dom.querySelector(".ls-selection-popup")?.contains(next)) return false;
        if (v.state.field(popupField)) v.dispatch({ effects: closePopup.of(null) });
        return false;
      },
    });
    const keyboard = current.trigger === "any" ? EditorView.updateListener.of((update) => {
      if (!update.selectionSet || pointerDown || update.transactions.some((tr) => tr.effects.some((effect) => effect.is(closePopup)))) return;
      clearTimeout(timer);
      if (update.state.selection.main.empty) return;
      timer = setTimeout(() => { if (!pointerDown && !update.view.state.field(popupField)) this.openHere(update.view, true); }, ANY_DELAY_MS);
    }) : [];
    return [handlers, keyboard];
  }
}

/** The block that ends on the 1-based `line`: up to the blank line or the previous gap above it, without its leading indentation. */
function blockAbove(language: SourceLanguage, state: EditorState, line: number): { start: number; end: number } {
  const { doc } = state;
  const gaps = new Set(deriveInsertGaps(language, doc.toString()).map((gap) => gap.line));
  let first = line;
  while (first > 1 && doc.line(first - 1).text.trim() !== "" && !gaps.has(first - 1)) first -= 1;
  const top = doc.line(first);
  const last = doc.line(line);
  return { start: top.from + (top.text.length - top.text.trimStart().length), end: last.from + last.text.trimEnd().length };
}

/** A click on the text itself: not on a gutter, a widget or a button CodeMirror draws in the text (cite hover, figure button, note lens). */
function onText(v: EditorView, target: EventTarget | null): boolean {
  return target instanceof Element && v.contentDOM.contains(target) && !target.closest("[contenteditable=false], button, .cm-widgetBuffer");
}

/** The popup, its triggers and keys in a compartment, so the settings dialog applies at once. */
export function createSelectionPopup(deps: SelectionPopupDeps, initial: SelectionPopupPrefs = DEFAULT_SELECTION_POPUP, view: () => EditorView | undefined): SelectionPopup {
  return new SelectionPopupController(deps, initial, view);
}
