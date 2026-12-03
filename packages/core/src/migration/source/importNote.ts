/** The note the import preview shows for a source kind: what that tool's export leaves out and how to bring it. */
import type { MigrationSourceKind } from "../model.js";

const MENDELEY_NOTE = "Mendeley exports do not include PDFs or highlights. To bring them, import your Mendeley library into Zotero (File › Import › Mendeley Reference Manager) and then import from Zotero.";

/** @returns the sentence hosts set as `ImportPreview.note` for a library of `kind`; only a Mendeley source has one. */
export function deriveImportNote(kind: MigrationSourceKind): string | undefined {
  return kind === "mendeley" ? MENDELEY_NOTE : undefined;
}
