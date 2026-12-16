/**
 * Declares the library UI's state (the library from the last snapshot, what the host sent about single papers, the open folder, the list controls,
 * the selection, the citation map view) and holds the reactive store behind it. Views subscribe to slices with {@link LibraryViewStore.select}
 * and repaint only when their slice changes; the host's snapshots go through {@link LibraryViewStore.applySnapshot}.
 */
import { PAPERS_DIR, type FolderTreeNode, deriveEditedTags, type ReadingStatus } from "../../library/index.js";
import type { PaperRecord } from "../../model/index.js";
import type { SourceKind } from "../../sources/index.js";
import type {
  CitationMapState, PaperDetails, PaperFilesState, PaperStats, SimilarPaper, SourceUpdateResult, SourceVerifyResult, TextLayerJobView, LibraryUiSnapshot,
} from "../protocol/index.js";
import { DEFAULT_COLUMNS, type ListColumn } from "./prefs.js";

export type SortColumn = "title" | "creator" | "venue" | "year" | "lastRead" | "status";
export type SortDir = 1 | -1;
/** The Library's places: every paper not in the Trash, or the papers moved to the Trash. */
export type LibraryPlace = "papers" | "trash";

/** What the host last said about a repo's newer commit or a dataset's files; "busy" while it looks. */
export interface SourceCheckState {
  update?: "busy" | SourceUpdateResult;
  verify?: "busy" | SourceVerifyResult;
}

export interface LibraryViewState {
  folders: FolderTreeNode[];
  /** Every paper in the library not in the Trash; the views derive the folder scope. */
  papers: PaperRecord[];
  /** The papers in the Trash (trashedAt set), across all folders. */
  trashed: PaperRecord[];
  /** Which place the list shows. */
  place: LibraryPlace;
  /** Reading stats by paper id. */
  stats: Readonly<Record<string, PaperStats>>;
  /** "papers/foo/bar"-style path; "papers" is the library root. */
  folder: string;
  query: string;
  /** The one kind the list shows; null shows every kind. Ignored while the collection holds only papers. */
  kindFilter: SourceKind | null;
  sortKey: SortColumn;
  sortDir: SortDir;
  /** The optional columns the list shows, in display order. */
  columns: readonly ListColumn[];
  /** Replaced on every change so slice equality stays a reference check. */
  selected: ReadonlySet<string>;
  anchor: string | null;
  cursor: string | null;
  /** The paper whose files are shown; null when none is open. */
  open: string | null;
  /** File listings by paper id, as the host last sent them; loading until the reply arrives. */
  files: Readonly<Record<string, PaperFilesState | { status: "loading" }>>;
  /** True until the host sends the first snapshot. */
  loading: boolean;
  /** Record paths whose folder holds the paper's PDF. */
  pdfDirs: ReadonlySet<string>;
  /** Paper ids with a PDF search in flight. */
  pdfBusy: ReadonlySet<string>;
  /** OCR jobs by paper id. */
  jobs: Readonly<Record<string, TextLayerJobView>>;
  /** Per-paper data the detail pane asked for, by paper id. */
  details: Readonly<Record<string, PaperDetails>>;
  /** Similar papers by paper id; null while the host searches. */
  similar: Readonly<Record<string, SimilarPaper[] | null>>;
  /** The citation map shown in place of the paper list; null while the paper list shows. */
  citationMap: CitationMapState | null;
  /** Work ids of the missing works being imported from the citation map. */
  citationImporting: ReadonlySet<string>;
  /** Checks of repos and datasets by item id. */
  sourceChecks: Readonly<Record<string, SourceCheckState>>;
}

const INITIAL_VIEW_STATE: LibraryViewState = {
  folders: [],
  papers: [],
  trashed: [],
  place: "papers",
  stats: {},
  folder: PAPERS_DIR,
  query: "",
  kindFilter: null,
  sortKey: "title",
  sortDir: 1,
  columns: DEFAULT_COLUMNS,
  selected: new Set(),
  anchor: null,
  cursor: null,
  open: null,
  files: {},
  loading: true,
  pdfDirs: new Set(),
  pdfBusy: new Set(),
  jobs: {},
  details: {},
  similar: {},
  citationMap: null,
  citationImporting: new Set(),
  sourceChecks: {},
};

