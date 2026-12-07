// Reader page pieces that tests import without running the page: the browser-chord guards, the library-changed notice and the build-preview mode.
import type { BuildState, DocumentMap, ILogger, PaperRecord, PreviewPorts, PreviewRequest, PreviewBuildRoots, ReaderHostController, SidecarChange } from "@labshelf/core";
import { PdfUnavailableError, createWindowRailChannel, type ReaderRailChannel } from "@labshelf/core/dom";
import { bx, type LibraryChangedEvent, type ReaderThemesChangedEvent } from "../../platform";
import { runsOnSite } from "../../platform/extensionPort";

/** @returns whether the page runs on an Apple platform, where the command key is the shortcut modifier. */
export function isMacPlatform(): boolean {
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
}

/** Chords VS Code's webview frame swallows (print, save) and drops that would navigate the tab away from the paper. */
export function installPageGuards(): void {
  const mac = isMacPlatform();
  document.addEventListener("keydown", (e) => {
    const mod = mac ? e.metaKey : e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && !e.altKey && (key === "p" || key === "s")) { e.preventDefault(); return; }
    // Firefox opens Quick Find on these when nothing handles them; the reader has its own find bar.
    const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
    if (!typing && !mod && !e.altKey && (e.key === "/" || e.key === "'") && !e.defaultPrevented) e.preventDefault();
  });
  for (const type of ["dragover", "drop"] as const) {
    document.addEventListener(type, (e) => e.preventDefault());
  }
}

// The site has no runtime messages between pages: the library page listens on the first channel (platform/bx.web.ts watchVisibility) and
// the reader pages on the second (readerTabs.ts onReaderThemesChanged).
const SITE_LIBRARY_CHANNEL = "labshelf-library";
const SITE_READER_CHANNEL = "labshelf-reader";

/** Posts `message` to the other pages of the site on a BroadcastChannel; nothing when the browser has none. */
function postOnChannel(name: string, message: LibraryChangedEvent | ReaderThemesChangedEvent): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(name);
  channel.postMessage(message);
  channel.close();
}

export function sendSidecarChange(paperId: string, change: SidecarChange): void {
  // A theme change shows nowhere in the library.
  if (change.kind === "theme") return;
  const onSite = runsOnSite();
  if (change.kind === "customThemes") {
    // runtime.sendMessage reaches every other extension page, not this one, which already shows the list.
    const themesChanged: ReaderThemesChangedEvent = { type: "reader.themesChanged", themes: change.themes };
    if (onSite) postOnChannel(SITE_READER_CHANNEL, themesChanged);
    else void bx.runtime.sendMessage(themesChanged).catch(() => undefined);
    return;
  }
  const changed: LibraryChangedEvent = { type: "library.changed", reason: "annotations", paperId };
  if (onSite) { postOnChannel(SITE_LIBRARY_CHANNEL, changed); return; }
  // Chrome rejects when no page is listening; that is not an error here.
  void bx.runtime.sendMessage(changed).catch(() => undefined);
}

// Turns the reader page into a build preview embedded by the library page: PDFs, build states and roots come from the parent page, requests go back to it.
// Opened as reader/index.html?preview=1&project=<id>&title=<name>.
const BUILD_STATES: readonly BuildState[] = ["building", "succeeded", "failed"];

export function findPreviewPaper(search: string): PaperRecord | undefined {
  const query = new URLSearchParams(search);
  if (query.get("preview") !== "1") return undefined;
  const project = query.get("project") ?? "";
  return { id: `preview:${project}`, title: query.get("title") ?? project, path: "", citeKey: "", status: "reading" };
}

function isFromParentPage(event: MessageEvent): boolean {
  return event.origin === location.origin && event.source === window.parent && window.parent !== window;
}

function isPreviewRoots(v: unknown): v is PreviewBuildRoots {
  if (typeof v !== "object" || v === null) return false;
  const roots = v as Record<string, unknown>;
  return typeof roots["main"] === "string" && typeof roots["shown"] === "string" && Array.isArray(roots["roots"]);
}

// The parent page is this extension's own library page, so the shape is checked, not every entry.
function isDocumentMap(v: unknown): v is DocumentMap {
  if (typeof v !== "object" || v === null) return false;
  const map = v as Record<string, unknown>;
  return typeof map["root"] === "string" && Array.isArray(map["headings"]) && Array.isArray(map["marks"]) && Array.isArray(map["segments"]) && typeof map["body"] === "object";
}

/**
 * Listens to the parent page's `reloadDocument`, `buildStatus` and `previewRoots` messages.
 * @returns the readBytes hook that reads the latest PDF the page handed over, waiting for the first one; a build status that
 *   arrives first means no PDF exists yet, so the hook rejects with PdfUnavailableError and the reader shows its empty state
 *   (the host holds the status until the reader is ready), then loads the PDF when the first `reloadDocument` arrives.
 */
