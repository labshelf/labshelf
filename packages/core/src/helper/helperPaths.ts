/** Checks that a project path or project id is safe inside the helper's data folder, frames one helper socket message, and declares the port an app implements to build LaTeX through LabShelf Helper. */
// CONTRACT: documents/contracts/helper.md#messages

import type { CellLanguage, CellRequest, CellResult } from "../qmd/compute/index.js";
import type { MathRequest, MathResult, VariablesResult } from "../qmd/compute/index.js";
import type { DeckPageMap, LocatedProblem, TexInstallKind } from "../latex/index.js";
import type { LatexEngine } from "../writing/project/index.js";
import type { AiKeyRecords } from "../ai/aiSettings.js";
import type { HostToTools, ToolsToHost } from "../tools/toolsModel.js";
import {
  AI_KEY_RECORDS_CAPABILITY, LINKED_OUTPUTS_CAPABILITY, MAX_PATH_LENGTH, MAX_SOCKET_MESSAGE_BYTES, OCR_CAPABILITY, PRINT_PDF_CAPABILITY, TOOLS_CAPABILITY,
  type BuildKind, type HelperBuildState, type HelperHost, type HelperProgress, type TemplatePublishEvent, type TemplatePublishRequest,
  type PythonState, type TexToolchain, type TextChange,
} from "./helperMessages.js";

// INVARIANT: matches what deriveProjectIdSlug produces, so every id LabShelf derives passes and none can name a parent folder.
const PROJECT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DRIVE_LETTER = /^[A-Za-z]:/;

/** The reason a relative POSIX project path is refused, or undefined when it is safe. */
export function checkHelperPath(path: string): string | undefined {
  if (path === "") { return "path is empty"; }
  if (path.length > MAX_PATH_LENGTH) { return `path is longer than ${MAX_PATH_LENGTH} characters`; }
  if (path.includes("\u0000")) { return "path contains NUL"; }
  if (path.includes("\\")) { return "path contains a backslash"; }
  if (path.startsWith("/")) { return "path is absolute"; }
  if (DRIVE_LETTER.test(path)) { return "path starts with a drive letter"; }
  for (const segment of path.split("/")) {
    if (segment === "") { return "path has an empty segment"; }
    if (segment === "." || segment === "..") { return `path has a ${segment} segment`; }
  }
  return undefined;
}

export function isHelperProjectId(id: string): boolean {
  return PROJECT_ID.test(id);
}

// Encodes and decodes one helper socket message: a 4-byte little-endian JSON length, the UTF-8 JSON envelope, then raw payload bytes.
// CONTRACT: documents/contracts/helper.md#transport

export interface ConnectionMessage {
  envelope: Record<string, unknown>;
  payload: Uint8Array;
}

const LENGTH_BYTES = 4;

export function encodeConnectionMessage(envelope: object, payload: Uint8Array = new Uint8Array(0)): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(envelope));
  const total = LENGTH_BYTES + json.length + payload.length;
  if (total > MAX_SOCKET_MESSAGE_BYTES) {
    throw new Error(`Socket message of ${total} bytes is over the 16 MiB limit`);
  }
  const bytes = new Uint8Array(total);
  new DataView(bytes.buffer).setUint32(0, json.length, true);
  bytes.set(json, LENGTH_BYTES);
  bytes.set(payload, LENGTH_BYTES + json.length);
  return bytes;
}

export function decodeConnectionMessage(bytes: Uint8Array): ConnectionMessage {
  if (bytes.length > MAX_SOCKET_MESSAGE_BYTES) {
    throw new Error(`Socket message of ${bytes.length} bytes is over the 16 MiB limit`);
  }
  if (bytes.length < LENGTH_BYTES) {
    throw new Error(`Socket message of ${bytes.length} bytes is shorter than its length prefix`);
  }
  const jsonLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  const jsonEnd = LENGTH_BYTES + jsonLength;
  if (jsonEnd > bytes.length) {
    throw new Error(`Socket message declares a ${jsonLength}-byte envelope but holds ${bytes.length - LENGTH_BYTES} bytes`);
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(LENGTH_BYTES, jsonEnd));
  const envelope: unknown = JSON.parse(text);
  if (typeof envelope !== "object" || envelope === null || Array.isArray(envelope)) {
    throw new Error("Socket message envelope is not a JSON object");
  }
  return { envelope: envelope as Record<string, unknown>, payload: bytes.subarray(jsonEnd) };
}

// The port an app implements to build LaTeX projects through LabShelf Helper.
// CONTRACT: documents/contracts/helper.md#version