type SnapshotSlices = Pick<LibraryViewState, "folders" | "papers" | "trashed" | "pdfDirs" | "stats">;

/** The papers of the place the list shows: the Trash's in Trash, every other paper elsewhere. */
export function listPlacePapers(s: Pick<LibraryViewState, "place" | "papers" | "trashed">): PaperRecord[] {
  return s.place === "trash" ? s.trashed : s.papers;
}

/** Structural equality for JSON values. */
function sameJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const bk = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function samePapers(prev: LibraryViewState["papers"], next: LibraryViewState["papers"]): LibraryViewState["papers"] {
  const byId = new Map(prev.map((p) => [p.id, p]));
  const merged = next.map((p) => {
    const old = byId.get(p.id);
    return old && sameJson(old, p) ? old : p;
  });
  return merged.length === prev.length && merged.every((p, i) => p === prev[i]) ? prev : merged;
}

function samePdfDirs(prev: ReadonlySet<string>, next: string[]): ReadonlySet<string> {
  const set = new Set(next);
  return set.size === prev.size && [...set].every((d) => prev.has(d)) ? prev : set;
}

function sameStats(prev: LibraryViewState["stats"], next: LibraryUiSnapshot["stats"]): LibraryViewState["stats"] {
  const merged: Record<string, LibraryUiSnapshot["stats"][string]> = {};
  let changed = Object.keys(prev).length !== Object.keys(next).length;
  for (const [id, stat] of Object.entries(next)) {
    const old = prev[id];
    merged[id] = old && sameJson(old, stat) ? old : stat;
    if (merged[id] !== old) changed = true;
  }
  return changed ? merged : prev;
}

/** The snapshot's slices, reusing the state's objects wherever the content is equal. */
function mergeSnapshot(state: LibraryViewState, snapshot: LibraryUiSnapshot): SnapshotSlices {
  const live: PaperRecord[] = [];
  const trashed: PaperRecord[] = [];
  for (const p of snapshot.papers) (p.trashedAt ? trashed : live).push(p);
  return {
    folders: sameJson(state.folders, snapshot.folders) ? state.folders : snapshot.folders,
    papers: samePapers(state.papers, live),
    trashed: samePapers(state.trashed, trashed),
    pdfDirs: samePdfDirs(state.pdfDirs, snapshot.pdfDirs),
    stats: sameStats(state.stats, snapshot.stats),
  };
}

/**
 * Compares store slices one level deep: primitives, arrays and plain objects; Sets compare by reference.
 */
export function isShallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  }
  if (Array.isArray(a) || Array.isArray(b) || a instanceof Set || b instanceof Set) return false;
  const ak = Object.keys(a as Record<string, unknown>);
  const bk = Object.keys(b as Record<string, unknown>);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

type Listener<T> = (value: T) => void;
type Selector<T> = (state: LibraryViewState) => T;

export class LibraryViewStore {
  private state: LibraryViewState;
  private readonly listeners = new Set<{ select: Selector<unknown>; cb: Listener<unknown>; prev: unknown }>();

  constructor(initial: Partial<LibraryViewState> = {}) {
    this.state = { ...INITIAL_VIEW_STATE, ...initial };
  }

  /** Returns a shallow copy so callers cannot mutate internal state. */
  get(): LibraryViewState { return { ...this.state }; }

  /** Merges a partial update into state and notifies subscribers whose slice changed. */
  set(patch: Partial<LibraryViewState>): void {
    this.state = { ...this.state, ...patch };
    for (const entry of this.listeners) {
      const next = entry.select(this.state);
      if (!isShallowEqual(next, entry.prev)) {
        entry.prev = next;
        entry.cb(next);
      }
    }
  }

