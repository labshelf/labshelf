import { detectMigrationInput } from "../../../src/migration/source/detect.js";
import type { MigrationEntry, MigrationSource } from "../../../src/migration/source/port.js";

/** In-memory source over a flat map of root-relative file paths to text. */
function memory(files: Record<string, string>): MigrationSource {
  const paths = Object.keys(files);
  const children = (dir: string): MigrationEntry[] => {
    const prefix = dir === "" ? "" : `${dir}/`;
    const seen = new Map<string, MigrationEntry>();
    for (const p of paths) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      const slash = rest.indexOf("/");
      const name = slash === -1 ? rest : rest.slice(0, slash);
      seen.set(name, { name, kind: slash === -1 ? "file" : "directory" });
    }
    return [...seen.values()];
  };
  return {
    name: "mem",
    async list(dir) { return children(dir); },
    async read(p) {
      const value = files[p];
      if (value === undefined) throw new Error(`Missing ${p}`);
      return new TextEncoder().encode(value);
    },
    async stat(p) {
      if (files[p] !== undefined) return { kind: "file", size: files[p]!.length };
      return children(p).length > 0 ? { kind: "directory", size: 0 } : undefined;
    },
  };
}

describe("detectMigrationInput", () => {
  it("2.1d finds zotero.sqlite at the root", async () => {
    expect(await detectMigrationInput(memory({ "zotero.sqlite": "", "storage/AAA/x.pdf": "" }))).toEqual({ kind: "zotero-db", path: "zotero.sqlite" });
  });

  it("2.1d finds zotero.sqlite one folder down", async () => {
    expect(await detectMigrationInput(memory({ "Zotero/zotero.sqlite": "", "Zotero/storage/AAA/x.pdf": "" }))).toEqual({ kind: "zotero-db", path: "Zotero/zotero.sqlite" });
  });

  it("2.1d finds a .rdf, .bib, .ris or .json at the root", async () => {
    expect(await detectMigrationInput(memory({ "lib.rdf": "" }))).toEqual({ kind: "rdf", path: "lib.rdf" });
    expect(await detectMigrationInput(memory({ "lib.bib": "" }))).toEqual({ kind: "bibtex", path: "lib.bib" });
    expect(await detectMigrationInput(memory({ "lib.ris": "" }))).toEqual({ kind: "ris", path: "lib.ris" });
    expect(await detectMigrationInput(memory({ "lib.json": "[]" }))).toEqual({ kind: "csl", path: "lib.json" });
  });

  it("2.1d finds each file kind one folder down", async () => {
    expect(await detectMigrationInput(memory({ "Export/lib.rdf": "" }))).toEqual({ kind: "rdf", path: "Export/lib.rdf" });
    expect(await detectMigrationInput(memory({ "Export/lib.bib": "", "Export/files/1/a.pdf": "" }))).toEqual({ kind: "bibtex", path: "Export/lib.bib" });
    expect(await detectMigrationInput(memory({ "Export/lib.ris": "" }))).toEqual({ kind: "ris", path: "Export/lib.ris" });
    expect(await detectMigrationInput(memory({ "Export/lib.json": "[]" }))).toEqual({ kind: "csl", path: "Export/lib.json" });
  });

  it("2.1d prefers zotero.sqlite over every file kind", async () => {
    expect(await detectMigrationInput(memory({ "lib.rdf": "", "lib.bib": "", "zotero.sqlite": "" }))).toEqual({ kind: "zotero-db", path: "zotero.sqlite" });
  });

  it("2.1d prefers .rdf over .bib over .ris over .json", async () => {
    expect(await detectMigrationInput(memory({ "a.json": "[]", "b.ris": "", "c.bib": "", "d.rdf": "" }))).toEqual({ kind: "rdf", path: "d.rdf" });
    expect(await detectMigrationInput(memory({ "a.json": "[]", "b.ris": "", "c.bib": "" }))).toEqual({ kind: "bibtex", path: "c.bib" });
    expect(await detectMigrationInput(memory({ "a.json": "[]", "b.ris": "" }))).toEqual({ kind: "ris", path: "b.ris" });
  });

  it("2.1d takes a .txt whose first non-empty line starts with the RIS tag as ris", async () => {
    expect(await detectMigrationInput(memory({ "refs.txt": "\n\nTY  - JOUR\nTI  - A\nER  - \n" }))).toEqual({ kind: "ris", path: "refs.txt" });
  });

  it("2.1d ignores a .txt that is not RIS", async () => {
    expect(await detectMigrationInput(memory({ "notes.txt": "just some notes\nTY  - later" }))).toEqual({ kind: "none" });
  });

  it("2.1d prefers a root file over a file in a folder", async () => {
    expect(await detectMigrationInput(memory({ "top.json": "[]", "Export/lib.bib": "" }))).toEqual({ kind: "csl", path: "top.json" });
  });

  it("2.1d looks at folders in name order and takes the first folder that holds an input", async () => {
    const found = await detectMigrationInput(memory({ "b/lib.bib": "", "a/lib.ris": "", "c/lib.rdf": "" }));
    expect(found).toEqual({ kind: "ris", path: "a/lib.ris" });
  });

  it("2.1d skips a folder without an input and uses the next one", async () => {
    expect(await detectMigrationInput(memory({ "a/readme.md": "", "b/lib.bib": "" }))).toEqual({ kind: "bibtex", path: "b/lib.bib" });
  });

  it("2.1d does not look two folders down", async () => {
    expect(await detectMigrationInput(memory({ "a/b/lib.bib": "" }))).toEqual({ kind: "none" });
  });

  it("2.1d answers none for an empty source or unrelated files", async () => {
    expect(await detectMigrationInput(memory({}))).toEqual({ kind: "none" });
    expect(await detectMigrationInput(memory({ "photo.png": "", "doc.pdf": "" }))).toEqual({ kind: "none" });
  });
});
