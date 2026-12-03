// Registers the library import from Zotero, Mendeley or Paperpile and the library export. They read and write the person's
// folders, zips and Zotero database, so only the desktop registers them and nothing the webviews build reaches this file.
import * as os from "node:os";
import * as vscode from "vscode";

import type { HostToUi } from "@labshelf/core";
import { runSafely, type ActiveServices } from "../commandContext.js";
import { exportLibrary } from "../exportLibrary.js";
import { answerImportConfirm, cancelLibraryTask, runLibraryImport } from "../importLibrary.js";

export function registerLibraryImportCommands(context: vscode.ExtensionContext, requireServices: () => Promise<ActiveServices | null>): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("labshelf.importLibrary", async () => {
      const services = await requireServices();
      if (!services) { return; }
      // The preview goes to the library view, which opens when it is not open yet.
      const view = { post: async (message: HostToUi): Promise<void> => { await vscode.commands.executeCommand("labshelf.postToListTab", message); } };
      await runSafely(services.logger, "labshelf.importLibrary", () =>
        runLibraryImport({ services, view, window: vscode.window, commands: vscode.commands, homeDir: os.homedir() }).then(() => {}));
    }),
    // Run by the library view's import preview (Import, Cancel), so they have no package.json contribution.
    vscode.commands.registerCommand("labshelf.answerImportConfirm", (requestId: string, confirmed: boolean) => { answerImportConfirm(requestId, confirmed); }),
    vscode.commands.registerCommand("labshelf.cancelLibraryTask", (requestId: string) => { cancelLibraryTask(requestId); }),
    // Sent by the library view's export menu, which passes the folder and whether highlights are embedded.
    vscode.commands.registerCommand("labshelf.exportLibrary", async (args?: { folder?: string; embedHighlights?: boolean }) => {
      const services = await requireServices();
      if (!services) { return; }
      await runSafely(services.logger, "labshelf.exportLibrary", () =>
        exportLibrary({ services, window: vscode.window, commands: vscode.commands, homeDir: os.homedir() }, { folder: args?.folder, embedHighlights: args?.embedHighlights ?? true }).then(() => {}));
    }),
  );
}
