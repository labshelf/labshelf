// What a host remembers of how a note is shown (plan D9, D15; note-tools D5): the collapsed cells and sections, the Advanced switch, whether the outline is
// open and the Tools column's open state and width. View state only, never the document.
const MAX_ENTRIES = 500;

/** The Tools column of a notes file: open and its width in px (0 = the default width). */
export interface NoteToolsState { readonly tools: boolean; readonly toolsWidth: number }

/** The collapsed cells (fold keys), the collapsed sections (section keys), the Advanced switch, the open outline panel and the Tools column of one note item. */
export interface NoteViewState extends NoteToolsState { readonly cells: readonly string[]; readonly sections: readonly string[]; readonly advanced: boolean; readonly outline: boolean }

/** The host's store of view state, keyed per note and item (`${noteKey}\n${itemId}`); `load` returns whatever was saved, unchecked. */
export interface QmdViewStatePort { load(key: string): unknown; save(key: string, state: NoteViewState): void }

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string").slice(0, MAX_ENTRIES) : [];

/**
 * Whatever a store hands back as a NoteViewState: string-only entries, at most 500 of each list, advanced, outline and tools false unless they are true
 * (a `reading` flag saved before the Advanced switch and a `toolsTab` saved before the column lost its tabs are dropped), toolsWidth a rounded positive number else 0.
 */
export function normaliseNoteViewState(value: unknown): NoteViewState {
  const record = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const width = record.toolsWidth;
  return {
    cells: strings(record.cells), sections: strings(record.sections), advanced: record.advanced === true, outline: record.outline === true,
    tools: record.tools === true,
    toolsWidth: typeof width === "number" && Number.isFinite(width) && width > 0 ? Math.round(width) : 0,
  };
}
