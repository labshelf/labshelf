/** Verifies the export barrel and that the migration barrel re-exports it. */
import * as exportIndex from "../../../src/migration/export/index";
import * as migration from "../../../src/migration/index";

const NAMES = ["collectLibraryForExport", "writeBibtexLibrary", "writeRisLibrary", "writeCslLibrary", "writeZoteroRdfLibrary"] as const;

describe("migration/export barrel", () => {
  it("5.1b exports the collector and the four writers as functions", () => {
    for (const name of NAMES) { expect(typeof exportIndex[name]).toBe("function"); }
  });

  it("5.1b re-exports them from the migration barrel", () => {
    for (const name of NAMES) { expect(migration[name]).toBe(exportIndex[name]); }
  });

  it("5.1b keeps the existing readers exported from the migration barrel", () => {
    expect(typeof migration.readBibtexLibrary).toBe("function");
    expect(typeof migration.readRisLibrary).toBe("function");
    expect(typeof migration.readCslLibrary).toBe("function");
    expect(typeof migration.readZoteroRdfLibrary).toBe("function");
  });
});
