// Desktop deck export: Export HTML writes the single-file deck, Export PDF prints it through Chromium or opens the print fallback; each asks where to save, under a name of its own per variant.
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";

import {
  Logger, POSTER_PDF_CHOICES, TALK_PDF_CHOICES, deckExportFileName, deckExportName, exportDeckHtml, formatError, keepDeckExportFolder, lastDeckExportFolder, parseDeck,
  type DeckExportVariant, type ILogger, type PrintMarksOptions, type TalkPdfLayout,
} from "@labshelf/core";
import { createSharedChromiumProvider, exportDeckPdf, findSystemChromium, type ChromiumCandidate, type ManagedChromiumProvider } from "@labshelf/core/decks/node";
import { renderMathSvg } from "@labshelf/core/math";
import { announceExported } from "../../ui/index.js";

export interface DeckExportDeps { exportPdf: typeof exportDeckPdf; exportHtml: typeof exportDeckHtml; logger: ILogger; chromium?: ManagedChromiumProvider }

const MODULE = "decks/export";
const EXPORT_PDF = "labshelf.decks.exportPdf";
const EXPORT_HTML = "labshelf.decks.exportHtml";
const INSTALL_CHROMIUM = "Install Chromium";

/** The deck's document with its unsaved edits written to disk. */
async function savedDeckText(deckUri: vscode.Uri): Promise<string> {
  const open = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === deckUri.toString());
  const doc = open ?? await vscode.workspace.openTextDocument(deckUri);
  if (doc.isDirty) { await doc.save(); }
  return doc.getText();
}

function readerOf(folder: string): { theme: Promise<string>; readAsset(assetPath: string): Promise<Uint8Array | undefined> } {
  const read = async (file: string): Promise<Uint8Array | undefined> => {
    try {
      return await vscode.workspace.fs.readFile(vscode.Uri.file(file));
    } catch {
      return undefined;
    }
  };
  return {
    theme: read(path.join(folder, "theme.css")).then((bytes) => new TextDecoder().decode(bytes ?? new Uint8Array())),
    readAsset: (assetPath) => read(path.resolve(folder, ...assetPath.split("/"))),
  };
}

/**
 * Asks where to save the variant: the dialog starts at its own default name in the folder this deck's last export of the session went to,
 * else beside the deck, and confirms replacing an existing file itself. Undefined when the dialog is cancelled.
 */
async function askTarget(deckUri: vscode.Uri, folder: string, variant: DeckExportVariant): Promise<vscode.Uri | undefined> {
  const fileName = deckExportFileName(deckExportName(deckUri.fsPath), variant);
  const html = variant.format === "html";
  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.file(path.join(lastDeckExportFolder(deckUri.fsPath) ?? folder, fileName)),
    filters: html ? { HTML: ["html"] } : { PDF: ["pdf"] },
    saveLabel: html ? "Export HTML" : "Export PDF",
  });
  if (target) { keepDeckExportFolder(deckUri.fsPath, path.dirname(target.fsPath)); }
  return target;
}

/** The deck as one offline file: theme and assets inlined, math rendered, base layout and @page print CSS added, notes hidden. */
async function singleFileDeck(folder: string, html: string, deps: DeckExportDeps): Promise<string> {
  const assets = readerOf(folder);
  return deps.exportHtml(html, { theme: await assets.theme, readAsset: assets.readAsset, renderMath: renderMathSvg });
}

async function exportHtmlFile(deckUri: vscode.Uri, folder: string, html: string, deps: DeckExportDeps): Promise<vscode.Uri | undefined> {
  const out = await askTarget(deckUri, folder, { format: "html" });
  if (!out) { return undefined; }
  const single = await singleFileDeck(folder, html, deps);
  await vscode.workspace.fs.writeFile(out, new TextEncoder().encode(single));
  await deps.logger.log("INFO", MODULE, "deck exported as HTML", { deck: deckUri.fsPath, out: out.fsPath });
  announceExported(out);
  return out;
}

async function installChromium(chromium: ManagedChromiumProvider, logger: ILogger): Promise<void> {
  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Installing Chromium" }, async (progress) => {
      await chromium.install((step) => progress.report({ message: step }));
    });
    void vscode.window.showInformationMessage("Chromium is installed. Export the PDF again to save it.");
  } catch (error) {
    await logger.error(MODULE, error, { step: "install chromium" });
    void vscode.window.showErrorMessage(`Chromium install failed: ${formatError(error)}`);
  }
}

/** Install Chromium is offered only when none was found: a found Chromium that failed to print is not fixed by installing one. */
function reportFallback(htmlPath: string, message: string, chromiumFound: boolean, deps: DeckExportDeps): void {
  void Promise.resolve(vscode.env.openExternal(vscode.Uri.file(htmlPath).with({ fragment: "print" })));
  const { chromium } = deps;
  const buttons = chromium && !chromiumFound ? [INSTALL_CHROMIUM] : [];
  void Promise.resolve(vscode.window.showInformationMessage(message, ...buttons)).then(async (choice) => {
    if (choice === INSTALL_CHROMIUM && chromium) { await installChromium(chromium, deps.logger); }
  });
}

