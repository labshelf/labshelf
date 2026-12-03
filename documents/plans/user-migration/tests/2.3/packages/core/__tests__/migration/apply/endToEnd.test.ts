/** Source -> reader -> planner -> applier: a zipped Zotero BibTeX export, a re-import, and the RIS and CSL-JSON paths. */
import { zipSync } from "fflate";

import { readPaperOnFileSystem, parseItemFile, type ImportOutcome, type PaperRecord } from "@labshelf/core";

import { applyMigration } from "../../../src/migration/apply/applyMigration";
import { readCslLibrary, readRisLibrary } from "../../../src/migration/formats/index";
import { readBibtexLibrary } from "../../../src/migration/bibtex/index";
import type { MigrationLibrary } from "../../../src/migration/model";
import { planMigration } from "../../../src/migration/plan/planMigration";
import { detectMigrationInput, readMigrationSource } from "../../../src/migration/source/detect";
import type { MigrationSource } from "../../../src/migration/source/port";
import { createZipSource } from "../../../src/migration/source/zipSource";
import { makeHarness, PAPERS, pdfBytes, type MutationHarness } from "../../support/mutationHarness";

const text = (value: string): Uint8Array => new TextEncoder().encode(value);

const BIB = `@article{smith2020study,
  title = {A study of things},
  author = {Smith, John and Doe, Jane},
  journal = {Journal of Things},
  year = {2020},
  doi = {10.1000/xyz},
  abstract = {An abstract about things.},
  keywords = {alpha, beta},
  annote = {<p>An <b>html</b> note</p>},
  file = {Full Text PDF:files/12/Smith 2020.pdf:application/pdf},
}

@article{doe2019other,
  title = {Another paper without a file},
  author = {Doe, Jane},
  journal = {Journal of Others},
  year = {2019},
  doi = {10.1000/other},
}
`;

const PDF = pdfBytes("smith");

function zippedExport(): MigrationSource {
  const zip = zipSync({
    "Exported Items/Exported Items.bib": text(BIB),
    "Exported Items/files/12/Smith 2020.pdf": PDF,
  });
  return createZipSource(zip, "My Library.zip");
}

async function importFrom(h: MutationHarness, source: MigrationSource, papers: PaperRecord[], kind: "zotero" | undefined = "zotero") {
  const input = await detectMigrationInput(source);
  const library = await readMigrationSource(source, input, kind ? { kind } : {});
  const plan = planMigration(library, papers, { takenRootNames: [...new Set((await h.fs.listDir(PAPERS)).filter((name) => name.startsWith("From ")))] });
  const result = await applyMigration(h.ctx, library, plan, {
    source, libraryRoot: PAPERS, takenIds: () => papers.map((p) => p.id),
    sidecar: { importAnnotations: async () => [] },
  });
  return { library, plan, result };
}

async function recordsOf(h: MutationHarness, outcomes: ImportOutcome[]): Promise<PaperRecord[]> {
  const records: PaperRecord[] = [];
  for (const outcome of outcomes) {
    if (outcome.status !== "added") { continue; }
    const record = await readPaperOnFileSystem(h.ctx, outcome.record.path);
    if (record) { records.push(record); }
  }
  return records;
}

