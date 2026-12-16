// Declares the library UI protocol: the messages the UI and its host exchange, the data shapes they carry, the guard for untrusted UI messages, and the Details surface's channel envelope with its guard.
import { type ReadingStatus, type FolderTreeNode, type PaperFilesState, type PaperFieldsPatch, PAPER_STATUSES, isPaperFieldsPatch } from "../../library/index.js";
import type { CitationEdge, MissingWork } from "../citationMap/index.js";
import type { Annotation, PaperRecord } from "../../model/index.js";
import type { NoteRef, PaperUses } from "./paperUses.js";
import { isCellLanguage, type CellLanguage, type CellRequest, type CellResult, type CellRunState } from "../../qmd/compute/index.js";
import { isMathOp, type MathOp, type MathResult } from "../../qmd/compute/index.js";
import { readRequestParams } from "../../qmd/item/index.js";
import { isNoteFileRequest, type NoteFileReply, type NoteFileRequest } from "../../qmd/index.js";
import { isBoolean, isCount, isNonEmptyString, isNonEmptyStringList, isString, isStringArray } from "../../guards/index.js";
import { isLibraryPath, isProjectPath } from "../../path/index.js";
import { isSourceAddForm, type SourceAddForm, type SourceAddResult, type SourceUpdateResult, type SourceVerifyResult } from "./sources.js";
import { type AllProjectsToHost, type HostToAllProjects, parseAllProjectsMessage } from "../../writing/allProjects/index.js";

/** What the host shows before an import writes anything: counts, the target folder and every item with its state. */
export interface ImportPreview { requestId: string; sourceLabel: string; rootFolder: string; counts: { new: number; held: number; attachPdf: number; withoutPdf: number; problems: number }; items: Array<{ title: string; state: "new" | "held" | "attach-pdf" | "problem"; folder: string; problem?: string | undefined }>; note?: string | undefined }
export type { PaperFile, PaperFilesState } from "../../library/index.js";