/** Finds a Chromium under the stored choice with the managed one as LabShelf's copy, when it is installed; undefined leaves exportDeckPdf to its default search. */
async function managedFinder(chromium: ManagedChromiumProvider | undefined): Promise<(() => Promise<ChromiumCandidate | undefined>) | undefined> {
  const status = await chromium?.status();
  if (!status?.installed || !status.executable) { return undefined; }
  const executable = status.executable;
  return () => findSystemChromium(async () => executable);
}

/** For a poster, asks PDF, PDF with bleed or PDF with bleed and crop marks: the picked marks, null for plain PDF, undefined on Escape. */
async function pickPosterMarks(): Promise<PrintMarksOptions | null | undefined> {
  const items = POSTER_PDF_CHOICES.map((choice) => ({ label: choice.label, detail: choice.detail, marks: choice.marks }));
  const picked = await vscode.window.showQuickPick(items, { title: "Export poster PDF" });
  return picked ? picked.marks : undefined;
}

/** For a talk, asks PDF, Handout 2/3/4/6 per page or Notes pages: the picked layout, null for plain PDF, undefined on Escape. */
async function pickTalkLayout(): Promise<TalkPdfLayout | null | undefined> {
  const items = TALK_PDF_CHOICES.map((choice) => ({ label: choice.label, detail: choice.detail, layout: choice.layout }));
  const picked = await vscode.window.showQuickPick(items, { title: "Export talk PDF" });
  return picked ? picked.layout : undefined;
}

async function exportPdfFile(deckUri: vscode.Uri, folder: string, html: string, deps: DeckExportDeps): Promise<vscode.Uri | undefined> {
  const model = parseDeck(html).model;
  const marks = model?.kind === "poster" ? await pickPosterMarks() : null;
  if (marks === undefined) { return undefined; }
  const layout = model?.kind === "talk" ? await pickTalkLayout() : null;
  if (layout === undefined) { return undefined; }
  const talk = layout && model ? { layout, notes: { notes: model.slides.map((slide) => slide.notes?.text ?? "") } } : undefined;
  const target = await askTarget(deckUri, folder, { format: "pdf", layout, marks });
  if (!target) { return undefined; }
  const out = target.fsPath;
  const find = await managedFinder(deps.chromium);
  // Chromium prints the single-file export, never the raw deck.html: alone in a temp folder the source has no theme, assets, @page or hidden notes.
  const single = await singleFileDeck(folder, html, deps);
  const result = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "Exporting PDF" },
    () => deps.exportPdf(single, { out, logger: deps.logger, ...(find ? { find } : {}), ...(marks ? { marks } : {}), ...(talk ? { talk } : {}) }),
  );
  if (result.kind === "fallback") {
    await deps.logger.log("INFO", MODULE, "deck PDF fell back to printing", { deck: deckUri.fsPath, message: result.message });
    reportFallback(result.htmlPath, result.message, result.chromiumFound, deps);
    return undefined;
  }
  await deps.logger.log("INFO", MODULE, "deck exported as PDF", { deck: deckUri.fsPath, out: result.path });
  const written = vscode.Uri.file(result.path);
  announceExported(written);
  return written;
}

/** Exports the deck to the file the user picks in the save dialog; the uri of the file written, undefined on cancel, fallback or failure. */
export async function runDeckExport(deckUri: vscode.Uri, format: "pdf" | "html", deps: DeckExportDeps): Promise<vscode.Uri | undefined> {
  try {
    const html = await savedDeckText(deckUri);
    const folder = path.dirname(deckUri.fsPath);
    return format === "html" ? await exportHtmlFile(deckUri, folder, html, deps) : await exportPdfFile(deckUri, folder, html, deps);
  } catch (error) {
    await deps.logger.error(MODULE, error, { deck: deckUri.fsPath, format });
    void vscode.window.showErrorMessage(`Export failed: ${formatError(error)}`);
    return undefined;
  }
}

function targetOf(uri: vscode.Uri | undefined): vscode.Uri | undefined {
  if (uri) { return uri; }
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return input && typeof input === "object" && "uri" in input && input.uri instanceof vscode.Uri ? input.uri : undefined;
}

/** Registers Export PDF and Export HTML for the deck of the active tab or the given uri. */
export function registerDeckExport(context: vscode.ExtensionContext, deps: Partial<DeckExportDeps> = {}): void {
  const logger = deps.logger ?? new Logger([]);
  const chromium = deps.chromium ?? createSharedChromiumProvider({ env: process.env, platform: process.platform, homeDir: os.homedir(), logger, fetchImpl: fetch });
  const all: DeckExportDeps = { exportPdf: deps.exportPdf ?? exportDeckPdf, exportHtml: deps.exportHtml ?? exportDeckHtml, logger, chromium };
  const register = (id: string, format: "pdf" | "html") => vscode.commands.registerCommand(id, async (uri?: vscode.Uri) => {
    const deck = targetOf(uri);
    if (deck) { await runDeckExport(deck, format, all); }
  });
  context.subscriptions.push(register(EXPORT_PDF, "pdf"), register(EXPORT_HTML, "html"));
}
