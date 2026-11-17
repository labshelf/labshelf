// What a host remembers of how a note is shown (plan D9, D15; note-tools D5): the collapsed cells and sections, the Advanced switch, whether the outline is
// open and the Tools column (open, width, shown tab) with the note's style. View state only, never the document.
const MAX_ENTRIES = 500;

/** The tabs of the Tools column. */
export const TOOLS_TABS = ["format", "console"] as const;
export type ToolsTab = (typeof TOOLS_TABS)[number];
/** The looks a note can take from the Format tab: the default, an article (serif, numbered headings), compact (tighter, outputs smaller). */
export const NOTE_STYLES = ["clean", "article", "compact"] as const;
export type NoteStyle = (typeof NOTE_STYLES)[number];

/** The Tools column of a notes file: open, its width in px (0 = the default width), its shown tab, and the note's style. */
export interface NoteToolsState { readonly tools: boolean; readonly toolsWidth: number; readonly toolsTab: ToolsTab; readonly noteStyle: NoteStyle }

/** The collapsed cells (fold keys), the collapsed sections (section keys), the Advanced switch, the open outline panel and the Tools column of one note item. */
export interface NoteViewState extends NoteToolsState { readonly cells: readonly string[]; readonly sections: readonly string[]; readonly advanced: boolean; readonly outline: boolean }

/** The host's store of view state, keyed per note and item (`${noteKey}\n${itemId}`); `load` returns whatever was saved, unchecked. */
export interface QmdViewStatePort { load(key: string): unknown; save(key: string, state: NoteViewState): void }

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string").slice(0, MAX_ENTRIES) : [];

/**
 * Whatever a store hands back as a NoteViewState: string-only entries, at most 500 of each list, advanced, outline and tools false unless they are true
 * (a `reading` flag saved before the Advanced switch is dropped), toolsWidth a rounded positive number else 0, toolsTab and noteStyle known values else
 * 'format' and 'clean' (a tab of an earlier column, such as 'run', reads as 'format').
 */
export function normaliseNoteViewState(value: unknown): NoteViewState {
  const record = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const width = record.toolsWidth;
  return {
    cells: strings(record.cells), sections: strings(record.sections), advanced: record.advanced === true, outline: record.outline === true,
    tools: record.tools === true,
    toolsWidth: typeof width === "number" && Number.isFinite(width) && width > 0 ? Math.round(width) : 0,
    toolsTab: (TOOLS_TABS as readonly unknown[]).includes(record.toolsTab) ? (record.toolsTab as ToolsTab) : "format",
    noteStyle: (NOTE_STYLES as readonly unknown[]).includes(record.noteStyle) ? (record.noteStyle as NoteStyle) : "clean",
  };
}
