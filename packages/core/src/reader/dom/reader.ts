/**
 * Starts the reader: boots pdf.js, builds the chrome around it and connects it to a host. The VS Code webview and the
 * browser extension page both call startReader with their own boot parameters and transport.
 */
import type { ReaderStartupParams } from "../index.js";
import { attachSourceFacts, attachSourceOutline } from "./sourceFacts.js";
import type { QmdViewStatePort } from "../../qmd/index.js";
import type { AiProvider } from "../../ai/credentials.js";
import { installPolyfills } from "./polyfills.js";
import { ThemeController } from "./theme.js";
import {
  type ReaderContext, installTextLayerFocusGuard, HostBridge, type ReaderTransport, type PerfMarks, createPdfjsReader,
} from "./readerSession.js";
import { bootPdfjs, describeLoadError, PdfReloader, PdfUnavailableError, loadPdf, type PdfSourceHooks } from "./pdfLoader.js";
import { PreviewEmpty } from "./previewEmpty.js";
import type { LogsView } from "./previewProblems.js";
import { attachReaderHostMessages, buildReaderUi, mountReaderConsult, type ReaderUi } from "./readerUi.js";
import { DeferredHover } from "./deferredHover.js";
import type { ConsultSetup } from "../../writing/consult/dom/createConsult.js";
import { ReadingPositionRestore, createActionRunner, attachExternalUrls, reportFirstRender } from "./startup.js";
import { attachCitationClicks, PreviewCitations } from "./citations.js";
import { ChangeMarks } from "./findMarks.js";
import { Keyboard, SourceSync } from "./navigation.js";
import { DocumentMapLayout } from "./documentMap.js";
import { findElement, type ReaderRailChannel } from "../../ui/dom/index.js";
import { setReaderScope } from "./scope.js";

interface ReaderStartOptions {
  boot: ReaderStartupParams;
  transport: ReaderTransport;
  /** Created by the entry's first statement so `scriptStart` still measures the whole open. */
  perf: PerfMarks;
  /** How the paper's bytes and the pdf.js worker are obtained; VS Code uses the defaults. */
  pdf?: PdfSourceHooks;
  /** Where collapsed cells and sections and the Advanced switch of the open notes are kept; absent keeps nothing. */
  viewState?: QmdViewStatePort;
  /** Stores an AI provider key where the host's equation port reads it; given, the equation card asks for the key inline. Only a host in the same page passes it (the browser). */
  saveAiKey?: (provider: AiProvider, key: string) => Promise<void>;
  /** Resolves the host's consult once the UI is built (never in a build preview); undefined or a rejection leaves the toolbar without Consult. */
  consult?: () => Promise<ConsultSetup | undefined>;
  /**
   * The element the reader is mounted in when it shares the page with other content (it gets `rd-scope`); state classes,
   * theme tokens and popovers go on it instead of <html> and <body>, and keys typed outside it are not the reader's.
   * Absent, the reader owns the document.
   */
  scope?: HTMLElement;
  /**
   * A build preview's channel to the document map rail in the split's sash (mountDocumentMapRail); the reader publishes the map's layout
   * on it and carries out the rail's clicks. Absent (a paper, a preview without a split) there is no rail.
   */
  railChannel?: ReaderRailChannel | undefined;
}

/**
 * Builds the reader around the shell already in the document (READER_SHELL_BODY) and connects it to a host. Call once per document.
 * A build preview whose PDF does not exist yet shows its empty state instead (startPreview).
 * @returns resolves once the viewer (or a preview's empty state) is wired; on a load failure shows #error-msg and rejects so the host can log it.
 */
export function startReader({ boot, transport, perf, pdf, viewState, saveAiKey, consult, scope, railChannel }: ReaderStartOptions): Promise<void> {
  setReaderScope(scope);
  installPolyfills();
  installTextLayerFocusGuard();

  const host = new HostBridge(transport);
  const container = findElement<HTMLDivElement>("viewerContainer");
  const loadingMsg = findElement("loading-msg");
  const errorMsg = findElement("error-msg");
  const restore = new ReadingPositionRestore(host);
  const theme = new ThemeController(container, boot.themePreference, boot.effectiveTheme, boot.preview);
  host.on("applyTheme", (msg) => theme.apply(msg.theme, msg.effectiveTheme, msg.customTheme));
  host.on("customThemes", (msg) => theme.setCustomThemes(msg.themes));
  const sourceFacts = attachSourceFacts(host);

  type Loaded = Awaited<ReturnType<typeof loadPdf>>;

  /** Builds the reader around an opened document; `logs` is the empty state's logs view, which the preview chrome takes over. */
  function openDocument(loaded: Loaded, logs?: LogsView): ReaderUi {
    const parts = createPdfjsReader(loaded.viewerLib, loaded.pdfDocument, container, findElement<HTMLDivElement>("viewer"), theme.pageTheme, boot.preview);
    const ctx: ReaderContext = { boot, host, container, prefs: boot.prefs, viewState, saveAiKey, sourceFacts, ...loaded, ...parts };
    theme.attach(ctx.pdfViewer);
    const ui = wireReader(ctx, theme, perf, restore, loadingMsg, new PdfReloader(ctx, pdf ?? {}), logs);
    if (railChannel) { new DocumentMapLayout(ctx, (message) => host.post(message), railChannel); }
    if (consult && !boot.preview) { attachConsult(ctx, ui, consult); }
    return ui;
  }

  const showError = (err: unknown): never => {
    loadingMsg.hidden = true;
    errorMsg.hidden = false;
    errorMsg.textContent = describeLoadError(err);
    throw err;
  };

  if (boot.preview) { return startPreview({ boot, host, perf, pdf, container, loadingMsg, openDocument, showError }); }
  return loadPdf(boot.assets, perf, pdf).then((loaded) => { openDocument(loaded); }).catch(showError);
}