/**
 * "update-helper" when the helper's protocol is lower than the page's, "update-extension" when it is higher.
 * A helper that refused the page's `hello` for its version never said which program runs it, so `host` is then undefined.
 */
export type HelperState =
  | { state: "not-installed" }
  | { state: "update-helper"; protocol: number; host: HelperHost | undefined }
  | { state: "update-extension"; protocol: number }
  | { state: "ready"; helperVersion: string; tex: TexToolchain; host: HelperHost; python?: PythonState; capabilities?: string[] };

export type OnHelperProgress = (progress: HelperProgress) => void;

export interface HelperCompileRequest {
  projectId: string;
  main: string;
  mode: BuildKind;
  /** For a `.tex` main. */
  engine?: LatexEngine;
  editedFile?: string;
  /** 1-based line of the edit in `editedFile`. */
  editedLine?: number;
  /** Stops the LaTeX engine at the first error. */
  haltOnError?: boolean;
}

/** One page of the PDF as a standalone one-page PDF. */
export interface HelperPageBytes { index: number; bytes: Uint8Array }

/** `changed` holds only the pages that differ from the previous result for the project on this connection. */
export interface HelperCompileResult {
  status: HelperBuildState;
  problems: LocatedProblem[];
  /** Present when `status` is "succeeded". */
  pdfSha256?: string;
  pageCount?: number;
  changed: HelperPageBytes[];
  /** The whole PDF, from a compiler that runs in the page and so has no message to keep small; `changed` is then empty. */
  pdf?: Uint8Array;
  /** Which source unit shipped each page and where each poster block sits; present after a full LaTeX build. */
  pageMap?: DeckPageMap;
}

/** The whole text of a file, or edits against the text of the previous version. */
export type HelperChange = { text: string } | { changes: TextChange[] };


/** `cwd` names a project id or `paper:<paperId>`; the helper resolves it to a folder and refuses one it does not know. `noteKey` names the note whose `language` session runs the code. */
export interface HelperCellRequest { code: string; cwd: string; timeoutMs: number; language: CellLanguage; noteKey: string; params?: NonNullable<CellRequest["params"]>; preview?: boolean; options?: string }

/** `cwd` names a project id or `paper:<paperId>`, as for a cell. */
export interface HelperMathRequest extends MathRequest { cwd: string }

export interface ILatexHelper {
  publishTemplate(projectId: string, request: TemplatePublishRequest, onEvent: (event: TemplatePublishEvent) => void, renderThumbnail: (pdf: Uint8Array) => Promise<Uint8Array>): Promise<void>;
  disconnect(): void;
  /** Opens the native host, exchanges hello/ready and, when the helper is ready, opens and authenticates the session socket. */
  connect(): Promise<HelperState>;
  /** The status the last connect reached, or undefined before the first connect and after the connection closes. */
  status(): HelperState | undefined;
  /** Opens the project folder `root` (a library path) in the helper and returns the project's file paths. */
  openProject(projectId: string, root: string): Promise<{ files: string[] }>;
  closeProject(projectId: string): Promise<void>;
  /** The first edit of a path after `openProject` or `save` carries its whole `text`; later ones may carry `changes`. */
  edit(projectId: string, path: string, version: number, edit: HelperChange): Promise<void>;
  /** Tells the helper the page wrote `path` to the library, so it reads the file from disk again. */
  save(projectId: string, path: string): Promise<void>;
  compile(request: HelperCompileRequest, onProgress: OnHelperProgress): Promise<HelperCompileResult>;
  cancel(projectId: string): Promise<void>;
  installTex(kind: TexInstallKind, onProgress: OnHelperProgress): Promise<void>;
  installAllPackages(onProgress: OnHelperProgress): Promise<void>;
  installPython(onProgress: OnHelperProgress): Promise<void>;
  /** Runs one code cell in the note's session for its language; aborting `signal` cancels the run, which then settles as `cancelled`. */
  runCell(request: HelperCellRequest, signal: AbortSignal): Promise<CellResult>;
  /** Drops the `language` session the note `noteKey` holds in the helper; the helper does not wait for a run in flight and sends no reply. */
  restartCell(noteKey: string, language: CellLanguage): Promise<void>;
  /** Evaluates or checks one piece of TeX on the note's Mathematica session. Aborting `signal` drops the reply; it never cancels the helper's work. */
  evalMath(request: HelperMathRequest, signal: AbortSignal): Promise<MathResult>;
  /** Lists the variables of the note's live `language` session, queued behind the helper's earlier work; `none` when no session lives. Aborting `signal` drops the reply. */
  listVariables(noteKey: string, language: CellLanguage, signal?: AbortSignal): Promise<VariablesResult>;
  /** Prints a deck's exported HTML to a PDF in the helper's Chromium; aborting `signal` cancels the run and resolves `cancelled` at once. */
  printPdf(request: HelperPrintRequest, signal: AbortSignal): Promise<HelperPrintResult>;
  /** Reads the equation in the PNG `png` as LaTeX; aborting `signal` cancels the run and resolves `cancelled` at once. */
  ocr(png: Uint8Array, signal: AbortSignal): Promise<HelperOcrResult>;
  /** Installs pix2tex into the shared tools folder, reporting progress in the python phase. */
  installPix2tex(onProgress: OnHelperProgress): Promise<void>;
  /** Opens the system folder dialog on the helper's machine; `unavailable` when it has none. */
  sourcePick(): Promise<HelperSourcePick>;
  /** Whether the absolute `folder` is a directory on the helper's machine, and its git remote. */
  sourceInspect(folder: string): Promise<{ exists: boolean; remote?: string }>;
  /** The files of the absolute `folder`, POSIX paths relative to it. */
  sourceList(folder: string): Promise<string[]>;
  /** The bytes of `path` (relative POSIX, confined to `folder`); undefined when absent. */
  sourceRead(folder: string, path: string): Promise<Uint8Array | undefined>;
  /** Runs `command` through the shell in `folder`; aborting `signal` posts cancelSourceRun and the run settles as cancelled. */
  sourceRun(request: HelperSourceRunRequest, signal: AbortSignal): Promise<HelperSourceRunResult>;
  /** The machine's AI key records (which app holds a key for which provider; no secret in them). */
  aiKeyRecordsRead(): Promise<AiKeyRecords>;
  /** Replaces the machine's AI key records with `records` and resolves the stored file as the helper reads it back. */
  aiKeyRecordsWrite(records: AiKeyRecords): Promise<AiKeyRecords>;
}

