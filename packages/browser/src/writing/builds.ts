// Follows the builds of a project on its preview frame, answers the requests the frame sends and keeps its document map rail current.
import {
  buildDocumentMap,
  checkPreviewRequest,
  COMMENTS_PATH,
  deriveCommentThreads,
  deriveSuggestions,
  parseCommentsQmd,
  type ProjectEntry,
  createBuildRootsMessage,
  deriveCheckLimitsPatch,
  createListeners,
  derivePreviewProblems,
  type BuildOptions,
  type BuildSchedule,
  type DocumentMap,
  type HostToWebview,
  type ILogger,
  type LatexEngine,
  type LibraryFileSystem,
  type PreviewBuildRoots,
  type PreviewDeck,
  type PreviewLimits,
  type PreviewRequest,
  type ProjectContentPort,
} from "@labshelf/core";
import { createWindowRailChannel, showToast, type RailToReader, type ReaderToRail, type ViewRailChannel } from "@labshelf/core/dom";
import type { BuildKind, HelperCompileResult } from "@labshelf/core/helper";
import type { Workspace } from "../libraryUi/editorArea";
import { appPageUrl } from "../libraryUi/reader";
import type { ExtensionSettings } from "../platform";
import { writeProjectVersion } from "./history";
import { onProjectFileChange } from "./fileChanges";
import { findOpenEditorCursor, readOpenEditorText, showInOpenEditor } from "./session";

type PreviewBuildState = Omit<Extract<HostToWebview, { type: "buildStatus" }>, "type">;
type PreviewFrameMessage = Extract<HostToWebview, { type: "reloadDocument" | "buildStatus" | "previewRoots" | "documentMap" | "revealSourceLine" }>;

export interface PreviewFrame {
  readonly element: HTMLIFrameElement;
  showPdf(bytes: Uint8Array): void;
  setBuildStatus(status: PreviewBuildState): void;
  setPreviewRoots(roots: PreviewBuildRoots): void;
  /** Shows the shown root's headings and marks on the reader's rail. */
  setDocumentMap(map: DocumentMap): void;
  /** Scrolls the reader to where its rail places a source line (1-based, project-relative). */
  revealSourceLine(file: string, line: number): void;
  /** The page's end of the channel to the reader's document map, for the rail the split draws in its sash; only this frame's messages reach it. */
  readonly rail: ViewRailChannel;
  /** Calls `listener` with each well-formed request the embedded reader sends; returns the unsubscribe. */
  onRequest(listener: (request: PreviewRequest) => void): () => void;
  /** Removes the iframe and frees the PDFs it handed over. */
  dispose(): void;
}

function previewReaderUrl(projectId: string, title: string): string {
  const query = new URLSearchParams({ preview: "1", project: projectId, title });
  return appPageUrl("reader", `?${query.toString()}`);
}