  /** Subscribes to a slice and calls the listener at once with its current value. Returns the unsubscribe function. */
  select<T>(selector: Selector<T>, listener: Listener<T>): () => void {
    const initial = selector(this.state);
    const entry = { select: selector as Selector<unknown>, cb: listener as Listener<unknown>, prev: initial as unknown };
    this.listeners.add(entry);
    listener(initial);
    return () => { this.listeners.delete(entry); };
  }

  /** Takes in a host snapshot; records equal to the ones held keep their identity. */
  applySnapshot(snapshot: LibraryUiSnapshot): void {
    this.set({ ...mergeSnapshot(this.state, snapshot), loading: false });
  }

  /** Shows a status change at once, before the host confirms it with the next snapshot. */
  applyStatus(ids: readonly string[], status: ReadingStatus): void {
    this.patchPapers(ids, (p) => (p.status === status ? p : { ...p, status }));
  }

  /** Shows a tag edit at once, before the host confirms it with the next snapshot. */
  applyTags(ids: readonly string[], add: readonly string[], remove: readonly string[]): void {
    this.patchPapers(ids, (p) => {
      const tags = deriveEditedTags(p.tags ?? [], add, remove);
      return tags.join("\n") === (p.tags ?? []).join("\n") ? p : { ...p, tags };
    });
  }

  /** Replaces the OCR jobs with the host's list. */
  setJobs(jobs: readonly TextLayerJobView[]): void {
    this.set({ jobs: Object.fromEntries(jobs.map((j) => [j.paperId, j])) });
  }

  /** Shows papers as queued for OCR at once, before the host reports its jobs. */
  queueJobs(ids: readonly string[]): void {
    const queued = ids.filter((id) => !this.state.jobs[id]).map((paperId): [string, TextLayerJobView] => [paperId, { paperId, phase: "queued" }]);
    if (queued.length) this.set({ jobs: { ...this.state.jobs, ...Object.fromEntries(queued) } });
  }

  /** Keeps what the host sent about one paper. */
  setDetails(id: string, details: PaperDetails): void {
    this.set({ details: { ...this.state.details, [id]: details } });
  }

  /** Keeps a paper's similar papers; null marks a search in flight. */
  setSimilar(id: string, items: SimilarPaper[] | null): void {
    this.set({ similar: { ...this.state.similar, [id]: items } });
  }

  /** Keeps the outcome of one check of a source, or marks it as running. */
  setSourceCheck(id: string, patch: SourceCheckState): void {
    this.set({ sourceChecks: { ...this.state.sourceChecks, [id]: { ...this.state.sourceChecks[id], ...patch } } });
  }

  /** Forgets a newer commit that has just been added. */
  clearSourceUpdate(id: string): void {
    const { update: _update, ...rest } = this.state.sourceChecks[id] ?? {};
    this.set({ sourceChecks: { ...this.state.sourceChecks, [id]: rest } });
  }

  /** Marks a paper's PDF search as running or done. */
  setPdfBusy(id: string, busy: boolean): void {
    const next = new Set(this.state.pdfBusy);
    if (busy) next.add(id); else next.delete(id);
    this.set({ pdfBusy: next });
  }

  /** Selects exactly one paper and makes it the anchor and cursor. */
  selectOnly(id: string): void {
    this.set({ selected: new Set([id]), anchor: id, cursor: id });
  }