export type HelperSourcePick = { folder?: string; unavailable?: boolean };
export interface HelperSourceRunRequest { folder: string; command: string; timeoutMs: number }
export type HelperSourceRunResult = { status: "finished"; code: number | null; output: string } | { status: "cancelled" };

/** True only for a ready helper whose ready announced the linkedOutputs capability. */
export function helperCanLinkOutputs(state: HelperState | undefined): boolean {
  return state?.state === "ready" && (state.capabilities?.includes(LINKED_OUTPUTS_CAPABILITY) ?? false);
}

/** True only for a ready helper whose ready announced the aiKeyRecords capability. */
export function helperCanKeepAiKeyRecords(state: HelperState | undefined): boolean {
  return state?.state === "ready" && (state.capabilities?.includes(AI_KEY_RECORDS_CAPABILITY) ?? false);
}

/** `html` is the exported deck (its @page rule sets the page size); `size` is its data-deck-size string. */
export interface HelperPrintRequest { html: string; size: string }

export type HelperPrintResult = { ok: true; pdf: Uint8Array } | { ok: false; reason: "noChromium" | "limit" | "failed" | "unsupported" | "cancelled"; message: string }

/** True only for a ready helper whose ready announced the printPdf capability. */
export function helperCanPrintPdf(state: HelperState | undefined): boolean {
  return state?.state === "ready" && (state.capabilities?.includes(PRINT_PDF_CAPABILITY) ?? false);
}

/** True only for a ready helper whose ready announced the tools capability, so the Settings page can run its Tools and Caches cards through it. */
export function helperCanManageTools(state: HelperState | undefined): boolean {
  return state?.state === "ready" && (state.capabilities?.includes(TOOLS_CAPABILITY) ?? false);
}

/** The Tools settings tunnel of a page's helper client: tools.* messages out in `toolsRequest`, those of the host back from `toolsReply`. */
export interface IHelperTools {
  /** Sends one tools.* message; rejects when the helper is not ready or does not announce the tools capability. */
  postTools(message: ToolsToHost): Promise<void>;
  /** Calls `listener` with each tools.* message the helper sends; returns what stops it. */
  onTools(listener: (message: HostToTools) => void): () => void;
}

/** Why an ocr gave no LaTeX; `unsupported` and `cancelled` come from the client, the rest from the helper. */
export type HelperOcrResult = { ok: true; latex: string } | { ok: false; reason: "missing" | "limit" | "failed" | "unsupported" | "cancelled"; message: string }

/** True only for a ready helper whose ready announced the ocr capability. */
export function helperCanOcr(state: HelperState | undefined): boolean {
  return state?.state === "ready" && (state.capabilities?.includes(OCR_CAPABILITY) ?? false);
}
