// The notice of a finished export, shared by the deck export commands and the talk and poster workspace.
import * as vscode from "vscode";

const OPEN = "Open";
const REVEAL = "Reveal";

/** Tells the user which file was written, with Reveal and Open. Returns at once: the export must not wait for the user. */
export function announceExported(file: vscode.Uri): void {
  const name = file.path.slice(file.path.lastIndexOf("/") + 1);
  void Promise.resolve(vscode.window.showInformationMessage(`Exported ${name}`, REVEAL, OPEN)).then(async (choice) => {
    if (choice === OPEN) { await vscode.env.openExternal(file); }
    else if (choice === REVEAL) { await vscode.commands.executeCommand("revealFileInOS", file); }
  });
}
