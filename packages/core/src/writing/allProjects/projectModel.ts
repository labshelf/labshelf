// Models the All projects page: its rows, detail pane, storage port, view state and derived groups, and the deadline text.
import type { ProjectSubmission, SourceMarkup } from "../project/index.js";

/** The page keeps each place apart: archived and trashed projects never mix with the others. */
export type ProjectPlace = "projects" | "archived" | "trash";

/** `earlier` is a PDF from before this session (`at` is its mtime); `never` is no PDF and no outcome. */
export type ProjectBuildState = "ok" | "warnings" | "failed" | "building" | "earlier" | "never";

export interface BuildMark {
  state: ProjectBuildState;
  /** Epoch ms of the outcome, or of the PDF for `earlier`. */
  at?: number;
}

/** `blank` is a manuscript and `notebook` an empty notebook; `ipynb` is a notebook made from a Jupyter file. */
export const CREATE_PROJECT_KINDS = ["blank", "notebook", "template", "ipynb", "folder"] as const;
export type CreateProjectKind = (typeof CREATE_PROJECT_KINDS)[number];

export interface ProjectRow {
  /** The project's key: its folder. */
  id: string;
  title: string;
  /** "qmd" is a notebook, which runs its cells and never builds. Absent when the project's labshelf.yaml cannot be read. */
  format?: SourceMarkup;
  /** Sidebar folder, segments joined by "/"; absent at the top level. */
  folder?: string;
  place: ProjectPlace;
  /** Epoch ms of the newest source file. */
  modified?: number;
  /** ISO time the project went to the trash. */
  trashedAt?: string;
  build?: BuildMark;
  target?: ProjectSubmission;
  /** The project lives outside the library, so deleting it forever only removes it from LabShelf. */
  external?: boolean;
  /** Why the project cannot be read. */
  broken?: string;
  /** The project carries a share id, so this device joined or shared it. */
  shared?: boolean;
  /** Who shared the project, when another member did; absent while it is not shared, when this user shared it or when the share does not tell. */
  owner?: string;
  /** Who made the newest edit the share recorded, by LabShelf user name; absent on a project never shared and before the share records one. */
  modifiedBy?: { name: string; self: boolean };
  /** The main file, relative to the project folder and "/"-separated. */
  main?: string;
}

/** A host-specific action on a project row, such as "Reveal in Finder". */
export interface ProjectMenuCommand {
  command: string;
  label: string;
  /** Rows of the same group sit together between separators. */
  group: number;
  externalOnly?: boolean;
  /** Left out of a notebook's menu. */
  manuscriptOnly?: boolean;
}

export interface ProjectBuildReport extends BuildMark {
  warnings: number;
  errors: number;
  /** The first problem the last build reported. */
  first?: { message: string; file?: string; line?: number };
}

/** A count against its limit; `limit` is absent when the project sets none. */
export interface CountedLimit {
  counted: number;
  limit?: number;
}

/** A place in a project source: a project-relative "/"-separated path and a zero-based line. */
export interface ProjectSourceLine {
  file: string;
  line: number;
}

/** A heading of the document in reading order, with the headings below it. */
export interface ProjectOutlineSection extends ProjectSourceLine {
  title: string;
  /** Smaller is higher, as `findOutlineHeadings` reads it. */
  level: number;
  /** Words of the section, its subsections included. */
  words: number;
  children: ProjectOutlineSection[];
}

/** `missing` is cited and found nowhere, `cited` is cited and resolved, `unused` is a .bib entry the sources never cite. */
export type ProjectBibEntryStatus = "missing" | "cited" | "unused";

/** One row of the Bibliography tab. */
export interface ProjectBibEntry {
  key: string;
  status: ProjectBibEntryStatus;
  /** Where the key resolves: a library paper, an entry of a project .bib file, or nowhere. */
  source: "library" | "bib" | "none";
  /** The project-relative .bib file holding the entry, and the entry's zero-based line there. */
  bibFile?: string;
  bibLine?: number;
  /** The entry's BibTeX: its text in the .bib file, or generated from the library paper. */
  bibtex?: string;
  title?: string;
  authors?: string;
  year?: string;
  /** How many times the sources cite the key. */
  uses: number;
  firstUse?: ProjectSourceLine;
}