export type UiToHost =
  | { type: "ready" }
  | { type: "navigate"; folder: string }
  /** Asks the host to open the folder in the paper list, for a surface that does not hold the list itself. */
  | { type: "folder.open"; folder: string }
  | { type: "folder.create"; parent: string; name: string }
  | { type: "folder.rename"; path: string; name: string }
  | { type: "folder.delete"; path: string }
  /** Asks the host to share the folder's papers as a link, with its own notice, progress and result. */
  | { type: "paper.open"; id: string; page?: number }
  | { type: "paper.openExternal"; id: string }
  | { type: "paper.reveal"; id: string }
  | { type: "paper.details"; id: string }
  | { type: "paper.similar"; id: string }
  /** The selection changed; `ids` holds every selected paper and is empty when none is. */
  | { type: "paper.selected"; ids: string[] }
  | { type: "paper.files"; id: string }
  /** `name` is one entry of the paper folder; an empty `description` removes the stored one. */
  | { type: "paper.describeFile"; id: string; name: string; description: string }
  | { type: "paper.openFile"; id: string; name: string }
  /** Opens the paper's notes.qmd in the app's full notes editor. */
  | { type: "paper.openNotes"; id: string }
  /** Copies the paper's notes into a notebook project of their own; the host asks its title and opens it. */
  | { type: "paper.notebookFromNotes"; id: string }
  | { type: "paper.revealFile"; id: string; name: string }
  | { type: "paper.copyFilePath"; id: string; name: string }
  /** `replace` looks only for a better version than the paper's preprint or accepted PDF, and replaces it when found. */
  | { type: "paper.findPdf"; id: string; replace?: boolean }
  | { type: "paper.attachPdf"; id: string }
  /** Opens the page that stood in the way of the paper's PDF, and attaches the PDF once the user gets through. */
  | { type: "paper.openForPdf"; id: string; access: PdfAccess }
  | { type: "paper.askAuthor"; id: string }
  | { type: "paper.fetchMetadata"; id: string }
  | { type: "paper.makeSearchable"; ids: string[] }
  | { type: "paper.setStatus"; ids: string[]; status: ReadingStatus }
  | { type: "paper.setTags"; ids: string[]; add: string[]; remove: string[] }
  /** Changes the paper's hand-edited fields; null removes one. A cite key change never renames the folder (the id); with `updateReferences` the host also rewrites the citations, links and labshelf.yaml entries that use the old key. */
  | { type: "paper.setFields"; id: string; fields: PaperFieldsPatch; updateReferences?: boolean }
  /** Asks how many citations, files and notes use the paper's cite key; the host answers with `citeKeyUses`. */
  | { type: "paper.citeKeyUses"; id: string }
  /** Adds a note item to the paper; `body` may be empty or multi-line. */
  | { type: "paper.addNote"; id: string; body: string }
  | { type: "paper.editNote"; id: string; itemId: string; body: string }
  | { type: "paper.removeNote"; id: string; itemId: string }
  /** Asks the host to run one code cell of a note item; the view makes `requestId` and the host echoes it in `paper.cellState`. A `preview` run with `params` is answered with `paper.cellPreview` and writes nothing. */
  | { type: "paper.runCell"; id: string; itemId: string; label: string; code: string; language: CellLanguage; requestId: string; params?: CellRequest["params"]; preview?: boolean }
  /** Restarts the `language` process of paper `id`'s notes, dropping what its cells defined. */
  | { type: "paper.restartCell"; id: string; language: CellLanguage }
  | { type: "paper.cancelCell"; requestId: string }
  /** Asks the host to compute or check one piece of prose math on the paper's Mathematica session; the view makes `requestId` and the host echoes it in `paper.mathResult`. Nothing is written to the notes. */
  | { type: "paper.evalMath"; id: string; itemId: string; requestId: string; op: MathOp; tex: string }
  | { type: "paper.installPython" }
  /** Reads, writes or picks a file of the paper's notes (a chart's assets/<id>.csv); the host answers with a NoteFileReply. */
  | { type: "paper.noteFile"; id: string; request: NoteFileRequest }
  | { type: "paper.addToSpace"; ids: string[] }
  | { type: "paper.move"; ids: string[]; target: string }
  | { type: "paper.remove"; ids: string[] }
  | { type: "paper.trash"; ids: string[] }
  | { type: "paper.restore"; ids: string[] }
  | { type: "paper.add"; folder: string }
  /** An identifier (arXiv id, DOI, dblp key, PMC id or PMID) or a link naming one, imported into `folder`. */
  | { type: "paper.importIdentifier"; input: string; folder: string }
  | { type: "paper.addFrom"; folder: string; sourceId: string; ifNoPdf: MissingPdfAction; retryPdf: boolean }
  /** Adds a source of another kind than paper into `folder`; the view makes `requestId` and the host echoes it in `source.addResult`. The host asks for files itself. */
  | { type: "source.add"; requestId: string; folder: string; form: SourceAddForm }
  /** Adds the commit the repo's branch points to now as an item of its own; answered with `source.addResult`. */
  | { type: "source.addVersion"; requestId: string; id: string }
  /** Stops a running `source.add` or `source.addVersion`. */
  | { type: "source.cancel"; requestId: string }
  /** Asks whether a repo has a newer commit; answered with `source.updateResult`. */
  | { type: "source.checkUpdate"; id: string }
  /** Compares a dataset's files with what was added; answered with `source.verifyResult`. */
  | { type: "source.verify"; id: string }
  /** Opens a source that is not read in the PDF reader, for reading only; `file` names one file of a repo or dataset. */
  | { type: "source.open"; id: string; file?: string }
  | { type: "annotations.export"; id: string }
  | { type: "project.openSource"; project: string; file: string; line: number }
  /** Opens a note listed under Used in. */
  | { type: "note.open"; ref: NoteRef }
  | { type: "space.open"; id: string }
  | { type: "clipboard.write"; text: string; label?: string }
  | { type: "citationMap.refresh" }
  | { type: "citationMap.import"; workId: string; doi: string }
  /** Asks the host to pick a library to import from; it answers with `importLibraryPreview`. */
  | { type: "importLibrary" }
  /** Answers an `importLibraryPreview`: the host writes only when `confirmed`. */
  | { type: "importLibraryConfirm"; requestId: string; confirmed: boolean }
  /** Exports the whole library, or the papers under `folder`, as a zip the host saves. */
  | { type: "exportLibrary"; folder?: string; embedHighlights: boolean }
  | { type: "cancelLibraryTask"; requestId: string }
  /** Looks up open-access PDFs by DOI for these papers, which have a DOI and no PDF, and attaches the ones found. */
  | { type: "findOpenAccessPdfs"; paperIds: string[] };