  /** Toggles one paper in the selection (Cmd/Ctrl-click). */
  toggleSelected(id: string): void {
    const next = new Set(this.state.selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    this.set({ selected: next, anchor: id, cursor: id });
  }

  /** Selects the run of `order` between the anchor and `toId` (Shift-click / Shift-arrow). */
  selectRange(order: readonly string[], toId: string): void {
    const a = this.state.anchor ? order.indexOf(this.state.anchor) : -1;
    const b = order.indexOf(toId);
    if (a === -1 || b === -1) { this.selectOnly(toId); return; }
    this.set({ selected: new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1)), cursor: toId });
  }

  /** Clears the selection, anchor and cursor. */
  clearSelection(): void {
    if (this.state.selected.size === 0 && !this.state.cursor) return;
    this.set({ selected: new Set(), anchor: null, cursor: null });
  }

  /** Shows the files of a paper and closes the one open before; null closes them. Opening a paper marks its files as loading. */
  openPaper(id: string | null): void {
    if (id === this.state.open) return;
    if (id === null) { this.set({ open: null }); return; }
    this.set({ open: id, files: { ...this.state.files, [id]: { status: "loading" } } });
  }

  /** Keeps the file listing the host sent for a paper. */
  setFiles(id: string, state: PaperFilesState): void {
    this.set({ files: { ...this.state.files, [id]: state } });
  }

  /** Shows a place and clears the selection; closes the citation map. */
  setPlace(place: LibraryPlace): void {
    if (place === this.state.place) return;
    this.set({ place, selected: new Set(), anchor: null, cursor: null, open: null, citationMap: null });
  }

  /** Opens a folder in All papers and resets the search, the status tab, the No text filter and the selection; closes the citation map. */
  openFolder(path: string): void {
    if (this.state.place !== "papers") {
      this.set({ place: "papers", folder: path, query: "", selected: new Set(), anchor: null, cursor: null, open: null, citationMap: null });
      return;
    }
    if (path === this.state.folder) {
      if (this.state.citationMap) this.set({ citationMap: null });
      return;
    }
    this.set({ folder: path, query: "", selected: new Set(), anchor: null, cursor: null, citationMap: null });
  }

  /** Narrows the list to the papers with this tag, */
  searchTag(tag: string): void {
    this.set({ query: createTagQuery(tag) });
  }

  /** Shows the citation map in place of the paper list; null goes back to the paper list. */
  showCitationMap(state: CitationMapState | null): void {
    this.set({ citationMap: state, citationImporting: new Set() });
  }

  /** Marks a missing work's import as running or done. */
  setCitationImporting(workId: string, busy: boolean): void {
    const next = new Set(this.state.citationImporting);
    if (busy) next.add(workId); else next.delete(workId);
    this.set({ citationImporting: next });
  }

  /** Drops an imported work from the citation map. */
  removeMissingWork(workId: string): void {
    const shown = this.state.citationMap;
    const importing = new Set(this.state.citationImporting);
    importing.delete(workId);
    if (shown?.status !== "ready") { this.set({ citationImporting: importing }); return; }
    const map = { ...shown.map, missing: shown.map.missing.filter((w) => w.workId !== workId) };
    this.set({ citationMap: { status: "ready", map }, citationImporting: importing });
  }

  private patchPapers(ids: readonly string[], change: (p: PaperRecord) => PaperRecord): void {
    const wanted = new Set(ids);
    const papers = this.state.papers.map((p) => (wanted.has(p.id) ? change(p) : p));
    const trashed = this.state.trashed.map((p) => (wanted.has(p.id) ? change(p) : p));
    const patch: Partial<LibraryViewState> = {};
    if (papers.some((p, i) => p !== this.state.papers[i])) patch.papers = papers;
    if (trashed.some((p, i) => p !== this.state.trashed[i])) patch.trashed = trashed;
    if (patch.papers || patch.trashed) this.set(patch);
  }
}

const fieldTerms = (field: string, text: string): string =>
  text.toLowerCase().split(/\s+/).filter(Boolean).map((w) => `${field}:${w}`).join(" ");

/** Papers tagged `tag`; a tag of several words is quoted so it matches as one tag. */
export function createTagQuery(tag: string): string {
  // The query language has no escape for a quote, so quotes inside a tag are dropped.
  const name = tag.toLowerCase().replace(/"/g, "").split(/\s+/).filter(Boolean).join(" ");
  return name.includes(" ") ? `tag:"${name}"` : name ? `tag:${name}` : "";
}

/** Papers by an author, from their family name. */
export function createAuthorQuery(family: string): string {
  return fieldTerms("author", family);
}

/** Papers mentioning a keyword anywhere. */
export function createKeywordQuery(keyword: string): string {
  return keyword.toLowerCase();
}