export interface ProjectPaneContent {
  id: string;
  /** Absolute project folder. */
  location: string;
  /** Absent for a manuscript; a notebook has no build, pages or limits to show. */
  kind?: "notebook";
  /** The LaTeX engine, or "Typst <version>". */
  engine?: string;
  /** Pages of the last PDF. */
  pages?: number;
  limits: { countUpTo: "references" | "end"; pages?: CountedLimit; words?: CountedLimit };
  build: ProjectBuildReport;
  /** Name of the last LaTeX log file when it exists, such as "main.log". */
  log?: string;
  bibliography?: { file: string; entries: number; generated: boolean; written?: number };
  /** Headings in reading order across the include tree, nested by level. */
  outline: ProjectOutlineSection[];
  /** In key order. */
  bibEntries: ProjectBibEntry[];
  /** Newest first. */
  versions: { name: string; created: string }[];
  /** Project-relative includes, main first. */
  sources: string[];
}

/** Every `id` is a ProjectRow id; the implementation binds the logger and the library. */
export interface ProjectLibraryPort {
  list(): Promise<ProjectRow[]>;
  /** Returns the function that stops listening. */
  onDidChange(listener: () => void): () => void;
  commands(): ProjectMenuCommand[];
  open(id: string): Promise<void>;
  /** The kinds `create` can make on this host; the page offers only these. */
  newKinds(): CreateProjectKind[];
  create(kind: CreateProjectKind): Promise<void>;
  rename(id: string, title: string): Promise<void>;
  duplicate(id: string, title: string): Promise<void>;
  move(id: string, folder: string | undefined): Promise<void>;
  setArchived(id: string, archived: boolean): Promise<void>;
  setTrashed(id: string, trashed: boolean): Promise<void>;
  /** Deletes a library project's folder; an external project is only removed from LabShelf. */
  deleteForever(id: string): Promise<void>;
  runCommand(id: string, command: string): Promise<void>;
  /** Every file of the project, relative to its folder, "/"-separated and sorted. */
  files(id: string): Promise<string[]>;
  /** Opens one of `files(id)` at a zero-based `line` when given, opening the project first when another one is open. */
  openFile(id: string, path: string, line?: number): Promise<void>;
  detail(id: string): Promise<ProjectPaneContent>;
  build(id: string): Promise<void>;
  /** Opens the project's last PDF. */
  preview(id: string): Promise<void>;
  /** Opens the last LaTeX log. */
  openLog(id: string): Promise<void>;
  /** Creates an empty file at a project-relative `path`, then opens it. */
  createFile(id: string, path: string): Promise<void>;
  /** Writes the project's `target` to labshelf.yaml; `null` removes it. */
  setTarget(id: string, target: ProjectSubmission | null): Promise<void>;
  /** Library papers with a cite key that the project's bibliography does not hold yet, sorted by title. */
  libraryPapers(id: string): Promise<LibraryPaperChoice[]>;
  /** Lists the library paper with cite key `key` in the project's papers and regenerates its bibliography. */
  addPaper(id: string, key: string): Promise<void>;
  /** The host's name for opening a project in its editor, such as "Open in VS Code". */
  openLabel(): string;
}

/** A library paper the Bibliography tab offers to add. */
export interface LibraryPaperChoice {
  key: string;
  title: string;
  authors?: string;
  year?: string;
}

export type ProjectSortField = "title" | "owner" | "modified";

export interface ProjectViewState {
  place: ProjectPlace;
  query: string;
  sort: { key: ProjectSortField; dir: "asc" | "desc" };
}

export const DEFAULT_PROJECT_VIEW: ProjectViewState = { place: "projects", query: "", sort: { key: "modified", dir: "desc" } };

/** Dates start with the newest, titles and owners with A. */
export function deriveFirstProjectSortDir(key: ProjectSortField): "asc" | "desc" {
  return key === "modified" ? "desc" : "asc";
}

