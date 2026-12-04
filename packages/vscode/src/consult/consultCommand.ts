// LabShelf: Consult… (QA qa_cons3 C11): opens the consult chooser of the LabShelf source editor in use, from the palette or its key, so a window
// opens without the mouse. A native text editor has no consult windows, so it says where they are.
import * as vscode from "vscode";
import type { ActiveSource } from "../writing/activeSource.js";

export const CONSULT_COMMAND = "labshelf.writing.consult";

const NO_CONSULT = "Consult opens beside a manuscript in the LabShelf editor: open a .tex or .typ file of a project with it first.";

/** Opens the active LabShelf editor's chooser; tells the user where Consult lives when there is none. */
export async function runConsult(activeSource: Pick<ActiveSource, "current">): Promise<void> {
  const consult = activeSource.current()?.updates?.consult;
  if (consult) { consult(); return; }
  await vscode.window.showInformationMessage(NO_CONSULT);
}

export function registerConsultCommand(context: vscode.ExtensionContext, activeSource: Pick<ActiveSource, "current">): void {
  context.subscriptions.push(vscode.commands.registerCommand(CONSULT_COMMAND, () => runConsult(activeSource)));
}