export type HostToUi =
  | { type: "snapshot"; snapshot: LibraryUiSnapshot }
  | { type: "navigate"; folder: string }
  /** Narrows the list to the papers with this tag, as a host's Tags row asks. */
  | { type: "searchTag"; tag: string }
  | { type: "select"; id: string }
  /** Shows the paper wherever it is: opens its folder, clears filters that hide it, selects it and opens its files. */
  | { type: "reveal"; id: string }
  | { type: "files"; id: string; state: PaperFilesState }
  | { type: "notice"; kind: "info" | "ok" | "error"; text: string }
  | { type: "progress"; key: string; text: string | null }
  /** `canRunCells` is true only where the host has a cell runner; absent means false. */
  | { type: "details"; id: string; details: PaperDetails; canRunCells?: boolean }
  | { type: "paper.cellState"; requestId: string; state: CellRunState; durationMs?: number; warnings?: readonly string[]; restarted?: boolean }
  /** Answers a `paper.runCell` with `preview` set: the result of a run that was not stored, with the cell's controls. */
  | { type: "paper.cellPreview"; requestId: string; result: CellResult }
  /** Answers a `paper.evalMath` with the runner's result; a failed run still answers, with state `failed`. */
  | { type: "paper.mathResult"; requestId: string; result: MathResult }
  /** Answers a `paper.noteFile` with the same `requestId`. */
  | NoteFileReply
  | { type: "similar"; id: string; items: SimilarPaper[] }
  | { type: "source.addResult"; requestId: string; result: SourceAddResult }
  | { type: "source.updateResult"; id: string; result: SourceUpdateResult }
  | { type: "source.verifyResult"; id: string; result: SourceVerifyResult }
  /** Answers `paper.citeKeyUses`: the citations of the paper's cite key in project sources, the files holding them, and the notes linking to it. */
  | { type: "citeKeyUses"; id: string; citations: number; files: number; notes: number }
  | { type: "sidecarChanged"; id: string | null }
  | { type: "jobs"; jobs: TextLayerJobView[] }
  | { type: "pdf.busy"; id: string; busy: boolean }
  | { type: "pdf.missing"; id: string }
  | { type: "pdf.findResult"; id: string; miss: PdfMiss }
  /** Ask the author sent nothing: the authors' address is looked up on publisher sites, and the host has no access to them. */
  | { type: "author.needsSiteAccess"; id: string }
  | { type: "add.sources"; folder: string; sources: AddSource[] }
  | { type: "add.noPdf"; folder: string; sourceId: string; title: string; miss: PdfMiss }
  /** Opens the citation map view, or updates it while it is open. */
  | { type: "citationMap.show"; state: CitationMapState }
  | { type: "citationMap.imported"; workId: string }
  /** The host has already told the user why with an error `notice`; the UI only clears the row's busy state. */
  | { type: "citationMap.importFailed"; workId: string }
  /** What an import would do, shown before anything is written; the UI answers with `importLibraryConfirm`. */
  | { type: "importLibraryPreview"; preview: ImportPreview }
  | { type: "libraryTaskProgress"; requestId: string; done: number; total: number; label: string }
  /** The task ended; `summary` is the sentence the UI shows, `withoutPdf` the ids of the papers with a DOI and no PDF, which the UI offers to look up. */
  | { type: "libraryTaskDone"; requestId: string; summary: string; withoutPdf?: string[] };

