// Declares the ports a reader host implements and the per-reader context the message handlers share.
import type { Annotation, CustomReaderTheme, PaperRecord, ReaderThemeRef } from "../model/index.js";
import type { ILogger } from "../ports/index.js";
import type { PdfRegion } from "./geometry.js";
import type { ReaderThemeStore } from "./readerThemes.js";
import type { ReaderSidecarStore } from "./sidecar/index.js";
import type { CellLanguage, NoteFileReply, NoteFileRequest, PaperNotesStore, RunCellPort } from "../qmd/index.js";
import type { MathRequest, MathResult } from "../qmd/compute/index.js";
import type { PaperObjectsPort } from "../paperObjects/types.js";
import type { PaperSourceFacts, PaperSourceFactsPort } from "../paperSource/index.js";
import type { LatexEngine } from "../writing/project/index.js";
import type { BuildSchedule } from "../writing/build/index.js";
import type { CiteReply, CiteRequest } from "../writing/citations/index.js";
import type { ConsultOutbound } from "../writing/protocol.js";
import type { ReaderGlossaryPort } from "./glossaryMessages.js";
import type {
  CitationEntry, CitationQuery, PagePoint, CheckLimitsChange, CitationFix, ProjectCommandId,
  EffectiveTheme, HostToWebview, ReaderNote, ReaderPrefs, WebviewToHost,
} from "./protocol/index.js";

// Declares the ports a reader host implements so the shared host controller can answer the reader's messages on any platform.

export type NoticeKind = "info" | "ok" | "error";

/** A sidecar write the host may want to react to, e.g. by scheduling a sync or telling other views. */
export type SidecarChange =
  | { kind: "annotationCreated"; annotation: Annotation }
  | { kind: "annotationUpdated"; annotation: Annotation }
  | { kind: "annotationDeleted"; annotationId: string }
  | { kind: "theme" }
  /** The library's custom themes changed; other open readers should receive `themes`. */
  | { kind: "customThemes"; themes: CustomReaderTheme[] };

/** What a host that shows a build's output as a preview does with the reader's requests. */
export interface PreviewPorts {
  /** Opens the source behind a point of the PDF. */
  showSource(point: PagePoint): Promise<void>;
  /** The keys cited at a link or citation of the PDF, each with its library paper when there is one. */
  lookupCitation(query: CitationQuery): Promise<CitationEntry[]>;
  /** Opens a library paper in the reader, at `page` when given. */
  openCitedPaper(paperId: string, page?: number): Promise<void>;
  /** Builds the shown root again. */
  recompile(): Promise<void>;
  /** Scrolls the reader to the editor cursor. */
  revealCursor(): Promise<void>;
  /** Opens the source of the `index`-th problem of a build root. */
  openProblem(root: string, index: number): Promise<void>;
  /** Opens the raw build log of a build root. */
  openRawLog(root: string): Promise<void>;
  /** Opens a talk root's presenter or a poster root's real-size preview; absent where the host has neither. */
  openDeckView?(root: string, view: "present" | "poster"): Promise<void>;
  /** The pages of a build root's PDF that hold the paper's body, as the reader counted them. */
  bodyPages?(root: string, contentPages: number): Promise<void> | void;
  /** Runs a project command on the shown root's project. */
  runCommand?(id: ProjectCommandId): Promise<void>;
  setAutoCompile?(mode: BuildSchedule): Promise<void>;
  setEngine?(engine: LatexEngine): Promise<void>;
  /** Builds only the focused included file, or every file again. */
  setIncludeOnly?(on: boolean): Promise<void>;
  setHaltOnError?(on: boolean): Promise<void>;
  /** Writes the project's check limits to labshelf.yaml. */
  setCheckLimits?(limits: CheckLimitsChange): Promise<void>;
  fixCitation?(fix: CitationFix): Promise<void>;
  /** Opens a line of a file inside the project folder. */
  openSourceLine?(file: string, line: number): Promise<void>;
  /** Adds a review note on `quote` as a comment thread at the source behind `point`. */
  addReviewComment?(point: PagePoint, quote: string, note: string): Promise<void>;
}