export function createPreviewFrame(container: HTMLElement, project: { id: string; title: string }): PreviewFrame {
  const element = Object.assign(document.createElement("iframe"), { className: "ls-preview-frame", title: project.title });
  const messages = createFrameMessages(element);
  const urls: string[] = [];
  const listeners = createListeners<PreviewRequest>();
  const onMessage = (event: MessageEvent): void => {
    if (event.origin !== location.origin || event.source === null || event.source !== element.contentWindow) return;
    const data: unknown = event.data;
    if (typeof data !== "object" || data === null || checkPreviewRequest(data as Record<string, unknown>) !== true) return;
    listeners.emit(data as PreviewRequest);
  };
  window.addEventListener("message", onMessage);
  container.append(element);
  // PLATFORM: Chrome takes an iframe document's prefers-color-scheme from its owner element, so a src set before append boots the reader light under a dark page.
  element.src = previewReaderUrl(project.id, project.title);

  const frame: PreviewFrame = {
    element,
    rail: createWindowRailChannel<RailToReader, ReaderToRail>(() => element.contentWindow),
    showPdf(bytes) {
      // TRAP: the reader may still be fetching the previous URL when the next PDF arrives, so a URL is revoked only when a third one replaces it.
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
      urls.push(url);
      if (urls.length > 2) URL.revokeObjectURL(urls.shift()!);
      messages.post({ type: "reloadDocument", pdfUrl: url });
    },
    setBuildStatus: (status) => messages.post({ type: "buildStatus", ...status }),
    setPreviewRoots(roots) {
      messages.post({ type: "previewRoots", roots });
    },
    setDocumentMap(map) {
      messages.post({ type: "documentMap", map });
    },
    revealSourceLine(file, line) {
      messages.post({ type: "revealSourceLine", file, line });
    },
    onRequest: (listener) => listeners.add(listener),
    dispose() {
      for (const url of urls.splice(0)) URL.revokeObjectURL(url);
      messages.dispose();
      listeners.clear();
      window.removeEventListener("message", onMessage);
      element.remove();
      openFrames.get(project.id)?.delete(frame);
    },
  };
  openFrames.set(project.id, (openFrames.get(project.id) ?? new Set<PreviewFrame>()).add(frame));
  return frame;
}

// --- Jumps: every source tab has its own preview frame, so a jump scrolls all of a project's frames, and the one its tab opens next ---

// How long after a jump a frame that gets its first map still scrolls to it: the tab the jump opened mounts its frame within this.
const PENDING_REVEAL_MS = 8000;
const openFrames = new Map<string, Set<PreviewFrame>>();
const pendingReveals = new Map<string, { file: string; line: number; until: number }>();

/** Scrolls every open preview frame of the project to a source line (1-based, project-relative), and a frame that mounts right after. */
function revealInFrames(projectId: string, file: string, line: number): void {
  for (const frame of openFrames.get(projectId) ?? []) frame.revealSourceLine(file, line);
  pendingReveals.set(projectId, { file, line, until: Date.now() + PENDING_REVEAL_MS });
}

/** Applies a jump made just before the frame had a map; once only. */
function applyPendingReveal(projectId: string, frame: Pick<PreviewFrame, "revealSourceLine">): void {
  const pending = pendingReveals.get(projectId);
  if (!pending || pending.until < Date.now()) return;
  pendingReveals.delete(projectId);
  frame.revealSourceLine(pending.file, pending.line);
}

function createFrameMessages(element: HTMLIFrameElement) {
  let loaded = false;
  // PLATFORM: messages sent before load reach about:blank; only the latest state can reference a live PDF URL.
  const held = new Map<PreviewFrameMessage["type"], PreviewFrameMessage>();
  const post = (message: PreviewFrameMessage): void => {
    if (!loaded) { held.set(message.type, message); return; }
    element.contentWindow?.postMessage(message, location.origin);
  };
  const onLoad = (): void => {
    loaded = true;
    for (const message of held.values()) post(message);
    held.clear();
  };
  element.addEventListener("load", onLoad);
  return { post, dispose() { held.clear(); element.removeEventListener("load", onLoad); } };
}

export type PreviewBuildEvent = { type: "building" } | { type: "pdf"; bytes: Uint8Array; mode: BuildKind } | { type: "result"; result: HelperCompileResult };

export interface PreviewBuildSource {
  build(projectId: string): Promise<unknown>;
  onBuild(listener: (event: PreviewBuildEvent) => void): () => void;
}

function statusOf(result: HelperCompileResult): PreviewBuildState {
  switch (result.status) {
    case "succeeded": return { state: "succeeded", errors: 0, builtAt: Date.now() };
    case "cancelled": return { state: "failed", errors: 0, stale: true };
    default: return { state: "failed", errors: Math.max(1, result.problems.length) };
  }
}

