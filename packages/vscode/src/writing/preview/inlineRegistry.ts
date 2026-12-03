// Tells the LabShelf editors which projects have their inline preview open and which BuildPreviews their article tabs attach to.
import * as vscode from "vscode";

import type { BuildPreviews } from "./panel.js";

/** The part of BuildPreviews the LabShelf editor's inline previews use. */
type InlinePreviewHost = Pick<BuildPreviews, "prepareInline" | "attachInline" | "focusInline" | "setInlineShown" | "inlineShown">;

const previewOpened = new vscode.EventEmitter<string>();

// Whether a project shows its preview inside its article tabs, and then whether the panes are shown; undefined for a project without one.
let inlineOpen: (projectFolder: string) => boolean | undefined = () => undefined;

/** Which projects have their preview open, for the LabShelf editors' PDF toggle; fires with the project folder whose preview opened or closed. */
export const previewVisibility = {
  isOpen: (projectFolder: string): boolean => inlineOpen(projectFolder) ?? false,
  onDidChange: previewOpened.event,
};

/** Tells the editors that the project folder's inline preview attached, detached, showed or hid. */
export function announcePreviewChange(projectFolder: string): void {
  previewOpened.fire(projectFolder);
}

/** Sets how a project's inline preview state is read: whether it has one, and then whether its panes are shown. */
export function readInlineOpenWith(lookup: (projectFolder: string) => boolean | undefined): void {
  inlineOpen = lookup;
}

let inlineHost: InlinePreviewHost | undefined;

/** Makes a BuildPreviews the one the LabShelf editor's article tabs attach to; the returned disposable withdraws it. */
export function provideInlinePreviews(previews: InlinePreviewHost): vscode.Disposable {
  inlineHost = previews;
  return { dispose: () => { if (inlineHost === previews) { inlineHost = undefined; } } };
}

/** The previews the article tabs attach to; undefined before the writing view registers them. */
export function currentInlinePreviews(): InlinePreviewHost | undefined {
  return inlineHost;
}
