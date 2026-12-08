// Writes clipboard flavours from a user gesture (a click or a key press) that is not itself a copy event.
import { writeClipFlavours, type ClipFlavours } from "../payload.js";

/**
 * Runs the copy command with a copy listener that writes `flavours`; the listener runs first, so a selection handler on the page cannot overwrite them.
 * @returns whether the flavours were written; false when the page refused the command, and the caller writes plain text another way.
 */
export function copyFlavoursNow(doc: Document, flavours: ClipFlavours): boolean {
  let written = false;
  const onCopy = (event: ClipboardEvent): void => {
    if (!event.clipboardData) { return; }
    writeClipFlavours(event.clipboardData, flavours);
    event.preventDefault();
    event.stopImmediatePropagation();
    written = true;
  };
  doc.addEventListener("copy", onCopy, true);
  try {
    return doc.execCommand("copy") && written;
  } catch {
    return false;
  } finally {
    doc.removeEventListener("copy", onCopy, true);
  }
}
