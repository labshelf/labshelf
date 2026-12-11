// Present and Poster Preview: the audience and presenter panels with the host relay of presenter messages between them, and the one poster preview panel backed by a calibration store.
import * as vscode from "vscode";

import { formatError, parseDeck, readSourceDeckNotes, type SourceDeckFormat, type TalkPages } from "@labshelf/core";
import { resolvePdfjsUris } from "../../reader/index.js";
import { webviewChunksDir } from "../../ui/index.js";
import type { DeckCommandDeps } from "./commands.js";
import { parsePanelPageMessage, type CalibrationStore, type DeckHostMessage, type DeckMode, type PanelPageMessage } from "./deckMessages.js";
import { readThemeText } from "./deckSync.js";
import { bundleDirectory, deckPanelHtml } from "./provider.js";

const MODULE = "writing/deckEditor";
const MOVE_TO_NEW_WINDOW = "workbench.action.moveEditorToNewWindow";

type PanelMode = Exclude<DeckMode, "edit">;

/** The text of the deck file: an open document's (with unsaved edits) or the disk's; undefined when it cannot be read. */
export async function readDeckText(uri: vscode.Uri): Promise<string | undefined> {
  const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());
  if (open) return open.getText();
  try {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return undefined;
  }
}

/** The kind a deck file declares, else the one its folder (talks/ or posters/) implies. */
export async function readDeckKind(uri: vscode.Uri): Promise<"talk" | "poster" | null> {
  const text = await readDeckText(uri);
  const declared = text === undefined ? undefined : parseDeck(text).model?.kind;
  if (declared) return declared;
  return uri.path.includes("/posters/") ? "poster" : uri.path.includes("/talks/") ? "talk" : null;
}

const isPresenterWire = (value: unknown): value is { type: "presenter"; message?: unknown } => typeof value === "object" && value !== null && (value as { type?: unknown }).type === "presenter";

const isExitWire = (value: { message?: unknown }): boolean => typeof value.message === "object" && value.message !== null && (value.message as { type?: unknown }).type === "exit";

/**
 * Forwards every message of type "presenter" from one webview to the other unchanged, both ways, and drops everything else; an exit
 * (Escape in either view) is forwarded and then reported to `onExit`, since the pages cannot close their own panels.
 */
export function relayPresenter(a: vscode.Webview, b: vscode.Webview, onExit?: () => void): vscode.Disposable {
  const forward = (to: vscode.Webview) => (raw: unknown): void => {
    if (!isPresenterWire(raw)) return;
    void to.postMessage(raw);
    if (isExitWire(raw)) onExit?.();
  };
  const subscriptions = [a.onDidReceiveMessage(forward(b)), b.onDidReceiveMessage(forward(a))];
  return new vscode.Disposable(() => { while (subscriptions.length) subscriptions.pop()?.dispose(); });
}

/**
 * A source talk or poster shown from its built PDF: the PDF file, the source's format and text (for the notes) and each page's slide from
 * the build's page map with its frame number and part total (readTalkPages; absent when the build left none, and then no page carries notes).
 */
export interface PdfPanelSource { pdf: vscode.Uri; format: SourceDeckFormat; text: string; pages?: Pick<TalkPages, "slideOfPage" | "numberOfPage" | "totalOfPage"> }

/** `slide` is the 0-based slide the Present views start at. */
interface PanelRequest { deckUri: vscode.Uri; mode: PanelMode; title: string; deps: DeckCommandDeps; pdf?: PdfPanelSource; slide?: number }

/** A webview panel on the deck bundle that answers the page's ready message with an init for its mode, and every other page message through `handle`. */
async function openDeckPanel(request: PanelRequest, handle: (message: PanelPageMessage, post: (message: DeckHostMessage) => void) => Promise<void>): Promise<vscode.WebviewPanel> {
  const { deckUri, mode, title, deps, pdf, slide } = request;
  const folder = vscode.Uri.joinPath(deckUri, "..");
  const themeUri = vscode.Uri.joinPath(folder, "theme.css");
  const pdfjs = pdf ? deps.locatePdfjs?.() ?? null : null;
  // In the active group: a panel beside the deck editor would squeeze both (the audience then moves to its own window).
  const panel = vscode.window.createWebviewPanel("labshelf.deckPanel", title, vscode.ViewColumn.Active, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: [bundleDirectory(deps.extensionUri), webviewChunksDir(deps.extensionUri), folder, ...(pdf ? [vscode.Uri.joinPath(pdf.pdf, "..")] : []), ...(pdfjs ? [pdfjs.root, vscode.Uri.joinPath(pdfjs.pdfjs, "..")] : [])],
  });
  const post = (message: DeckHostMessage): void => { void panel.webview.postMessage(message); };
  const start = slide === undefined ? {} : { slide };
  const sendInit = async (): Promise<void> => {
    if (pdf) {
      const urls = resolvePdfjsUris(panel.webview, pdfjs);
      if (!urls) throw new Error("PDF.js is not installed, so the PDF cannot be shown.");
      const assets = { pdfjsUrl: urls.pdfjsWebviewUri.toString(), workerUrl: urls.workerWebviewUri.toString(), cMapUrl: urls.cMapWebviewUrl, stdFontUrl: urls.standardFontWebviewUrl, wasmUrl: urls.wasmWebviewUrl, iccUrl: urls.iccWebviewUrl };
      // The version in the query makes a rebuilt PDF bypass the webview cache.
      const pdfUrl = `${panel.webview.asWebviewUri(pdf.pdf).toString()}?v=${Date.now()}`;
      post({ type: "init", mode, ...start, deck: "", theme: "", version: 0, assetBase: "", kind: mode === "poster" ? "poster" : "talk", pdf: { url: pdfUrl, assets, notes: readSourceDeckNotes(pdf.format, pdf.text), ...(pdf.pages && { slideOfPage: pdf.pages.slideOfPage, numberOfPage: pdf.pages.numberOfPage, totalOfPage: pdf.pages.totalOfPage }) } });
      return;
    }
    const deck = (await readDeckText(deckUri)) ?? "";
    const theme = await readThemeText(themeUri);
    post({ type: "init", mode, ...start, deck, theme, version: 0, assetBase: `${panel.webview.asWebviewUri(folder).toString()}/`, kind: parseDeck(deck).model?.kind ?? null });
  };
  const subscription = panel.webview.onDidReceiveMessage((raw: unknown) => {
    const message = parsePanelPageMessage(raw);
    if (!message) return;
    const run = message.type === "ready" ? sendInit() : handle(message, post);
    void run.catch((error: unknown) => {
      void deps.logger.error(MODULE, error, { action: message.type, mode });
      post({ type: "error", message: formatError(error) });
    });
  });
  panel.onDidDispose(() => subscription.dispose());
  panel.webview.html = await deckPanelHtml(panel.webview, deps.extensionUri, title);
  return panel;
}

