// LabShelf: Consult… (QA qa_cons3 C11): opens the consult chooser of the LabShelf source editor in use, from the palette or its key, so a window
// opens without the mouse. A native text editor has no consult windows, so it says where they are.
// F6 / Shift+F6 (QA G41 qa_cons3 C10): VS Code's workbench takes F6 before the page sees it, so while the LabShelf editor in use has a consult window
// open, F6 runs a command that asks the page for its focus cycle (the manuscript, then the windows). Without a window, F6 stays the workbench's.
import * as vscode from "vscode";
import type { ActiveSource } from "../writing/activeSource.js";

export const CONSULT_COMMAND = "labshelf.writing.consult";
export const CONSULT_FOCUS_NEXT_COMMAND = "labshelf.writing.consultFocusNext";
export const CONSULT_FOCUS_PREVIOUS_COMMAND = "labshelf.writing.consultFocusPrevious";
/** True while the LabShelf editor in use has a consult window open; the F6 keybindings need it. */
export const CONSULT_WINDOWS_CONTEXT = "labshelf.writing.consultWindowsOpen";

const NO_CONSULT = "Consult opens beside a manuscript in the LabShelf editor: open a .tex or .typ file of a project with it first.";

/** Opens the active LabShelf editor's chooser; tells the user where Consult lives when there is none. */
export async function runConsult(activeSource: Pick<ActiveSource, "current">): Promise<void> {
  const consult = activeSource.current()?.updates?.consult;
  if (consult) { consult(); return; }
  await vscode.window.showInformationMessage(NO_CONSULT);
}

/** Asks the active LabShelf editor's page to move focus to its next (or previous) consult stop. */
function runConsultFocusCycle(activeSource: Pick<ActiveSource, "current">, backward: boolean): void {
  activeSource.current()?.updates?.cycleConsultFocus?.(backward);
}

/** Sets the context key the F6 keybindings need. */
export function showConsultWindowsOpen(open: boolean): void {
  void vscode.commands.executeCommand("setContext", CONSULT_WINDOWS_CONTEXT, open);
}

export function registerConsultCommand(context: vscode.ExtensionContext, activeSource: Pick<ActiveSource, "current" | "onDidChange">): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(CONSULT_COMMAND, () => runConsult(activeSource)),
    vscode.commands.registerCommand(CONSULT_FOCUS_NEXT_COMMAND, () => runConsultFocusCycle(activeSource, false)),
    vscode.commands.registerCommand(CONSULT_FOCUS_PREVIOUS_COMMAND, () => runConsultFocusCycle(activeSource, true)),
    // Another editor in use brings its own windows' state.
    activeSource.onDidChange((view) => showConsultWindowsOpen(view?.consultWindowsOpen?.() === true)),
  );
}
