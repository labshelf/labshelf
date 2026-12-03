/** Verifies deriveImportNote: only a Mendeley source gets the Zotero-route note for the import preview. */
import type { MigrationSourceKind } from "../../../src/migration/model.js";
import { deriveImportNote } from "../../../src/migration/source/importNote.js";

describe("deriveImportNote", () => {
  it("7.2a gives a Mendeley source the Zotero-route sentence", () => {
    expect(deriveImportNote("mendeley")).toBe(
      "Mendeley exports do not include PDFs or highlights. To bring them, import your Mendeley library into Zotero (File › Import › Mendeley Reference Manager) and then import from Zotero.",
    );
  });

  it("7.2a gives every other source kind no note", () => {
    const others: MigrationSourceKind[] = ["zotero", "paperpile", "bibtex", "ris", "csl", "rdf"];
    for (const kind of others) expect(deriveImportNote(kind)).toBeUndefined();
  });
});
