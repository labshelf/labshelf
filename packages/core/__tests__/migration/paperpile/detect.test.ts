/** Verifies that detectMigrationInput recognises a Paperpile JSON export (before CSL-JSON) and readMigrationSource reads it as a paperpile library. */
import { detectMigrationInput, readMigrationSource } from "../../../src/migration/source/detect.js";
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

const PAPERPILE = JSON.stringify([
  {
    _id: "00000000-0000-4000-8000-000000000001",
    sha1: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    citekey: "Alder2012-qw",
    pubtype: "PP_ARTICLE",
    id_list: ["doi:10.1000/alder.1"],
    count_index: ["PP_ARTICLE", "HAS_PDF"],
    title: "Measuring waves",
    author: [{ initials: "M", first: "Maria", formatted: "Alder M", _id: "a-1", last: "Alder" }],
    published: { year: "2012", month: "8", day: "24" },
    labels: ["label-1"],
    labelsNamed: ["interesting"],
    folders: ["folder-1"],
    foldersNamed: ["Physics"],
    attachments: [],
  },
  {
    _id: "00000000-0000-4000-8000-000000000002",
    citekey: "Cole2009-zz",
    pubtype: "PP_ARTICLE",
    title: "Lenses",
    author: [{ initials: "A", first: "Ann", formatted: "Cole A", _id: "a-2", last: "Cole" }],
    published: { year: "2009" },
    labels: [],
    labelsNamed: [],
    folders: [],
    foldersNamed: [],
    attachments: [],
  },
]);

const CSL = JSON.stringify([
  { id: "smith2020", type: "article-journal", title: "A study", author: [{ family: "Smith", given: "John" }], issued: { "date-parts": [[2020]] } },
]);

describe("detectMigrationInput and readMigrationSource with Paperpile JSON", () => {
  it("A9 detects a .json with the Paperpile shape as paperpile-json", async () => {
    expect(await detectMigrationInput(memory({ "Paperpile.json": PAPERPILE }))).toEqual({ kind: "paperpile-json", path: "Paperpile.json" });
  });

  it("A9 detects a Paperpile .json one folder down", async () => {
    expect(await detectMigrationInput(memory({ "Export/library.json": PAPERPILE }))).toEqual({ kind: "paperpile-json", path: "Export/library.json" });
  });

  it("A9 still detects CSL-JSON as csl", async () => {
    expect(await detectMigrationInput(memory({ "lib.json": CSL }))).toEqual({ kind: "csl", path: "lib.json" });
  });

  it("A9 still detects an empty JSON array as csl", async () => {
    expect(await detectMigrationInput(memory({ "lib.json": "[]" }))).toEqual({ kind: "csl", path: "lib.json" });
  });

  it("A9 reads a detected Paperpile export with folders as collections and labels as tags", async () => {
    const source = memory({ "Paperpile.json": PAPERPILE });
    const library = await readMigrationSource(source, await detectMigrationInput(source));
    expect(library.source.kind).toBe("paperpile");
    expect(library.items).toHaveLength(2);
    expect(library.collections.map((collection) => collection.name)).toEqual(["Physics"]);
    const alder = library.items.find((item) => item.citeKey === "Alder2012-qw")!;
    expect(alder.collectionKeys).toContain(library.collections[0]!.key);
    expect(alder.tags).toContain("interesting");
    expect(library.items.find((item) => item.citeKey === "Cole2009-zz")!.collectionKeys).toEqual([]);
  });

  it("A9 reads a Paperpile export given as paperpile-json input by its path", async () => {
    const source = memory({ "Export/library.json": PAPERPILE });
    const library = await readMigrationSource(source, { kind: "paperpile-json", path: "Export/library.json" });
    expect(library.source.kind).toBe("paperpile");
    expect(library.items.map((item) => item.fields.title)).toEqual(["Measuring waves", "Lenses"]);
  });
});
