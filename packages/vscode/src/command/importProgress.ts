/**
 * Runs every way of adding papers (command, sidebar drop, "Add here") with visible progress and one summary: reading a
 * PDF, running OCR and asking the registries can take ten seconds or more per file, indistinguishable from a hang.
 */
import * as vscode from "vscode";

import { countImportOutcomes } from "@labshelf/core";
import type { ILogger, ImportOutcome, ImportProgress, MutationContext, PaperRecord, PaperService, PathOps } from "@labshelf/core";
import type { PaperImporter, PaperTextLayers } from "../library/index.js";
import { offerMetadataFetch } from "./fetchMetadata.js";
import { addTextLayerJobs } from "./textLayerQueue.js";
import { paperGlossaryHostOf } from "../glossary/paperGlossaryHost.js";
import { offerGlossaryAiAfterAdd } from "../glossary/glossaryOffer.js";

const LIBRARY_VIEW_ID = "labshelf.library";

export interface ImportServices {
  importer: PaperImporter;
  textLayers: PaperTextLayers;
  paperService: PaperService;
  mutations: Pick<MutationContext, "paths">;
  logger: ILogger;
}

/**
 * Imports the picked files and folders into targetDir (papers/ when absent), announces the outcome, offers a
 * metadata lookup for papers no registry confirmed, then the AI glossary once for the batch.
 * @returns the outcome of each input
 */
export async function importPapers(
  services: ImportServices,
  uris: vscode.Uri[],
  targetDir?: string,
): Promise<ImportOutcome[]> {
  const outcomes = await runImport(services.importer, services.mutations.paths, uris, targetDir);
  const generated = addTextLayersAndGlossaries(services, outcomes);
  reportImport(outcomes);
  const unconfirmed = outcomes.flatMap((outcome) => (outcome.status === "added" && outcome.needsReview ? [outcome.record] : []));
  await offerMetadataFetch(services.paperService, unconfirmed, services.logger);
  // The offer waits for an answer and then for the refinement, so the import does not hold for it.
  void offerGlossaryAiAfterAdd(services, addedRecords(outcomes), generated);
  return outcomes;
}

/** Asks which PDFs or folders to add, then imports them into targetDir (papers/ when absent). Does nothing when the dialog is cancelled. */
export async function importPapersFromDialog(services: ImportServices, targetDir?: string): Promise<void> {
  const selected = await vscode.window.showOpenDialog({
    canSelectMany: true,
    canSelectFiles: true,
    canSelectFolders: true,
    filters: { PDF: ["pdf"] },
    openLabel: "Add Paper",
  });
  if (!selected || selected.length === 0) { return; }
  await importPapers(services, selected, targetDir);
}

/**
 * Imports while a notification names the file in progress, plus the library view's own progress bar, since the
 * sidebar is where the user looks for the paper to appear.
 * @returns the outcome of each input
 */
export async function importWithProgress(
  services: Pick<ImportServices, "importer" | "textLayers" | "logger" | "mutations">,
  uris: vscode.Uri[],
  targetDir?: string,
): Promise<ImportOutcome[]> {
  const outcomes = await runImport(services.importer, services.mutations.paths, uris, targetDir);
  addTextLayersOfAdded(services, outcomes);
  return outcomes;
}

/**
 * Scanned papers gain their text layer after they appear: reading every page can take a minute, too long to hold an
 * import. With automatic OCR off they are still checked, so the list can flag them.
 */
export function addTextLayersOfAdded(services: Pick<ImportServices, "textLayers" | "logger">, outcomes: ImportOutcome[]): void {
  void addTextLayersAndGlossaries(services, outcomes);
}

/**
 * Queues the text layers of the added papers and builds their glossaries once the layers settle.
 * @returns a promise that settles when the glossaries are generated; it never rejects
 */
export function addTextLayersAndGlossaries(services: Pick<ImportServices, "textLayers" | "logger">, outcomes: ImportOutcome[]): Promise<void> {
  const autoOcr = vscode.workspace.getConfiguration("labshelf").get<boolean>("ocr.makeSearchable", true);
  const added = addedRecords(outcomes);
  const settled = addTextLayerJobs(services.textLayers, added, { logger: services.logger, mode: autoOcr ? "ocr" : "check" });
  // The glossary reads the PDF text, so it is built once the text layers settle; in the background, never holding the import.
  const glossary = paperGlossaryHostOf(services);
  if (!glossary || added.length === 0) { return Promise.resolve(); }
  return settled.then(() => glossary.generateForAdded(added)).catch(async (err: unknown) => { await services.logger.error("command/import", err, { message: "Glossary generation failed" }); });
}

/** @returns the records of the papers the import added. */
export function addedRecords(outcomes: readonly ImportOutcome[]): PaperRecord[] {
  return outcomes.flatMap((outcome) => (outcome.status === "added" ? [outcome.record] : []));
}

function runImport(importer: PaperImporter, paths: PathOps, uris: vscode.Uri[], targetDir?: string): Thenable<ImportOutcome[]> {
  return vscode.window.withProgress({ location: { viewId: LIBRARY_VIEW_ID } }, () =>
    vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "LabShelf", cancellable: false },
      (progress) => {
        progress.report({ message: "Preparing import…" });
        return importer.importPaths(uris.map((uri) => uri.fsPath), targetDir, (step) => {
          // No increment for the first file: reporting one, even zero, turns the spinner into a bar stuck at 0% for
          // the whole of a single import.
          progress.report({
            message: describeStep(step, paths),
            ...(step.index > 1 ? { increment: 100 / step.total } : {}),
          });
        });
      },
    ),
  );
}

/** Shows the one import summary every app words the same way. */
export function reportImport(outcomes: ImportOutcome[]): void {
  const summary = countImportOutcomes(outcomes);
  const show = summary.level === "warn" ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
  void show(`LabShelf: ${summary.text}`);
}

/** @returns the progress line for one step, e.g. `Importing 2 of 5: "paper.pdf" — reading and identifying…` */
export function describeStep(step: ImportProgress, paths: PathOps): string {
  const counter = step.total > 1 ? ` ${step.index} of ${step.total}` : "";
  return `Importing${counter}: "${paths.basename(step.input)}" — reading and identifying the paper…`;
}
