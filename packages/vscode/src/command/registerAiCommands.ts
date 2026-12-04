// Registers the labshelf.ai.* commands.
// INVARIANT: handlers read the AiService from the holder at each call, because it is started and swapped after activation.
import * as vscode from "vscode";

import type { AiServiceHolder } from "../ai/aiServiceHolder.js";

const REQUIRED_MESSAGE = "Similar-paper indexing is not available. Configure a library and enable it in settings.";

/**
 * Registers labshelf.ai.rebuildIndex and labshelf.ai.openSettings.
 */
export function registerAiCommands(
  context: vscode.ExtensionContext,
  ai: Pick<AiServiceHolder, "current" | "rebuild">,
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("labshelf.ai.rebuildIndex", () => rebuildIndex(ai)),
    // Lands on the AI category of the LabShelf Settings tab, the one settings page, rather than VS Code's settings filtered by id.
    vscode.commands.registerCommand("labshelf.ai.openSettings", () => vscode.commands.executeCommand("labshelf.settings", "ai")),
  );
}

/** Reindexes every paper, whether or not its PDF changed. */
async function rebuildIndex(ai: Pick<AiServiceHolder, "current" | "rebuild">): Promise<void> {
  if (!ai.current()) {
    void vscode.window.showWarningMessage(REQUIRED_MESSAGE);
    return;
  }
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "LabShelf: rebuilding the similar-paper index" },
    () => ai.rebuild(),
  );
}
