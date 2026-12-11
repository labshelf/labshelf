// The marks of a talk's or poster's last build on its code: each line with a problem is tinted and gets a marker in the gutter, whose
// tooltip is the message. The marks move with the edits made after the build and are replaced by the next build's list.
import { RangeSet, StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutter, type DecorationSet } from "@codemirror/view";

/** One problem on a 1-based line of the editor's file. */
export interface DeckLineMark { line: number; severity: "error" | "warning"; message: string }

const setMarks = StateEffect.define<readonly DeckLineMark[]>();

class ProblemMarker extends GutterMarker {
  constructor(readonly severity: DeckLineMark["severity"], readonly message: string) { super(); }
  override eq(other: ProblemMarker): boolean { return other.severity === this.severity && other.message === this.message; }
  override toDOM(): HTMLElement {
    const mark = document.createElement("span");
    mark.className = `cm-deck-problem-mark cm-deck-problem-${this.severity}`;
    // The shape tells the two apart without the colour.
    mark.textContent = this.severity === "error" ? "✕" : "!";
    mark.title = this.message;
    mark.setAttribute("aria-label", this.message);
    return mark;
  }
}

interface MarkState { lines: DecorationSet; markers: RangeSet<GutterMarker> }

const NO_MARKS: MarkState = { lines: Decoration.none, markers: RangeSet.empty };

/** One mark per line: an error wins over a warning on the same line, and the tooltip lists every message of the line. */
function marksOf(state: EditorState, marks: readonly DeckLineMark[]): MarkState {
  const { doc } = state;
  const byLine = new Map<number, { severity: DeckLineMark["severity"]; messages: string[] }>();
  for (const mark of marks) {
    if (!Number.isInteger(mark.line) || mark.line < 1 || mark.line > doc.lines) continue;
    const label = `${mark.severity === "error" ? "Error" : "Warning"}: ${mark.message}`;
    const known = byLine.get(mark.line);
    if (!known) { byLine.set(mark.line, { severity: mark.severity, messages: [label] }); continue; }
    if (mark.severity === "error") known.severity = "error";
    if (!known.messages.includes(label)) known.messages.push(label);
  }
  const lines: Range<Decoration>[] = [];
  const markers: Range<GutterMarker>[] = [];
  for (const [line, { severity, messages }] of [...byLine].sort((a, b) => a[0] - b[0])) {
    const { from } = doc.line(line);
    const message = messages.join("\n");
    lines.push(Decoration.line({ class: `cm-deck-problem-line cm-deck-problem-${severity}`, attributes: { "data-problem": severity } }).range(from));
    markers.push(new ProblemMarker(severity, message).range(from));
  }
  return { lines: Decoration.set(lines), markers: RangeSet.of(markers) };
}

const marksField = StateField.define<MarkState>({
  create: () => NO_MARKS,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setMarks)) return effect.value.length ? marksOf(tr.state, effect.value) : NO_MARKS;
    return tr.docChanged ? { lines: value.lines.map(tr.changes), markers: value.markers.map(tr.changes) } : value;
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.lines),
    // Without a spacer the gutter has no width while no line is marked, so a file with no problems looks as before.
    gutter({ class: "cm-deck-problems", markers: (view) => view.state.field(field).markers }),
  ],
});

const marksTheme = EditorView.baseTheme({
  ".cm-deck-problems .cm-gutterElement": { padding: "0 var(--ls-space-1)", fontWeight: "700", cursor: "default" },
  ".cm-deck-problem-mark.cm-deck-problem-error": { color: "var(--ls-error)" },
  ".cm-deck-problem-mark.cm-deck-problem-warning": { color: "var(--ls-warning)" },
  ".cm-line.cm-deck-problem-error": { backgroundColor: "var(--ls-error-bg)", textDecoration: "underline wavy var(--ls-error)", textDecorationSkipInk: "none", textUnderlineOffset: "3px" },
  ".cm-line.cm-deck-problem-warning": { backgroundColor: "var(--ls-warning-bg)", textDecoration: "underline dotted var(--ls-warning)", textUnderlineOffset: "3px" },
});

export const deckProblemMarks: Extension = [marksField, marksTheme];

/** Replaces the marks with `marks` (none clears them); an editor without the extension ignores the call. */
export function setDeckProblemMarks(view: EditorView, marks: readonly DeckLineMark[]): void {
  if (!view.state.field(marksField, false)) return;
  view.dispatch({ effects: setMarks.of(marks) });
}

/** The marked lines as they are now (1-based, in order), with each line's severity and tooltip. */
export function readDeckProblemMarks(state: EditorState): DeckLineMark[] {
  const value = state.field(marksField, false);
  if (!value) return [];
  const found: DeckLineMark[] = [];
  const cursor = value.markers.iter();
  for (; cursor.value; cursor.next()) {
    const marker = cursor.value as ProblemMarker;
    found.push({ line: state.doc.lineAt(cursor.from).number, severity: marker.severity, message: marker.message });
  }
  return found;
}
