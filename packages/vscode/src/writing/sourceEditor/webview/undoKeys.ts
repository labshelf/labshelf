// The editor page owns undo and redo in VS Code. A key that reaches the page's window is forwarded by VS Code to its own `undo`, which
// reverts the last edit of the TextDocument; with the page's history undoing the same edit, the inverse landed twice (a deleted frame came
// back twice). So Mod+Z, Mod+Shift+Z and Mod+Y stop at the document, and a press nothing in the page handled runs the page's history.

const usesMeta = (): boolean => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The step a key press asks for, by the keys the editor and the workspace use. */
function stepOf(event: KeyboardEvent): "undo" | "redo" | undefined {
  if (!(usesMeta() ? event.metaKey : event.ctrlKey) || event.altKey) return undefined;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  return key === "y" ? "redo" : undefined;
}

/** A text field outside the code editor, which has its own undo. */
const ownsUndo = (target: EventTarget | null): boolean => target instanceof Element && target.closest("input, textarea, select, [contenteditable]") !== null;

/**
 * Keeps the undo and redo keys inside the page and runs `history` for a press the code editor and the workspace left alone (they prevent
 * the default of the ones they run); returns the function that stops.
 */
export function bindUndoKeys(page: Document, history: { undo(): void; redo(): void }): () => void {
  const down = (event: KeyboardEvent): void => {
    const step = stepOf(event);
    if (!step) return;
    event.stopPropagation();
    if (event.defaultPrevented || ownsUndo(event.target)) return;
    event.preventDefault();
    history[step]();
  };
  page.addEventListener("keydown", down);
  return () => page.removeEventListener("keydown", down);
}