export interface ReaderHostPorts {
  paper: PaperRecord;
  /** Toggles the host's LabShelf Details for this paper. */
  toggleDetails?(paperId: string): Promise<void>;
  store: ReaderSidecarStore;
  /** The paper's notes.qmd; absent in a build preview, which refuses note writes and shows no notes. */
  notes?: PaperNotesStore;
  /** The library's custom reader themes; absent where the host has no library (a build preview). */
  themes?: Pick<ReaderThemeStore, "list" | "save" | "remove">;
  /** Sends a message to the reader UI. */
  post(msg: HostToWebview): void;
  getPrefs(): ReaderPrefs;
  /** What the "auto" reader theme resolves to right now. */
  autoTheme(): EffectiveTheme;
  writeClipboard(text: string): Promise<void>;
  notify(message: string, kind: NoticeKind): void;
  openExternal(url: string): Promise<void>;
  /** Offers the Markdown export as a file; the host picks its name and location. */
  saveAnnotations(markdown: string): Promise<void>;
  logger: ILogger;
  sidecarChanged?(change: SidecarChange): void;
  /** Runs a note's code cell; absent means the host has no runner and the reader shows no Run button. */
  runCell?: RunCellPort;
  /** Evaluates the math of a note's prose in its session; absent means the host has no math runner. */
  runMath?(request: MathRequest, signal?: AbortSignal): Promise<MathResult>;
  /** Ends the cell process of `language` for `noteKey`, so its next run starts fresh. */
  restartCell?(noteKey: string, language: CellLanguage): Promise<void> | void;
  /** Installs the Python that cells run with, as the missing-python prompt asks. */
  installPython?(): void;
  /** Answers a file request of this paper's note (its assets/ folder); absent means the reader answers that note files are not supported. */
  noteFiles?(request: NoteFileRequest): Promise<NoteFileReply>;
  /** Answers a request of the reader's cite popup for this paper (usually through answerReaderCite); absent means the reader answers that citing is not available. */
  cite?(request: CiteRequest): Promise<CiteReply>;
  /** Extracts the LaTeX of an equation the reader cropped; absent means the host has none and the reader hides the button. */
  extractEquation?: EquationPort;
  /** The library's papers for the note editor's From paper…; absent means the reader hides it and answers that it is not available. */
  paperObjects?: PaperObjectsPort;
  /** Answers the reader's consult windows; absent means the reader shows no Consult. */
  consult?: ReaderConsultPort;
  /** Reads the paper's LaTeX source facts (arXiv e-print) once the reader is ready; absent means the reader never receives `sourceFacts`. */
  sourceFacts?: PaperSourceFactsPort;
  /** The paper's glossary.json and its generator; absent means the reader never receives `glossary` and the glossary commands write nothing (a terminal, a build preview). */
  glossary?: ReaderGlossaryPort;
  /** Present only when the reader previews a build. */
  preview?: PreviewPorts;
  now?: () => number;
}

export type ExportAnnotationsPorts = Pick<ReaderHostPorts, "paper" | "store" | "writeClipboard" | "notify" | "saveAnnotations">;

// Declares the per-reader state and helpers the message handlers share, and the shape of the handler table.

export const READER_LOG_MODULE = "reader";

export interface HostState {
  themePreference: ReaderThemeRef;
  /** The live custom themes the reader last received. */
  customThemes: CustomReaderTheme[];
  /** True once the reader has laid out the document; the reader drops every message but `init` and `applyTheme` before that. */
  ready: boolean;
  /** Messages held until `ready`, the latest one per type. */
  held: Map<HostToWebview["type"], HostToWebview>;
  /** JSON of the annotations the reader last received, so an unchanged list is not pushed again. */
  lastAnnotationsKey: string;
  /** JSON of the notes the reader last received. */
  lastNotesKey: string;
  openedAt: number;
  /** The paper's source facts, loaded once on the first `ready` and posted again on every later one. */
  sourceFacts?: Promise<PaperSourceFacts | undefined>;
  /** Set on the first `ready`, once the reader checked whether the paper has a glossary file to build. */
  glossaryChecked?: boolean;
}

/** The fields of `applyTheme` for one theme ref. */
export interface ResolvedTheme {
  theme: ReaderThemeRef;
  effectiveTheme: EffectiveTheme;
  customTheme?: CustomReaderTheme;
}

export interface HostContext {
  readonly ports: ReaderHostPorts;
  readonly state: HostState;
  now(): number;
  /** Resolves a theme ref against `state.customThemes`: a custom ref whose theme is gone resolves as auto. */
  resolveTheme(theme: ReaderThemeRef): ResolvedTheme;
  /** Posts the list unless it equals the last one sent; `force` posts it regardless. */
  pushAnnotations(annotations: Annotation[], force: boolean): void;
  /** Posts `updateNotes` with the full list unless it equals the last one sent; `force` posts it regardless. */
  pushNotes(items: ReaderNote[], force: boolean): void;
}

export type MessageAnswer<C extends WebviewToHost["command"]> = (
  ctx: HostContext,
  msg: Extract<WebviewToHost, { command: C }>,
) => Promise<void> | void;

export type MessageAnswers = { [C in WebviewToHost["command"]]: MessageAnswer<C> };

/** `number`: the equation number the caller expects the box to show (a listed paper object's label); a source uses it only where the box text supports it. */
export interface EquationRequest { paperId: string; pageNumber: number; rect: PdfRegion; text: string; png: Uint8Array; number?: string }

export type EquationOutcome = { kind: 'latex'; latex: string; source: 'arxiv' | 'pix2tex' | 'ai'; provider?: string; number?: string; label?: string } | { kind: 'unavailable'; offers: { pix2tex: 'install' | 'installHelper' | 'none'; aiKey: boolean } } | { kind: 'failed'; reason: string }

export interface EquationPort { extract(request: EquationRequest, onProgress: (message: string, fraction?: number) => void, signal?: AbortSignal): Promise<EquationOutcome>; installPix2tex?(onProgress: (message: string, fraction?: number) => void, signal?: AbortSignal): Promise<boolean>; addAiKey?(): Promise<boolean> }

/** Answers the messages of the reader's consult windows; the host binds it to its own `post` and answers with ConsultInbound messages through it, and disposes it with the reader. */
export interface ReaderConsultPort { handle(message: ConsultOutbound): Promise<void> }