/** What the reader's sidecar says about a paper, for the row marks and the Last read column. */
export interface PaperStats {
  annotations: number;
  lastPage?: number;
  /** ISO timestamp of the last reading position. */
  lastRead?: string;
}

/**
 * The library as the UI renders it. Paths are "/"-separated and start at "papers". `pdfDirs` lists the record paths
 * whose folder holds the paper's PDF; `stats` is keyed by paper id and may leave papers out.
 */
export interface LibraryUiSnapshot {
  folders: FolderTreeNode[];
  papers: PaperRecord[];
  pdfDirs: string[];
  stats: Record<string, PaperStats>;
}

/** One note item of a paper: `anchor` is the text of its anchor attribute, empty when it has none. */
export interface PaperNoteView { id: string; anchor: string; body: string; created: string; author: string }

/** The heavy per-paper data the detail pane asks for when a paper is shown. */
export interface PaperDetails {
  annotations: Annotation[];
  reading: { page: number; updatedAt: string } | null;
  /** The PDF on this device: its size and its path below the library root; null when it is not here. */
  pdf: { size: number; relPath: string } | null;
  /** The projects, notes and Spaces that use the paper; only hosts that answer `project.openSource`, `note.open` and `space.open` send it. */
  usedIn?: PaperUses;
  /** The paper's note items in file order; absent where the host serves no notes, and the pane is read-only then. */
  notes?: PaperNoteView[];
  /** The host can run code cells of the notes; absent means false. */
  canRunCells?: boolean;
}

/** A paper waiting for, or in the middle of, OCR. */
export interface TextLayerJobView {
  paperId: string;
  phase: "queued" | "reading";
  /** While reading: the 1-based page among `total` pages to read. */
  page?: number;
  total?: number;
}

/** A paper whose content resembles another's; `score` runs from 0 to 1. */
export interface SimilarPaper {
  paperId: string;
  score: number;
}

/** What a PDF search tried before it gave up. */
export interface PdfMiss {
  /** Candidate URLs downloaded and rejected. */
  tried: number;
  /** Resolver ids consulted, in chain order. */
  sources: string[];
  /** At least one candidate answered with a bot check. */
  blocked: boolean;
  /** At least one candidate answered with a login or paywall page. */
  needsLogin: boolean;
  /** The best-ranked page that asked for a sign-in or a bot check, for the user to open; set only by a host with a browser session. */
  access?: PdfAccess;
  /** The search reached only the fixed API hosts because the browser extension lacks the all-sites grant; VS Code never sets it. */
  needsSiteAccess?: boolean;
}

/** A page that stood between LabShelf and a PDF: a sign-in or paywall page, or a bot check the user can pass. */
export interface PdfAccess {
  kind: "login" | "bot";
  url: string;
}

/** Something the host can add a paper from, such as an open browser tab. */
export interface AddSource {
  id: string;
  label: string;
  description: string;
}

/**
 * Whether a capture without a PDF asks first, saves the reference anyway, saves it and opens the miss's access page
 * for the user to sign in or pass the check (attaching the PDF once that page yields it), or saves it and drafts an
 * email asking the authors for a copy.
 */
export type MissingPdfAction = "ask" | "save" | "open" | "author";

/** The citation map as the UI draws it; `papers` names every library paper that a link or a missing work's `citedBy` mentions. */
export interface CitationMapView {
  papers: Array<{ id: string; title: string }>;
  links: CitationEdge[];
  /** Most cited first. */
  missing: MissingWork[];
}

/** What the citation map view shows: the map being built, the map, or why building it failed. */
export type CitationMapState =
  | { status: "loading" }
  | { status: "ready"; map: CitationMapView }
  | { status: "failed"; message: string };

type Raw = Record<string, unknown>;
type FieldCheck = (value: unknown) => boolean;

const isStatus = (v: unknown): v is ReadingStatus => (PAPER_STATUSES as readonly unknown[]).includes(v);
const isPage = (v: unknown): boolean => v === undefined || (typeof v === "number" && Number.isInteger(v) && v > 0);
const isWorkId = (v: unknown): boolean => typeof v === "string" && /^W\d+$/.test(v);
// One entry of a paper folder: a single segment, never "." or "..", never a path.
const isEntryName = (v: unknown): boolean =>
  typeof v === "string" && v !== "" && v !== "." && v !== ".." && !v.includes("/") && !v.includes("\\");
