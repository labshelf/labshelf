// The included files of a multi-file talk in the workspace: their texts read once through the host's files port, the tree across the
// files, and the writing of an edit of an included node straight to its file (outside the main editor's undo history).
import { renderElement } from "../../../ui/dom/index.js";
import { readSourceDeckIncludes, readSourceDeckProject, type SourceDeckChange, type SourceDeckNode, type SourceDeckRange } from "../../index.js";
import type { WorkspaceState } from "./workspaceState.js";

/** A slide or section divider of an included file: the file's project-relative path, the 1-based line there, and which of the two it is. */
export interface IncludedUnit { file: string; line: number; what: "slide" | "section" }

/** The one-line notice above a talk's code while the selection is in an included file: where it is, and Open file. */
export interface IncludedNotice { element: HTMLElement; set(unit: IncludedUnit | undefined): void }

/**
 * The range, in the main text, of the include that brings `file` in, itself or through a file it includes; as the tree reads them, a
 * file counts once, at its first include.
 */
export function includeOf(ws: WorkspaceState, file: string): SourceDeckRange | undefined {
  const { format } = ws;
  const main = ws.ports.path;
  const seen = new Set([main]);
  const reaches = (include: { path: string }): boolean => {
    if (seen.has(include.path)) return false;
    seen.add(include.path);
    if (include.path === file) return true;
    const text = ws.files.get(include.path);
    return text !== undefined && readSourceDeckIncludes(format, format === "latex" ? main : include.path, text).some(reaches);
  };
  return readSourceDeckIncludes(format, main, ws.text).find(reaches)?.range;
}

/**
 * Builds the notice, hidden until `set` gets a unit. Open file is the only way the workspace opens an included file (`open`, the host's
 * files port); without it the notice only names the file.
 */
export function createIncludedNotice(open: ((file: string, line: number) => void) | undefined): IncludedNotice {
  const where = renderElement("span", { class: "dw-included-where" });
  const action = renderElement("button", { type: "button", class: "dw-button", text: "Open file" });
  const element = renderElement("div", { class: "dw-included-notice", role: "status", hidden: true }, where, ...(open ? [action] : []));
  let shown: IncludedUnit | undefined;
  action.addEventListener("click", () => { if (shown) open?.(shown.file, shown.line); });
  return {
    element,
    set(unit) {
      shown = unit;
      element.hidden = !unit;
      if (unit) where.replaceChildren(`This ${unit.what} is in `, renderElement("code", { text: unit.file }), ".");
    },
  };
}

/** The text a node's ranges index: its included file's from the cache, else the main editor's. */
export const textOf = (ws: WorkspaceState, file: string | undefined): string => (file === undefined ? ws.ports.editing.text() : ws.files.get(file) ?? "");

/** The block tree across the main text and the included files read so far; `missing` collects the includes not read yet. */
export function projectTree(ws: WorkspaceState, missing?: Set<string>): SourceDeckNode[] {
  const { path } = ws.ports;
  return readSourceDeckProject(ws.format, ws.kind, path, (file) => {
    if (file === path) return ws.text;
    if (!ws.files.has(file)) missing?.add(file);
    return ws.files.get(file);
  });
}

/**
 * Reads the includes the tree names that are not cached yet, following includes of included files, and calls `changed` once when any
 * arrived. Without a files port, or for a poster, nothing is read.
 */
export async function loadIncludes(ws: WorkspaceState, changed: () => void): Promise<void> {
  const { files } = ws.ports;
  if (!files || ws.kind !== "talk") return;
  let arrived = false;
  for (;;) {
    const missing = new Set<string>();
    projectTree(ws, missing);
    if (!missing.size) break;
    const texts = await Promise.all([...missing].map((file) => files.read(file).catch(() => undefined)));
    [...missing].forEach((file, i) => ws.files.set(file, texts[i]));
    arrived ||= texts.some((text) => text !== undefined);
  }
  if (arrived) changed();
}

/** Writes an edit of an included file; on success the cache takes the new text and `done` runs, on failure the message is shown. */
export function writeIncluded(ws: WorkspaceState, file: string, change: SourceDeckChange, done: () => void, failed: (message: string) => void): void {
  const { files } = ws.ports;
  if (!files) { failed("This host cannot write other files."); return; }
  files.write(file, change.text).then(() => { ws.files.set(file, change.text); done(); }, (error: unknown) => failed(error instanceof Error ? error.message : String(error)));
}
