// The commands the host posts to the page (the editor title actions and the palette commands), and their parse.
import { parseSourceEditorCommand, type SourceEditorCommand } from "@labshelf/core";

export type EditorCommand = SourceEditorCommand;

/** A `{type: "command"}` message from the host (the editor title actions); anything else is undefined. */
export function parseCommand(raw: unknown): EditorCommand | undefined {
  if (typeof raw !== "object" || raw === null || (raw as { type?: unknown }).type !== "command") { return undefined; }
  return parseSourceEditorCommand((raw as { command?: unknown }).command);
}