const isRequestParams = (v: unknown): boolean => v === undefined || readRequestParams(v) !== undefined;
const isOptionalBoolean =(v: unknown): boolean => v === undefined || isBoolean(v);
const isDoi = (v: unknown): boolean => typeof v === "string" && /^10\.\d{4,9}\/\S+$/.test(v);

const isWebUrl = (v: unknown): boolean => typeof v === "string" && /^https?:\/\//i.test(v) && URL.canParse(v);
// The page a host opens in a browser tab: only a web address, never a script or extension URL.
const isAccess = (v: unknown): boolean =>
  !!v && typeof v === "object" && ((v as Raw)["kind"] === "login" || (v as Raw)["kind"] === "bot") && isWebUrl((v as Raw)["url"]);

// A note reference: a paper's notes by id, or a project or Space note whose file is a safe relative `.qmd` path.
const isNoteRef = (v: unknown): boolean => {
  if (!v || typeof v !== "object" || !isNonEmptyString((v as Raw)["id"])) return false;
  const { kind, file } = v as Raw;
  if (kind === "paper") return file === undefined;
  return (kind === "project" || kind === "space") && isProjectPath(file) && /\.qmd$/i.test(file);
};

// The fields each message must carry, and how each one is checked.
const SHAPES: Record<UiToHost["type"], Record<string, FieldCheck>> = {
  "ready": {},
  "navigate": { folder: isLibraryPath },
  "folder.open": { folder: isLibraryPath },
  "folder.create": { parent: isLibraryPath, name: isNonEmptyString },
  "folder.rename": { path: isLibraryPath, name: isNonEmptyString },
  "folder.delete": { path: isLibraryPath },
  "paper.open": { id: isNonEmptyString, page: isPage },
  "paper.openExternal": { id: isNonEmptyString },
  "paper.reveal": { id: isNonEmptyString },
  "paper.details": { id: isNonEmptyString },
  "paper.similar": { id: isNonEmptyString },
  "paper.selected": { ids: isNonEmptyStringList },
  "paper.files": { id: isNonEmptyString },
  "paper.describeFile": { id: isNonEmptyString, name: isEntryName, description: isString },
  "paper.openFile": { id: isNonEmptyString, name: isEntryName },
  "paper.openNotes": { id: isNonEmptyString },
  "paper.notebookFromNotes": { id: isNonEmptyString },
  "paper.revealFile": { id: isNonEmptyString, name: isEntryName },
  "paper.copyFilePath": { id: isNonEmptyString, name: isEntryName },
  "paper.findPdf": { id: isNonEmptyString, replace: (v) => v === undefined || isBoolean(v) },
  "paper.attachPdf": { id: isNonEmptyString },
  "paper.openForPdf": { id: isNonEmptyString, access: isAccess },
  "paper.askAuthor": { id: isNonEmptyString },
  "paper.fetchMetadata": { id: isNonEmptyString },
  "paper.makeSearchable": { ids: isNonEmptyStringList },
  "paper.setStatus": { ids: isNonEmptyStringList, status: isStatus },
  "paper.setTags": { ids: isNonEmptyStringList, add: isStringArray, remove: isStringArray },
  "paper.setFields": { id: isNonEmptyString, fields: isPaperFieldsPatch, updateReferences: isOptionalBoolean },
  "paper.citeKeyUses": { id: isNonEmptyString },
  "paper.addNote": { id: isNonEmptyString, body: isString },
  "paper.editNote": { id: isNonEmptyString, itemId: isNonEmptyString, body: isString },
  "paper.removeNote": { id: isNonEmptyString, itemId: isNonEmptyString },
  "paper.runCell": { id: isNonEmptyString, itemId: isNonEmptyString, label: isNonEmptyString, code: isNonEmptyString, language: isCellLanguage, requestId: isNonEmptyString, params: isRequestParams, preview: isOptionalBoolean },
  "paper.restartCell": { id: isNonEmptyString, language: isCellLanguage },
  "paper.cancelCell": { requestId: isNonEmptyString },
  "paper.evalMath": { id: isNonEmptyString, itemId: isNonEmptyString, requestId: isNonEmptyString, op: isMathOp, tex: isNonEmptyString },
  "paper.installPython": {},
  "paper.noteFile": { id: isNonEmptyString, request: isNoteFileRequest },
  "paper.addToSpace": { ids: (v) => isNonEmptyStringList(v) && v.length > 0 },
  "paper.move": { ids: isNonEmptyStringList, target: isLibraryPath },
  "paper.remove": { ids: isNonEmptyStringList },
  "paper.trash": { ids: isNonEmptyStringList },
  "paper.restore": { ids: isNonEmptyStringList },
  "paper.add": { folder: isLibraryPath },
  "paper.importIdentifier": { input: isNonEmptyString, folder: isLibraryPath },
  "paper.addFrom": { folder: isLibraryPath, sourceId: isNonEmptyString, ifNoPdf: (v) => v === "ask" || v === "save" || v === "open" || v === "author", retryPdf: isBoolean },
  "source.add": { requestId: isNonEmptyString, folder: isLibraryPath, form: isSourceAddForm },
  "source.addVersion": { requestId: isNonEmptyString, id: isNonEmptyString },
  "source.cancel": { requestId: isNonEmptyString },
  "source.checkUpdate": { id: isNonEmptyString },
  "source.verify": { id: isNonEmptyString },
  "source.open": { id: isNonEmptyString, file: (v) => v === undefined || isProjectPath(v) },
  "annotations.export": { id: isNonEmptyString },
  "project.openSource": { project: isNonEmptyString, file: isProjectPath, line: isCount },
  "note.open": { ref: isNoteRef },
  "space.open": { id: isNonEmptyString },
  "clipboard.write": { text: isString, label: (v) => v === undefined || isString(v) },
  "citationMap.refresh": {},
  "citationMap.import": { workId: isWorkId, doi: isDoi },
  "importLibrary": {},
  "importLibraryConfirm": { requestId: isNonEmptyString, confirmed: isBoolean },
  "exportLibrary": { folder: (v) => v === undefined || isLibraryPath(v), embedHighlights: isBoolean },
  "cancelLibraryTask": { requestId: isNonEmptyString },
  "findOpenAccessPdfs": { paperIds: isNonEmptyStringList },
};

