// The code of the open file: CodeMirror's read-only view with whole-line selection from the line numbers, and a mark where notes are.
import { defaultKeymap } from "@codemirror/commands";
import { EditorSelection, RangeSet, StateEffect, StateField, type Extension, type Text } from "@codemirror/state";
import { EditorView, GutterMarker, gutter, keymap, lineNumbers } from "@codemirror/view";
import { renderElement, renderIcon } from "../../ui/dom/index.js";
import { createCodeView } from "../../writing/dom/sourceEditor/codeView.js";
import type { LineRange } from "../anchors/index.js";
import type { ViewerNote } from "../viewer/protocol.js";
import { formatNoteCount } from "./viewerText.js";

export interface CodePaneHandlers {
  onSelect(lines: LineRange | undefined): void;
  onMark(noteId: string): void;
}

export interface CodePane {
  setNotes(notes: readonly ViewerNote[]): void;
  /** Selects whole lines and scrolls to them, without taking the focus. */
  reveal(lines: LineRange): void;
  focus(): void;
  /** Where the reader is, to give back as `place` when the file is opened again. */
  place(): CodePlace;
  destroy(): void;
}

export interface CodePlace { length: number; anchor: number; head: number; scroll: StateEffect<unknown> }

const setMarks = StateEffect.define<RangeSet<GutterMarker>>();
const marksField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update: (marks, tr) => tr.effects.reduce((now, effect) => (effect.is(setMarks) ? effect.value : now), marks),
});

class NoteMark extends GutterMarker {
  constructor(readonly notes: readonly ViewerNote[]) { super(); }
  override eq(other: NoteMark): boolean {
    return other.notes.length === this.notes.length && other.notes.every((note, i) => note.id === this.notes[i]!.id && note.attached === this.notes[i]!.attached);
  }
  override toDOM(): HTMLElement {
    const differs = this.notes.some((note) => !note.attached);
    const title = `${formatNoteCount(this.notes.length)}${differs ? ", written on a different text" : ""}`;
    return renderElement("span", { class: `sv-note-mark${differs ? " differs" : ""}`, title, "data-note": this.notes[0]!.id, html: renderIcon("note") });
  }
}

function createMarks(doc: Text, notes: readonly ViewerNote[]): RangeSet<GutterMarker> {
  const byLine = new Map<number, ViewerNote[]>();
  for (const note of notes) {
    if (note.lines.start < 1 || note.lines.start > doc.lines) continue;
    byLine.set(note.lines.start, [...(byLine.get(note.lines.start) ?? []), note]);
  }
  return RangeSet.of([...byLine].map(([line, on]) => new NoteMark(on).range(doc.line(line).from)), true);
}

/** The whole lines from one line to another, the line break after the last one included, so an empty line can be selected too. */
function selectLines(doc: Text, from: number, to: number): EditorSelection {
  const first = doc.line(Math.min(from, to));
  const last = doc.line(Math.max(from, to));
  const end = Math.min(last.to + 1, doc.length);
  return from <= to ? EditorSelection.single(first.from, end) : EditorSelection.single(end, first.from);
}

/** The lines a selection touches; one that ends at the start of a line does not touch it. */
function readLines(view: EditorView): LineRange | undefined {
  const { from, to, empty } = view.state.selection.main;
  if (empty) return undefined;
  const { doc } = view.state;
  const start = doc.lineAt(from).number;
  const last = doc.lineAt(to);
  return { start, end: last.from === to && last.number > start ? last.number - 1 : last.number };
}

/** The line a selection was started on; one made upwards starts after its last line's break. */
function anchorLine(view: EditorView): number {
  const { anchor, head } = view.state.selection.main;
  const line = view.state.doc.lineAt(anchor);
  return anchor > head && line.from === anchor ? line.number - 1 : line.number;
}

/** Selects lines from the line numbers: a click one line, Shift-click and a drag a range. */
function lineSelection(): { extension: Extension; release(): void } {
  let anchor = 1;
  let release = (): void => {};
  const down = (view: EditorView, at: number, event: Event): boolean => {
    const mouse = event as MouseEvent;
    if (mouse.button !== 0) return false;
    const { doc } = view.state;
    const line = doc.lineAt(at).number;
    anchor = mouse.shiftKey ? anchorLine(view) : line;
    view.dispatch({ selection: selectLines(doc, anchor, line) });
    view.focus();
    const move = (next: MouseEvent): void => {
      const block = view.lineBlockAtHeight(next.clientY - view.documentTop);
      view.dispatch({ selection: selectLines(doc, anchor, doc.lineAt(block.from).number) });
    };
    release = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", release); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", release);
    mouse.preventDefault();
    return true;
  };
  return { extension: lineNumbers({ domEventHandlers: { mousedown: (view, line, event) => down(view, line.from, event) } }), release: () => release() };
}

export function mountCodePane(host: HTMLElement, file: { path: string; text: string }, handlers: CodePaneHandlers, place?: CodePlace): CodePane {
  const lines = lineSelection();
  const marks = gutter({
    class: "sv-note-gutter",
    markers: (view) => view.state.field(marksField),
    domEventHandlers: {
      click(_view, _line, event) {
        const id = (event.target as Element).closest<HTMLElement>("[data-note]")?.dataset.note;
        if (id !== undefined) handlers.onMark(id);
        return id !== undefined;
      },
    },
  });
  const view = createCodeView(host, {
    path: file.path, text: file.text, readOnly: true, label: `${file.path}, read only`,
    extensions: [
      marksField, marks, lines.extension, keymap.of(defaultKeymap),
      // A view that is not editable takes no focus by itself, and the keys that select lines need it.
      EditorView.contentAttributes.of({ tabindex: "0", role: "textbox", "aria-readonly": "true", "aria-multiline": "true" }),
      EditorView.updateListener.of((update) => { if (update.selectionSet) handlers.onSelect(readLines(update.view)); }),
    ],
  });
  if (place?.length === view.state.doc.length) view.dispatch({ selection: { anchor: place.anchor, head: place.head }, effects: place.scroll });
  const clamp = (line: number): number => Math.min(Math.max(line, 1), view.state.doc.lines);
  return {
    setNotes(notes) { view.dispatch({ effects: setMarks.of(createMarks(view.state.doc, notes)) }); },
    reveal(range) {
      const selection = selectLines(view.state.doc, clamp(range.start), clamp(range.end));
      view.dispatch({ selection, effects: EditorView.scrollIntoView(selection.main.from, { y: "center" }) });
    },
    focus: () => view.focus(),
    place: () => ({ length: view.state.doc.length, anchor: view.state.selection.main.anchor, head: view.state.selection.main.head, scroll: view.scrollSnapshot() }),
    destroy() { lines.release(); view.destroy(); },
  };
}