function rootsOf(main: string, result: HelperCompileResult, limits: PreviewLimits, options: BuildOptions | undefined, deck: PreviewDeck | undefined): PreviewBuildRoots {
  // The helper builds only the main file and keeps no raw log or source map the page can open.
  const root = { path: main, failed: result.status !== "succeeded", rawLog: false, sourceLinks: false, problems: derivePreviewProblems(result.problems), ...(deck ? { deck } : {}) };
  return createBuildRootsMessage({ main, focused: main, shown: main, roots: [root], limits, options: options !== undefined ? { ...options } : undefined });
}

export interface FollowedBuilds {
  /** The roots last posted to the frame. */
  roots(): PreviewBuildRoots | undefined;
  /** Posts the last roots again with the project's current limits and build options. */
  resendRoots(): void;
  dispose(): void;
}

/** Starts a build and keeps the frame in step with every build until disposed. */
export function watchBuilds(
  source: PreviewBuildSource, frame: Pick<PreviewFrame, "showPdf" | "setBuildStatus" | "setPreviewRoots">,
  project: { id: string; main: string | undefined; limits?: () => PreviewLimits; options?: () => BuildOptions; deck?: () => Promise<PreviewDeck | undefined> }, logger: ILogger,
): FollowedBuilds {
  let disposed = false;
  let last: HelperCompileResult | undefined;
  let posted: PreviewBuildRoots | undefined;
  // The main file as a talk or poster, read again after each build so a talk's notes follow its source.
  let deck: PreviewDeck | undefined;
  const post = (): void => {
    if (last === undefined || project.main === undefined) return;
    posted = rootsOf(project.main, last, project.limits?.() ?? {}, project.options?.(), deck);
    frame.setPreviewRoots(posted);
  };
  const readDeck = (): void => {
    void project.deck?.().then((next) => { if (!disposed) { deck = next; post(); } }, () => undefined);
  };
  const off = source.onBuild((event) => {
    if (disposed) return;
    if (event.type === "building") frame.setBuildStatus({ state: "building", errors: 0 });
    else if (event.type === "pdf") frame.showPdf(event.bytes);
    else {
      frame.setBuildStatus(statusOf(event.result));
      // A cancelled build has no problems of its own, so the roots of the last finished build stay; a project without a main file has no root to show.
      if (event.result.status !== "cancelled") { last = event.result; post(); readDeck(); }
    }
  });
  source.build(project.id).catch(async (error: unknown) => {
    await logger.error("preview", error, { action: "build", projectId: project.id });
    if (!disposed) frame.setBuildStatus({ state: "failed", errors: 1 });
  });

  return { roots: () => posted, resendRoots: post, dispose() { disposed = true; off(); } };
}

const MODULE = "writing.preview";

export interface PreviewRequestDeps {
  /** `folder` is absent while the project is not open on the page, so nothing is written for it. */
  project: { id: string; folder: string | undefined };
  fs: LibraryFileSystem;
  logger: ILogger;
  workspace: Pick<Workspace, "openTab">;
  /** The frame the requests come from; the editor cursor is revealed in it. */
  frame?: Pick<PreviewFrame, "revealSourceLine">;
  /** Opens a talk's audience view in a second browser tab, beside the presenter Present opens. */
  openAudience?: (deck: { projectId: string; path: string }) => Promise<void>;
  helperProject: {
    build(projectId: string): Promise<unknown>;
    lastFullPdf(projectId: string): Uint8Array | undefined;
    setBuild(projectId: string, patch: { autoCompile?: BuildSchedule; engine?: LatexEngine; haltOnError?: boolean }): void;
  };
  data: Pick<ProjectContentPort, "updateProjectSettings">;
  builds: Pick<FollowedBuilds, "roots" | "resendRoots">;
  /** The limits the roots carry; a saved change updates them. */
  limits: PreviewLimits;
  /** The build options the roots carry; a saved change updates them. */
  options: BuildOptions;
  updateSettings(patch: Partial<Pick<ExtensionSettings, "autoCompile" | "haltOnError">>): Promise<void>;
}