/** @returns the message when it is one the UI can send with valid fields, else null */
export function parseUiMessage(raw: unknown): UiToHost | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const type = (raw as Raw)["type"];
  if (typeof type !== "string" || !Object.hasOwn(SHAPES, type)) return null;
  const shape = SHAPES[type as UiToHost["type"]];
  const ok = Object.entries(shape).every(([field, check]) => check((raw as Raw)[field]));
  return ok ? (raw as UiToHost) : null;
}

/** What the Details surface shows: one or more papers, one project, or nothing. */
export type DetailsSelection = { kind: "paper"; ids: string[] } | { kind: "project"; id: string } | null;

export type DetailsToHost =
  | { channel: "library"; msg: UiToHost }
  | { channel: "projects"; msg: AllProjectsToHost };

export type HostToDetails =
  | { channel: "library"; msg: HostToUi }
  | { channel: "projects"; msg: HostToAllProjects }
  | { type: "details.show"; target: DetailsSelection };

/** @returns the message when its channel is known and the wrapped message passes that channel's guard, else null */
export function parseDetailsMessage(raw: unknown): DetailsToHost | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { channel, msg } = raw as Record<string, unknown>;
  if (channel === "library") {
    const inner = parseUiMessage(msg);
    return inner ? { channel, msg: inner } : null;
  }
  if (channel === "projects") {
    const inner = parseAllProjectsMessage(msg);
    return inner ? { channel, msg: inner } : null;
  }
  return null;
}