export function attachPreviewPage(host: Pick<ReaderHostController, "reloadDocument" | "setBuildStatus" | "setPreviewRoots" | "setDocumentMap" | "revealSourceLine">): () => Promise<ArrayBuffer> {
  let latestUrl: string | undefined;
  let gotFirst: (url: string) => void = () => undefined;
  const first = new Promise<string>((resolve) => { gotFirst = resolve; });
  let statusBeforePdf: () => void = () => undefined;
  const noPdf = new Promise<undefined>((resolve) => { statusBeforePdf = () => resolve(undefined); });
  // Set once readBytes gave up for lack of a PDF: the first one that arrives then reloads the reader instead of answering a read.
  let gaveUp = false;
  window.addEventListener("message", (event: MessageEvent) => {
    if (!isFromParentPage(event)) return;
    const msg = event.data as { type?: unknown; pdfUrl?: unknown; state?: unknown; errors?: unknown; stale?: unknown; builtAt?: unknown; roots?: unknown; map?: unknown; file?: unknown; line?: unknown };
    if (msg.type === "reloadDocument" && typeof msg.pdfUrl === "string" && msg.pdfUrl.startsWith("blob:")) {
      const isFirst = latestUrl === undefined;
      latestUrl = msg.pdfUrl;
      // The URL changes on every build; reloading without one keeps the reader's page, offset and zoom.
      if (isFirst) gotFirst(latestUrl);
      if (!isFirst || gaveUp) host.reloadDocument();
    } else if (msg.type === "buildStatus" && BUILD_STATES.includes(msg.state as BuildState)) {
      if (latestUrl === undefined) statusBeforePdf();
      host.setBuildStatus(msg.state as BuildState, typeof msg.errors === "number" ? msg.errors : 0, {
        ...(typeof msg.stale === "boolean" ? { stale: msg.stale } : {}),
        ...(typeof msg.builtAt === "number" ? { builtAt: msg.builtAt } : {}),
      });
    } else if (msg.type === "previewRoots" && isPreviewRoots(msg.roots)) {
      host.setPreviewRoots(msg.roots);
    } else if (msg.type === "documentMap" && isDocumentMap(msg.map)) {
      host.setDocumentMap(msg.map);
    } else if (msg.type === "revealSourceLine" && typeof msg.file === "string" && typeof msg.line === "number") {
      host.revealSourceLine(msg.file, msg.line);
    }
  });
  return async () => {
    if (latestUrl === undefined && await Promise.race([first, noPdf]) === undefined) {
      gaveUp = true;
      throw new PdfUnavailableError("preview.pdf", 404);
    }
    const url = latestUrl ?? "";
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not read the preview PDF (HTTP ${response.status}).`);
    return response.arrayBuffer();
  };
}

/** The reader's end of the channel to the document map rail the parent page draws in its split's sash; none when the page is not embedded. */
export function createPreviewRailChannel(): ReaderRailChannel | undefined {
  return window.parent === window ? undefined : createWindowRailChannel(() => window.parent);
}

/** The reader's preview ports: each request goes to the parent page, which carries it out. */
export function createPreviewPorts(logger: ILogger): PreviewPorts {
  const ask = async (request: PreviewRequest): Promise<void> => { window.parent.postMessage(request, location.origin); };
  let warnedLookup = false;
  return {
    showSource: (point) => ask({ command: "showSource", point }),
    async lookupCitation(query) {
      // The parent page answers no citation lookups; warn once, since the reader asks on every hover.
      if (!warnedLookup) void logger.log("WARN", "reader", "preview citation lookup is not available", { link: query.link });
      warnedLookup = true;
      return [];
    },
    openCitedPaper: (paperId, page) => ask({ command: "openCitedPaper", paperId, ...(page !== undefined ? { page } : {}) }),
    recompile: () => ask({ command: "recompile" }),
    revealCursor: () => ask({ command: "revealCursor" }),
    openProblem: (root, index) => ask({ command: "openProblem", root, index }),
    openRawLog: (root) => ask({ command: "openRawLog", root }),
    openDeckView: (root, view) => ask({ command: "openDeckView", root, view }),
    runCommand: (id) => ask({ command: "runCommand", id }),
    setCheckLimits: (limits) => ask({ command: "setCheckLimits", limits }),
    setAutoCompile: (mode) => ask({ command: "setAutoCompile", mode }),
    setEngine: (engine) => ask({ command: "setEngine", engine }),
    setHaltOnError: (on) => ask({ command: "setHaltOnError", on }),
  };
}
