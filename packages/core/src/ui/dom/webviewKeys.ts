/**
 * Keeps Ctrl/Cmd+A in a text field to the page inside a VS Code webview. VS Code's webview frame forwards every keydown that
 * reaches its window to the workbench, and for Select All the workbench sends `execCommand("selectAll")` back a moment later;
 * by then the first character typed over the selection is in the field, so the late select-all selects it and the next key
 * replaces it ("tan(x)" becomes "an(x)"). The browser's own select-all already did the job, so the key stops at the document.
 */

/** Whether the keydown is Ctrl/Cmd+A without Shift or Alt. */
function isSelectAll(event: KeyboardEvent): boolean {
  return (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "a";
}

/** Whether the element takes typed text: a text-like input, a textarea or editable content. */
function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLTextAreaElement || target.isContentEditable) return true;
  return target instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"].includes(target.type);
}

/** Stops Ctrl/Cmd+A typed in a text field at the document, after the page's own handlers; returns the function that undoes it. */
export function keepSelectAllInPage(doc: Document = document): () => void {
  const onKey = (event: KeyboardEvent): void => { if (isSelectAll(event) && isTextField(event.target)) event.stopPropagation(); };
  doc.addEventListener("keydown", onKey);
  return () => doc.removeEventListener("keydown", onKey);
}