/** A deck's folder name (deck.html, main.tex or main.typ in talks/<name>/), else the file name of a project's own main file. */
const deckLabel = (deckUri: vscode.Uri): string => {
  const parts = deckUri.path.split("/");
  return /^(talks|posters)$/.test(parts.at(-3) ?? "") ? parts.at(-2) ?? "deck" : parts.at(-1) ?? "deck";
};

/**
 * Opens the presenter panel and the audience panel of a talk at `slide` (0-based; the first when absent), relays presenter messages between
 * them through the host, then moves the audience panel to a new window; closing either, or Escape in either, closes both.
 */
export async function openPresenterPanels(deckUri: vscode.Uri, deps: DeckCommandDeps, pdf?: PdfPanelSource, slide?: number): Promise<{ audience: vscode.WebviewPanel; presenter: vscode.WebviewPanel }> {
  const label = deckLabel(deckUri);
  const ignore = async (): Promise<void> => {};
  const shared = { deckUri, deps, ...(pdf ? { pdf } : {}), ...(slide === undefined ? {} : { slide }) };
  const presenter = await openDeckPanel({ ...shared, mode: "presenter", title: `Presenter: ${label}` }, ignore);
  const audience = await openDeckPanel({ ...shared, mode: "audience", title: `Audience: ${label}` }, ignore);
  const relay = relayPresenter(audience.webview, presenter.webview, () => closeBoth());
  let closing = false;
  const closeBoth = (): void => {
    if (closing) return;
    closing = true;
    relay.dispose();
    audience.dispose();
    presenter.dispose();
  };
  audience.onDidDispose(closeBoth);
  presenter.onDidDispose(closeBoth);
  // The audience panel was created last, so it is the active editor the command moves.
  try {
    await vscode.commands.executeCommand(MOVE_TO_NEW_WINDOW);
  } catch (error) {
    void deps.logger.log("WARN", MODULE, "The audience panel could not be moved to a new window.", { error: formatError(error) });
  }
  return { audience, presenter };
}

/** Opens the Poster Preview panel of a poster; the page loads and saves its calibration through the store, answered by request id. */
export async function openPosterPreviewPanel(deckUri: vscode.Uri, deps: DeckCommandDeps, store: CalibrationStore, pdf?: PdfPanelSource): Promise<vscode.WebviewPanel> {
  const panel = await openDeckPanel({ deckUri, mode: "poster", title: `Poster Preview: ${deckLabel(deckUri)}`, deps, ...(pdf ? { pdf } : {}) }, async (message, post) => {
    if (message.type !== "calibration") return;
    if (message.action === "load") {
      const calibration = await store.load();
      post(calibration ? { type: "calibration", id: message.id, calibration } : { type: "calibration", id: message.id });
      return;
    }
    await store.save(message.calibration);
    post({ type: "calibration", id: message.id, calibration: message.calibration });
  });
  if (!pdf) followDeckEdits(panel, deckUri);
  return panel;
}

const FOLLOW_DELAY_MS = 300;

/** Sends the panel the deck and its theme again after each edit of either (debounced), so the preview shows the poster as edited. */
function followDeckEdits(panel: vscode.WebviewPanel, deckUri: vscode.Uri): void {
  const themeUri = vscode.Uri.joinPath(deckUri, "..", "theme.css");
  const watched = new Set([deckUri.toString(), themeUri.toString()]);
  let version = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const send = async (): Promise<void> => {
    const deck = await readDeckText(deckUri);
    if (deck === undefined) return;
    const theme = await readThemeText(themeUri);
    void panel.webview.postMessage({ type: "update", deck, theme, version: ++version } satisfies DeckHostMessage);
  };
  const subscription = vscode.workspace.onDidChangeTextDocument((event) => {
    if (!watched.has(event.document.uri.toString()) || event.contentChanges.length === 0) return;
    clearTimeout(timer);
    timer = setTimeout(() => { void send(); }, FOLLOW_DELAY_MS);
  });
  panel.onDidDispose(() => { clearTimeout(timer); subscription.dispose(); });
}