async function openProblem({ project, logger, workspace, builds }: PreviewRequestDeps, root: string, index: number): Promise<void> {
  const problem = builds.roots()?.roots.find((candidate) => candidate.path === root)?.problems[index];
  if (!problem?.file) {
    await logger.log("WARN", MODULE, "No source to open for the problem", { projectId: project.id, root, index });
    return;
  }
  workspace.openTab("source", { projectId: project.id, path: problem.file }, 0);
  // Problem lines count from 1; the editor reveals zero-based lines.
  showInOpenEditor(project.id, problem.file, Math.max(0, (problem.line ?? 1) - 1));
}

/** A talk's presenter (and its audience tab) or a poster's real-size preview, in the deck tab on the root's built PDF. */
/** Opens a project file at a 1-based line in its source tab; a path that leaves the project is not opened. */
function openSourceLine({ project, workspace, logger }: PreviewRequestDeps, file: string, line: number): Promise<void> {
  if (file.startsWith("/") || file.split("/").includes("..")) {
    return logger.log("WARN", MODULE, "The preview asked to open a file outside the project", { projectId: project.id, file });
  }
  workspace.openTab("source", { projectId: project.id, path: file }, 0);
  showInOpenEditor(project.id, file, Math.max(0, line - 1));
  revealInFrames(project.id, file, line);
  return Promise.resolve();
}

/** Scrolls the preview to the cursor of the project's editor focused last; the page has no SyncTeX, so the reader's rail places the line. */
async function revealCursor({ project, frame, logger }: PreviewRequestDeps): Promise<void> {
  const cursor = findOpenEditorCursor(project.id);
  if (!cursor) {
    showToast("Open a file of this project to show its cursor in the preview.");
    return;
  }
  frame?.revealSourceLine(cursor.path, cursor.line + 1);
  await logger.log("INFO", MODULE, "Revealed the editor cursor in the preview", { projectId: project.id, file: cursor.path, line: cursor.line + 1 });
}

async function openDeckView({ project, workspace, openAudience }: PreviewRequestDeps, root: string, view: "present" | "poster"): Promise<void> {
  const deck = { projectId: project.id, path: root };
  workspace.openTab("deck", { ...deck, view: view === "present" ? "presenter" : "poster" });
  if (view === "present") await openAudience?.(deck);
}

async function saveLimits(deps: PreviewRequestDeps, folder: string, change: Extract<PreviewRequest, { command: "setCheckLimits" }>["limits"]): Promise<void> {
  const check = deriveCheckLimitsPatch(change);
  await deps.data.updateProjectSettings(folder, { check });
  Object.assign(deps.limits, check);
  deps.builds.resendRoots();
}

/** Saves a per-user build setting, then applies it to the open build. */
async function saveUserOption(deps: PreviewRequestDeps, patch: { autoCompile: BuildSchedule } | { haltOnError: boolean }): Promise<void> {
  await deps.updateSettings(patch);
  Object.assign(deps.options, patch);
  deps.helperProject.setBuild(deps.project.id, patch);
  deps.builds.resendRoots();
  await deps.logger.log("INFO", MODULE, "Saved a build setting", { projectId: deps.project.id, ...patch });
}

async function saveEngine(deps: PreviewRequestDeps, folder: string, engine: LatexEngine): Promise<void> {
  await deps.data.updateProjectSettings(folder, { engine });
  deps.options.engine = engine;
  deps.helperProject.setBuild(deps.project.id, { engine });
  deps.builds.resendRoots();
  await deps.logger.log("INFO", MODULE, "Saved the project's LaTeX engine", { projectId: deps.project.id, engine });
}