interface PreviewStart {
  boot: ReaderStartupParams;
  host: HostBridge;
  perf: PerfMarks;
  pdf: PdfSourceHooks | undefined;
  container: HTMLElement;
  loadingMsg: HTMLElement;
  openDocument(loaded: Awaited<ReturnType<typeof loadPdf>>, logs?: LogsView): ReaderUi;
  showError(err: unknown): never;
}

/**
 * Opens a build preview, whose PDF may not exist yet. Until a read finds it the preview shows its empty state, driven by
 * the host's buildStatus, previewRoots and showLogs, and every reloadDocument reads again; the first readable PDF starts
 * the reader in place, and attachReaderHostMessages takes those messages over (the handlers here stop acting).
 * @returns resolves once the document or the empty state is shown; rejects on any other load failure before that, after showing #error-msg.
 */
function startPreview({ boot, host, perf, pdf, container, loadingMsg, openDocument, showError }: PreviewStart): Promise<void> {
  const libs = bootPdfjs(boot.assets, perf, pdf);
  const empty = new PreviewEmpty({ post: (msg) => host.post(msg), logsParent: container.parentElement ?? container });
  let opened = false;
  let emptyShown = false;
  let loading = false;
  // A reloadDocument that arrived while a read was in flight; that read may predate the file, so one more read follows a miss.
  let again = false;
  let settle: { resolve(): void; reject(err: unknown): void };
  const started = new Promise<void>((resolve, reject) => { settle = { resolve, reject }; });

  const showEmpty = (): void => {
    if (emptyShown || opened) { return; }
    emptyShown = true;
    loadingMsg.hidden = true;
    empty.show();
    // The host holds build status, roots and reloads until ready; the document posts ready again once it is laid out.
    host.post({ command: "ready", totalPages: 0 });
    settle.resolve();
  };

  const attempt = (): void => {
    if (opened) { return; }
    if (loading) { again = true; return; }
    loading = true;
    again = false;
    loadPdf(boot.assets, perf, pdf, libs).then((loaded) => {
      loading = false;
      opened = true;
      empty.hide();
      try {
        const ui = openDocument(loaded, empty.logs);
        // The chrome starts from what the empty state was last told.
        if (empty.lastRoots) { ui.previewChrome?.applyRoots(empty.lastRoots); }
        if (empty.lastBuild) { ui.previewChrome?.applyBuild(empty.lastBuild); }
        settle.resolve();
      } catch (err) {
        try { showError(err); } catch (shown) { settle.reject(shown); }
      }
    }, (err: unknown) => {
      loading = false;
      if (err instanceof PdfUnavailableError) {
        showEmpty();
        if (again) { attempt(); }
        return;
      }
      if (!emptyShown) {
        try { showError(err); } catch (shown) { settle.reject(shown); }
        return;
      }
      console.warn("LabShelf reader: the preview PDF could not be opened", err);
    });
  };

  host.on("buildStatus", (msg) => {
    if (opened) { return; }
    empty.applyBuild(msg);
    showEmpty();
  });
  host.on("previewRoots", (msg) => { if (!opened) { empty.applyRoots(msg.roots); } });
  host.on("showLogs", (msg) => { if (!opened) { empty.openLogs(msg.root); } });
  host.on("reloadDocument", (msg) => {
    if (opened) { return; }
    if (msg.pdfUrl !== undefined) { boot.assets.pdfUrl = msg.pdfUrl; }
    attempt();
  });
  attempt();
  return started;
}

/** Asks the host for its consult once and shows it in the toolbar; leaving the page closes its windows, which flushes and releases their files. */
function attachConsult(ctx: ReaderContext, ui: ReaderUi, resolve: () => Promise<ConsultSetup | undefined>): void {
  void resolve().then((setup) => {
    if (!setup) { return; }
    const mounted = mountReaderConsult(ctx, ui, setup);
    window.addEventListener("pagehide", () => { void mounted.dispose(); }, { once: true });
  }, (error: unknown) => console.warn("LabShelf reader: the consult is not available", error));
}

/** Connects the open document to its UI, keyboard and host traffic. */
function wireReader(
  ctx: ReaderContext,
  theme: ThemeController,
  perf: PerfMarks,
  restore: ReadingPositionRestore,
  loadingMsg: HTMLElement,
  reloader: PdfReloader,
  logs?: LogsView,
): ReaderUi {
  const ui = buildReaderUi(ctx, theme, logs);
  attachSourceOutline(ctx.sourceFacts, ui.navigation);
  const citations = new PreviewCitations(ctx);
  const hover = new DeferredHover(ctx, theme, citations, ui.glossary);
  const keyboard = new Keyboard(ctx, createActionRunner({ ctx, ui, hover }));
  attachReaderHostMessages({ ctx, ui, keyboard, hover, reloader, sourceSync: new SourceSync(ctx), changeMarks: new ChangeMarks(ctx), citations });
  attachExternalUrls(findElement("viewer"), ctx.host);
  attachCitationClicks(findElement("viewer"), ctx, citations);
  restore.attach({ ctx, ui, theme, perf, loadingMsg });
  reportFirstRender(ctx, theme, perf, hover);
  return ui;
}
