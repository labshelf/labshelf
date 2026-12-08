// Registers the commands that bring new papers into the library: file import and lookup by identifier, and the same
// lookup without a prompt for an identifier pasted into the source editor.
import * as vscode from "vscode";

import type { PaperRecord } from "@labshelf/core";

import {
  importPapersFromDialog,
  reportImport,
  addTextLayersAndGlossaries,
  addedRecords,
  type ImportServices,
} from "./importProgress.js";
import { offerGlossaryAiAfterAdd } from "../glossary/glossaryOffer.js";
import { runSafely, type EnsureServices } from "./commandContext.js";

/** Does nothing when the person cancels the input. */
export async function addPaperByIdentifier(
  services: Pick<ImportServices, "importer" | "textLayers" | "logger">,
): Promise<void> {
  const input = await vscode.window.showInputBox({
    prompt: "DOI, arXiv id, PubMed id, or a link to an article or a PDF",
    placeHolder: "10.1038/nature12373, arXiv:1706.03762 or https://…",
    ignoreFocusOut: true,
  });
  if (!input?.trim()) { return; }
  // The download and the registry lookups can take many seconds.
  const outcome = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "LabShelf", cancellable: false },
    async (progress) => {
      progress.report({ message: "Looking the paper up and downloading its PDF…" });
      return services.importer.importFromNetwork(input.trim());
    },
  );
  const generated = addTextLayersAndGlossaries(services, [outcome]);
  reportImport([outcome]);
  // The offer waits for an answer and then for the refinement, so the command does not hold for it.
  void offerGlossaryAiAfterAdd(services, addedRecords([outcome]), generated);
}

/**
 * Adds the paper an identifier names without asking anything (an identifier pasted into the source editor), with the
 * text layers and glossary of an added paper started as Add by Identifier starts them.
 * @returns the added paper, or the library's own record when it already held it; rejects when the import failed
 */
export async function importPaperByIdentifier(
  services: Pick<ImportServices, "importer" | "textLayers" | "logger" | "paperService">, input: string,
): Promise<PaperRecord> {
  const outcome = await services.importer.importFromNetwork(input.trim());
  void addTextLayersAndGlossaries(services, [outcome]);
  switch (outcome.status) {
    case "added": return outcome.record;
    case "duplicate": {
      const existing = (await services.paperService.listPapers()).find((paper) => paper.id === outcome.existingId);
      if (existing) { return existing; }
      throw new Error("The library holds that paper but could not read it.");
    }
    case "failed": throw new Error(outcome.error);
    case "skipped": throw new Error("Nothing to import was found.");
  }
}

export function registerImportCommands(context: vscode.ExtensionContext, requireServices: EnsureServices): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("labshelf.addPaper", async () => {
      const services = await requireServices();
      if (!services) { return; }
      await runSafely(services.logger, "labshelf.addPaper", () => importPapersFromDialog(services));
    }),
    vscode.commands.registerCommand("labshelf.addPaperByIdentifier", async () => {
      const services = await requireServices();
      if (!services) { return; }
      await runSafely(services.logger, "labshelf.addPaperByIdentifier", () => addPaperByIdentifier(services));
    }),
  );
}