async function answer(deps: PreviewRequestDeps, request: PreviewRequest): Promise<void> {
  const { project, logger } = deps;
  const folder = project.folder;
  const writes = request.command === "setCheckLimits" || request.command === "setEngine" || (request.command === "runCommand" && request.id === "markVersion");
  if (writes && folder === undefined) await logger.log("WARN", MODULE, "The preview's project is not open, so nothing was written", { command: request.command, projectId: project.id });
  else if (request.command === "recompile") await deps.helperProject.build(project.id);
  else if (request.command === "openProblem") await openProblem(deps, request.root, request.index);
  else if (request.command === "openDeckView") await openDeckView(deps, request.root, request.view);
  else if (request.command === "openSourceLine") await openSourceLine(deps, request.file, request.line);
  else if (request.command === "revealCursor") await revealCursor(deps);
  else if (request.command === "setCheckLimits") await saveLimits(deps, folder as string, request.limits);
  else if (request.command === "setEngine") await saveEngine(deps, folder as string, request.engine);
  else if (request.command === "setAutoCompile") await saveUserOption(deps, { autoCompile: request.mode });
  else if (request.command === "setHaltOnError") await saveUserOption(deps, { haltOnError: request.on });
  else if (request.command === "runCommand" && request.id === "markVersion") await writeProjectVersion({ fs: deps.fs, logger, lastFullPdf: deps.helperProject.lastFullPdf }, { id: project.id, folder: folder as string });
  // The history tab lists the versions to compare.
  else if (request.command === "runCommand" && request.id === "compareVersions") deps.workspace.openTab("history", { projectId: project.id }, 1);
  else await logger.log("WARN", MODULE, "the library page does not handle this preview request", { command: request.command, projectId: project.id });
}

/** @returns the frame's request listener; a failed request is logged with its command. */
export function createPreviewRequestHandler(deps: PreviewRequestDeps): (request: PreviewRequest) => void {
  return (request) => {
    answer(deps, request).catch((error: unknown) => deps.logger.error(MODULE, error, { action: request.command, projectId: deps.project.id }));
  };
}

// --- The document map: the main file's headings and marks, sent to the frame after every build or project file change ---

const MAP_MODULE = "writing.documentMap";
// Edits reach the map with the build they trigger; a burst of builds or file changes is read once.
const MAP_DELAY_MS = 400;

export interface DocumentMapFollowDeps {
  project: Extract<ProjectEntry, { kind: "ready" }>;
  fs: Pick<LibraryFileSystem, "readText">;
  logger: ILogger;
  frame: Pick<PreviewFrame, "setDocumentMap" | "revealSourceLine">;
  builds: Pick<PreviewBuildSource, "onBuild">;
}

/** Sends the map now and again after every finished build or project file change; returns the function that stops it. */
export function followDocumentMap({ project, fs, logger, frame, builds }: DocumentMapFollowDeps): () => void {
  const { main, folder } = project;
  const projectId = project.settings.id;
  if (main === undefined) return () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request = 0;
  let stopped = false;

  const readFile = async (path: string): Promise<string | undefined> => {
    const open = readOpenEditorText(projectId, path);
    if (open !== undefined) return open;
    try { return await fs.readText(`${folder}/${path}`); } catch { return undefined; }
  };

  const send = async (): Promise<void> => {
    const mine = ++request;
    try {
      const comments = await readFile(COMMENTS_PATH).then((text) => (text === undefined ? undefined : parseCommentsQmd(text)));
      const map = await buildDocumentMap({
        format: project.settings.format, root: main, read: readFile,
        ...(comments ? { threads: deriveCommentThreads(comments), suggestions: deriveSuggestions(comments) } : {}),
      });
      if (stopped || mine !== request) return;
      frame.setDocumentMap(map);
      applyPendingReveal(projectId, frame);
    } catch (error) {
      await logger.error(MAP_MODULE, error, { action: "build the document map", projectId });
    }
  };
  const soon = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void send(), MAP_DELAY_MS);
  };

  void send();
  const offBuild = builds.onBuild((event) => { if (event.type === "result") soon(); });
  const offFiles = onProjectFileChange((change) => { if (change.projectId === projectId) soon(); });
  return () => {
    stopped = true;
    clearTimeout(timer);
    offBuild();
    offFiles();
  };
}
