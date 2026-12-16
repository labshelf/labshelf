// "Export Library…": asks where to save, builds the zip of the library (or of one folder) with progress and cancel, and writes it.
// Everything it touches comes in through ExportLibraryDeps, so tests drive it with fakes.
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";

import { buildLibraryExport } from "@labshelf/core";

const REVEAL = "Reveal";

export interface ExportLibraryDeps { services: { mutations: import("@labshelf/core").MutationContext; paperService: Pick<import("@labshelf/core").PaperService, "listPapers">; paperDataStore: Pick<import("@labshelf/core").PaperSidecarStore, "getAnnotations">; logger: import("@labshelf/core").ILogger }; window: Pick<typeof import("vscode").window, "showSaveDialog" | "withProgress" | "showInformationMessage" | "showErrorMessage">; commands: Pick<typeof import("vscode").commands, "executeCommand">; homeDir: string; now?: (() => Date) | undefined }

const two = (value: number): string => String(value).padStart(2, "0");

/** The folder as the POSIX path under the library root the collector takes; undefined for the root itself. */
function relativeFolder(papersRoot: string, folder: string | undefined): string | undefined {
  if (folder === undefined) { return undefined; }
  const relative = path.relative(papersRoot, folder).split(path.sep).join("/");
  return relative === "" ? undefined : relative;
}

/**
 * Exports the library, or the papers under `options.folder` (an absolute disk path), as 'LabShelf library <date>.zip' at a place the person picks.
 * @returns the written path, or undefined when the dialog or the export was cancelled or the export failed (the failure is shown)
 */
export async function exportLibrary(deps: ExportLibraryDeps, options: { folder?: string | undefined; embedHighlights: boolean }): Promise<string | undefined> {
  const { services, window } = deps;
  const date = (deps.now ?? (() => new Date()))();
  const name = `LabShelf library ${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}.zip`;
  const destination = await window.showSaveDialog({
    defaultUri: vscode.Uri.file(path.join(deps.homeDir, "Downloads", name)),
    filters: { Zip: ["zip"] },
    saveLabel: "Export",
  });
  if (!destination) { return undefined; }
  try {
    const built = await window.withProgress({ location: vscode.ProgressLocation.Notification, title: "LabShelf", cancellable: true }, async (progress, token) => {
      const abort = new AbortController();
      token.onCancellationRequested(() => { abort.abort(); });
      if (token.isCancellationRequested) { abort.abort(); }
      try {
        const { mutations } = services;
        const bundle = await buildLibraryExport(mutations, await services.paperService.listPapers(), {
          folder: relativeFolder(mutations.papersRoot, options.folder), embed: options.embedHighlights, date, signal: abort.signal,
          readAnnotations: (id) => services.paperDataStore.getAnnotations(id),
          onProgress: (done, total) => { progress.report({ message: `Exporting ${done} of ${total}` }); },
        });
        return abort.signal.aborted ? undefined : { bytes: bundle.bytes, count: bundle.count };
      } catch (error) {
        if (abort.signal.aborted) { return undefined; }
        throw error;
      }
    });
    if (!built) { return undefined; }
    await fs.writeFile(destination.fsPath, built.bytes);
    const noun = built.count === 1 ? "paper" : "papers";
    const choice = await window.showInformationMessage(`Exported ${built.count} ${noun} to ${destination.fsPath}.`, REVEAL);
    if (choice === REVEAL) { await deps.commands.executeCommand("revealFileInOS", vscode.Uri.file(destination.fsPath)); }
    return destination.fsPath;
  } catch (error) {
    void services.logger.error("command", error, { operation: "exportLibrary" });
    void window.showErrorMessage(`Could not export your sources: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}