export interface ProjectGroup {
  /** The folder path; "" for top-level rows. */
  key: string;
  segments: string[];
  rows: ProjectRow[];
}

const compareText = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true });

function matchesQuery(row: ProjectRow, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = `${row.title}\n${row.folder ?? ""}`.toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

/** In the trash, "modified" orders by the time the project went to the trash, which is the date the page shows there. */
function sortValue(row: ProjectRow): number | undefined {
  if (row.place === "trash") { return row.trashedAt ? Date.parse(row.trashedAt) : undefined; }
  return row.modified;
}

function compareRows(sort: ProjectViewState["sort"]): (a: ProjectRow, b: ProjectRow) => number {
  const sign = sort.dir === "asc" ? 1 : -1;
  return (a, b) => {
    if (sort.key === "owner") {
      // Your own projects (no owner) come first ascending, then the others' by owner name.
      const byOwner = compareText(a.owner ?? "", b.owner ?? "");
      return byOwner !== 0 ? byOwner * sign : compareText(a.title, b.title);
    }
    if (sort.key === "modified") {
      const x = sortValue(a);
      const y = sortValue(b);
      // Missing values sort last in both directions.
      if (x === undefined && y !== undefined) { return 1; }
      if (y === undefined && x !== undefined) { return -1; }
      if (x !== undefined && y !== undefined && x !== y) { return (x - y) * sign; }
      return compareText(a.title, b.title);
    }
    return compareText(a.title, b.title) * sign;
  };
}

function groupByFolder(rows: ProjectRow[]): ProjectGroup[] {
  const byFolder = new Map<string, ProjectRow[]>();
  for (const row of rows) {
    const key = row.folder ?? "";
    byFolder.set(key, [...(byFolder.get(key) ?? []), row]);
  }
  return [...byFolder.entries()]
    .sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : compareText(a, b)))
    .map(([key, groupRows]) => ({ key, segments: key === "" ? [] : key.split("/"), rows: groupRows }));
}

export function deriveProjectView(rows: readonly ProjectRow[], state: ProjectViewState): ProjectGroup[] {
  const shown = rows
    .filter((row) => row.place === state.place && matchesQuery(row, state.query))
    .sort(compareRows(state.sort));
  if (state.place !== "projects") { return [{ key: "", segments: [], rows: shown }]; }
  return groupByFolder(shown);
}

export function countPlaces(rows: readonly ProjectRow[]): Record<ProjectPlace, number> {
  const counts: Record<ProjectPlace, number> = { projects: 0, archived: 0, trash: 0 };
  for (const row of rows) { counts[row.place] += 1; }
  return counts;
}

/** Existing folder paths in every place, for the "Move to folder" picker. */
export function listMoveFolders(rows: readonly ProjectRow[]): string[] {
  const folders = new Set<string>();
  for (const row of rows) { if (row.folder) { folders.add(row.folder); } }
  return [...folders].sort(compareText);
}

export interface DeadlineText {
  text: string;
  tone: "normal" | "near" | "passed";
}

const DAY_MS = 86_400_000;
const NEAR_DAYS = 14;

/** Calendar days from today to the deadline in the reader's time zone, negative once it has passed; undefined without a valid date. */
export function countDaysUntil(target: ProjectSubmission | undefined, now: number): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(target?.deadline ?? "");
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const due = Date.UTC(year, month - 1, day);
  if (new Date(due).getUTCDate() !== day) return undefined;
  const today = new Date(now);
  // UTC arithmetic on both dates keeps daylight-saving shifts out of the difference.
  return Math.round((due - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / DAY_MS);
}

/** A deadline stays "0 d" until midnight. */
export function formatDeadlineText(target: ProjectSubmission | undefined, now: number): DeadlineText | undefined {
  const days = countDaysUntil(target, now);
  if (days === undefined) return undefined;
  if (days < 0) return { text: "passed", tone: "passed" };
  return { text: `${days} d`, tone: days <= NEAR_DAYS ? "near" : "normal" };
}
