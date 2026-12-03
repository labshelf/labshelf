import { strToU8, zipSync } from "fflate";
import type { MigrationLibrary } from "../../../src/migration/model.js";
import { detectMigrationInput, readMigrationSource, type MigrationReader } from "../../../src/migration/source/detect.js";
import type { MigrationSource } from "../../../src/migration/source/port.js";
import { createZipSource } from "../../../src/migration/source/zipSource.js";

const BIB = [
  "@article{smith2020,",
  "  title = {A study of things},",
  "  author = {Smith, John},",
  "  year = {2020},",
  "  file = {Full Text PDF:files/12/a.pdf:application/pdf},",
  "}",
  "",
  "@article{abs2021,",
  "  title = {Absolute one},",
  "  author = {Doe, Jane},",
  "  year = {2021},",
  "  file = {PDF:/data/papers/abs.pdf:application/pdf},",
  "}",
  "",
].join("\n");

function zipOf(files: Record<string, string>, name: string): MigrationSource {
  const input: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(files)) input[path] = strToU8(content);
  return createZipSource(zipSync(input), name);
}

/** A source holding one text file at `path`. */
function single(path: string, content: string, name = "src"): MigrationSource {
  const bytes = new TextEncoder().encode(content);
  const dirs = path.split("/").slice(0, -1);
  return {
    name,
    async list(dir) {
      const parts = path.split("/");
      const here = dir === "" ? [] : dir.split("/");
      if (here.length >= parts.length || here.some((part, i) => parts[i] !== part)) return [];
      return [{ name: parts[here.length]!, kind: here.length === parts.length - 1 ? "file" : "directory" }];
    },
    async read(p) {
      if (p !== path) throw new Error(`Missing ${p}`);
      return bytes;
    },
    async stat(p) {
      if (p === path) return { kind: "file", size: bytes.length };
      return dirs.join("/").startsWith(p) || p === "" ? { kind: "directory", size: 0 } : undefined;
    },
  };
}

describe("readMigrationSource", () => {
  it("2.1e reads a zipped Zotero BibTeX export and resolves attachment paths against the .bib folder", async () => {
    // Two top-level entries, so the zip is not stripped and the .bib sits one folder down.
    const source = zipOf({ "readme.txt": "x", "Exported Items/Exported Items.bib": BIB, "Exported Items/files/12/a.pdf": "PDF" }, "zotero-export.zip");
    const input = await detectMigrationInput(source);
    expect(input).toEqual({ kind: "bibtex", path: "Exported Items/Exported Items.bib" });
    const library = await readMigrationSource(source, input, { kind: "zotero" });
    expect(library.items.map((item) => item.fields.title)).toEqual(["A study of things", "Absolute one"]);
    expect(library.items[0]!.attachments.map((a) => a.sourcePath)).toEqual(["Exported Items/files/12/a.pdf"]);
    expect(await source.stat(library.items[0]!.attachments[0]!.sourcePath)).toMatchObject({ kind: "file" });
  });

  it("2.1e keeps relative attachment paths when the .bib is at the root of a stripped zip", async () => {
    const source = zipOf({ "Exported Items/Exported Items.bib": BIB, "Exported Items/files/12/a.pdf": "PDF" }, "zotero-export.zip");
    const input = await detectMigrationInput(source);
    expect(input).toEqual({ kind: "bibtex", path: "Exported Items.bib" });
    const library = await readMigrationSource(source, input);
    expect(library.items[0]!.attachments.map((a) => a.sourcePath)).toEqual(["files/12/a.pdf"]);
    expect(await source.stat("files/12/a.pdf")).toMatchObject({ kind: "file" });
  });

  it("2.1e leaves absolute attachment paths as they are", async () => {
    const source = zipOf({ "readme.txt": "x", "Export/lib.bib": BIB }, "z.zip");
    const library = await readMigrationSource(source, { kind: "bibtex", path: "Export/lib.bib" });
    expect(library.items[1]!.attachments.map((a) => a.sourcePath)).toEqual(["/data/papers/abs.pdf"]);
  });

  it("2.1e names the library after the source and uses the format kind by default", async () => {
    const library = await readMigrationSource(single("lib.bib", BIB, "My Export"), { kind: "bibtex", path: "lib.bib" });
    expect(library.source).toEqual({ kind: "bibtex", name: "My Export" });
  });

  it("2.1e lets options.kind override the source kind", async () => {
    for (const kind of ["zotero", "mendeley", "paperpile"] as const) {
      const library = await readMigrationSource(single("lib.bib", BIB), { kind: "bibtex", path: "lib.bib" }, { kind });
      expect(library.source.kind).toBe(kind);
    }
  });

  it("2.1e reads RIS and CSL-JSON files with their readers", async () => {
    const ris = await readMigrationSource(single("lib.ris", "TY  - JOUR\nTI  - From ris\nAU  - Smith, John\nPY  - 2020\nER  - \n"), { kind: "ris", path: "lib.ris" });
    expect(ris.items.map((item) => item.fields.title)).toEqual(["From ris"]);
    const csl = await readMigrationSource(single("lib.json", JSON.stringify([{ id: "a", type: "article-journal", title: "From csl", author: [{ family: "Smith", given: "John" }], issued: { "date-parts": [[2020]] } }])), { kind: "csl", path: "lib.json" });
    expect(csl.items.map((item) => item.fields.title)).toEqual(["From csl"]);
  });

  it("2.1e strips a UTF-8 BOM before calling the reader", async () => {
    let received = "";
    const reader: MigrationReader = (text, options) => {
      received = text;
      return { source: { kind: "rdf", name: options.name }, collections: [], items: [], problems: [] };
    };
    await readMigrationSource(single("lib.rdf", "﻿<rdf:RDF/>"), { kind: "rdf", path: "lib.rdf" }, { readers: { rdf: reader } });
    expect(received).toBe("<rdf:RDF/>");
  });

  it("2.1e hands other kinds to options.readers and rewrites their attachment paths against the import file folder", async () => {
    const reader: MigrationReader = (_text, options) => {
      const library: MigrationLibrary = {
        source: { kind: options.kind ?? "rdf", name: options.name },
        collections: [],
        items: [{
          key: "k1", entryType: "article", fields: { title: "T", authors: [] }, tags: [], keywords: [], collectionKeys: [], notes: [], annotations: [],
          attachments: [{ sourcePath: "files/1/a.pdf", mime: "application/pdf", title: "a" }, { sourcePath: "/abs/b.pdf", mime: "application/pdf", title: "b" }],
        }],
        problems: [],
      };
      return library;
    };
    const library = await readMigrationSource(single("Export/lib.rdf", "<rdf/>", "export"), { kind: "rdf", path: "Export/lib.rdf" }, { readers: { rdf: reader } });
    expect(library.items[0]!.attachments.map((a) => a.sourcePath)).toEqual(["Export/files/1/a.pdf", "/abs/b.pdf"]);
  });

  it("2.1e rejects a Zotero database with the desktop-app message", async () => {
    await expect(readMigrationSource(single("zotero.sqlite", ""), { kind: "zotero-db", path: "zotero.sqlite" })).rejects.toThrow("Zotero database needs the desktop app");
  });
});
