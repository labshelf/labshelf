// "Export Library…": the command and its message route exist; the zip itself is written in a later session.
import * as vscode from "vscode";

/** Exports the library, or the papers under `folder`, as a zip; not ready yet. */
export async function exportLibrary(_folder: string | undefined, _embedHighlights: boolean): Promise<void> {
  void vscode.window.showInformationMessage("Export is not ready yet.");
}