describe("importing a zipped Zotero BibTeX export", () => {
  it("A1 imports into the 'From Zotero' folder with PDFs, tags, abstracts and notes", async () => {
    const h = makeHarness();

    const { plan, result } = await importFrom(h, zippedExport(), []);

    expect(plan.rootFolder).toBe("From Zotero");
    expect(result.outcomes.map((o) => o.status)).toEqual(["added", "added"]);
    const [smith, doe] = await recordsOf(h, result.outcomes);
    expect(smith!.path.startsWith(`${PAPERS}/From Zotero/`)).toBe(true);
    expect(smith).toMatchObject({ title: "A study of things", year: 2020, doi: "10.1000/xyz", summary: "An abstract about things.", hasPdf: true });
    expect(smith!.tags).toEqual(expect.arrayContaining(["alpha", "beta"]));
    expect(await h.fs.readFile(`${smith!.path}/paper.pdf`)).toEqual(PDF);
    expect(doe).toMatchObject({ title: "Another paper without a file", hasPdf: false });
    const notes = parseItemFile(await h.fs.readText(`${smith!.path}/notes.qmd`)).segments.flatMap((s) => (s.kind === "item" ? [s] : []));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.body).toContain("An **html** note");
  });

  it("A1 puts the papers under a folder named for the import when the kind is not a reference manager", async () => {
    const h = makeHarness();

    const { plan, result } = await importFrom(h, zippedExport(), [], undefined);

    expect(plan.rootFolder).toMatch(/^From /);
    expect(await h.fs.exists(`${PAPERS}/${plan.rootFolder}`)).toBe(true);
    expect((await recordsOf(h, result.outcomes))[0]!.path.startsWith(`${PAPERS}/${plan.rootFolder}/`)).toBe(true);
  });

  it("A1 adds nothing on a second import of the same file and reports every item as already in the library", async () => {
    const h = makeHarness();
    const first = await importFrom(h, zippedExport(), []);
    const papers = await recordsOf(h, first.result.outcomes);
    const filesBefore = new Map(h.fs.files);

    const second = await importFrom(h, zippedExport(), papers);

    expect(second.result.outcomes.map((o) => o.status)).toEqual(["duplicate", "duplicate"]);
    expect(second.result.outcomes.map((o) => (o as { existingId: string }).existingId).sort()).toEqual(papers.map((p) => p.id).sort());
    expect(h.fs.files.size).toBe(filesBefore.size);
    for (const [file, bytes] of filesBefore) { expect(h.fs.files.get(file)).toEqual(bytes); }
  });
});

describe("the same item through the BibTeX, RIS and CSL-JSON paths", () => {
  const RIS = [
    "TY  - JOUR", "ID  - smith2020study", "AU  - Smith, John", "AU  - Doe, Jane", "TI  - A study of things", "PY  - 2020",
    "JO  - Journal of Things", "DO  - 10.1000/xyz", "AB  - An abstract about things.", "KW  - alpha", "KW  - beta", "ER  - ",
  ].join("\n");
  const CSL = JSON.stringify([{
    id: "smith2020study", type: "article-journal", title: "A study of things",
    author: [{ family: "Smith", given: "John" }, { family: "Doe", given: "Jane" }],
    issued: { "date-parts": [[2020]] }, "container-title": "Journal of Things", DOI: "10.1000/xyz",
    abstract: "An abstract about things.", keyword: "alpha, beta",
  }]);
  const BIB_ONE = `@article{smith2020study, title = {A study of things}, author = {Smith, John and Doe, Jane}, journal = {Journal of Things}, year = {2020}, doi = {10.1000/xyz}, abstract = {An abstract about things.}, keywords = {alpha, beta}}`;

  async function importLibrary(library: MigrationLibrary) {
    const h = makeHarness();
    const source: MigrationSource = { name: "x", list: async () => [], read: async (p) => { throw new Error(`not found: ${p}`); }, stat: async () => undefined };
    const plan = planMigration(library, [], { takenRootNames: [] });
    const result = await applyMigration(h.ctx, library, plan, { source, libraryRoot: PAPERS, takenIds: () => [], sidecar: { importAnnotations: async () => [] } });
    expect(result.outcomes.map((o) => o.status)).toEqual(["added"]);
    const [record] = await recordsOf(h, result.outcomes);
    const { id: _id, path: _path, citeKey: _citeKey, ...fields } = record!;
    return { ...fields, tags: [...(fields.tags ?? [])].sort() };
  }

  it("A2 imports a RIS file with the same fields as the BibTeX path", async () => {
    const viaBib = await importLibrary(readBibtexLibrary(BIB_ONE, { name: "refs.bib" }));

    const viaRis = await importLibrary(readRisLibrary(RIS, { name: "refs.ris" }));

    expect(viaRis).toEqual(viaBib);
    expect(viaRis).toMatchObject({ title: "A study of things", year: 2020, journal: "Journal of Things", doi: "10.1000/xyz", summary: "An abstract about things." });
  });

  it("A2 imports a CSL-JSON file with the same fields as the BibTeX path", async () => {
    const viaBib = await importLibrary(readBibtexLibrary(BIB_ONE, { name: "refs.bib" }));

    const viaCsl = await importLibrary(readCslLibrary(CSL, { name: "refs.json" }));

    expect(viaCsl).toEqual(viaBib);
  });
});
