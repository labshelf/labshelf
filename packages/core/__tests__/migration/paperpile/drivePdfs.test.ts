/** Verifies matchDrivePdfs: PDFs of a Paperpile Drive folder are attached by normalised `Author Year - Title` file name, then by the DOI read from the PDF. */
import type { MigrationItem, MigrationLibrary } from "../../../src/migration/model.js";
import { matchDrivePdfs } from "../../../src/migration/paperpile/drivePdfs.js";
import type { MigrationEntry, MigrationSource } from "../../../src/migration/source/port.js";

/** In-memory source over root-relative file paths to text; records every read path. */
function drive(files: Record<string, string>): { source: MigrationSource; reads: string[] } {
  const reads: string[] = [];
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
  const source: MigrationSource = {
    name: "Paperpile",
    async list(dir) { return children(dir); },
    async read(p) {
      reads.push(p);
      const value = files[p];
      if (value === undefined) throw new Error(`Missing ${p}`);
      return new TextEncoder().encode(value);
    },
    async stat(p) {
      if (files[p] !== undefined) return { kind: "file", size: files[p]!.length };
      return children(p).length > 0 ? { kind: "directory", size: 0 } : undefined;
    },
  };
  return { source, reads };
}

function item(key: string, author: string, year: number, title: string, extra: Partial<Pick<MigrationItem, "attachments">> & { doi?: string } = {}): MigrationItem {
  return {
    key,
    entryType: "article",
    fields: { title, authors: [author], year, ...(extra.doi === undefined ? {} : { doi: extra.doi }) },
    tags: [],
    keywords: [],
    collectionKeys: [],
    notes: [],
    attachments: extra.attachments ?? [],
    annotations: [],
  };
}

const libraryOf = (items: MigrationItem[]): MigrationLibrary => ({ source: { kind: "paperpile", name: "Paperpile.json" }, collections: [], items, problems: [] });

/** A readDoi that treats the PDF text `doi:<x>` as the DOI x and records its inputs. */
function doiReader(): { readDoi: (pdf: Uint8Array) => Promise<string | undefined>; seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    async readDoi(pdf) {
      const text = new TextDecoder().decode(pdf);
      seen.push(text);
      return text.startsWith("doi:") ? text.slice(4) : undefined;
    },
  };
}

const itemOf = (library: MigrationLibrary, key: string): MigrationItem => library.items.find((candidate) => candidate.key === key)!;

describe("matchDrivePdfs by file name", () => {
  it("7.2b attaches the PDF named `Author Year - Title` as the item's first attachment", async () => {
    const { source } = drive({ "All Papers/A/Alder 2012 - Measuring waves.pdf": "alder" });
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf([item("a", "Maria Alder", 2012, "Measuring waves")]), source, readDoi);
    const attachment = itemOf(result, "a").attachments[0]!;
    expect(attachment.sourcePath).toBe("All Papers/A/Alder 2012 - Measuring waves.pdf");
    expect(attachment.mime).toBe("application/pdf");
  });

  it("7.2b matches without regard to case or punctuation", async () => {
    const { source } = drive({ "All Papers/B/BROOK 2015 - Quantum gardens - a primer.pdf": "brook" });
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf([item("b", "Tom Brook", 2015, "Quantum Gardens: A Primer!")]), source, readDoi);
    expect(itemOf(result, "b").attachments.map((attachment) => attachment.sourcePath)).toEqual(["All Papers/B/BROOK 2015 - Quantum gardens - a primer.pdf"]);
  });

  it("7.2b finds a PDF at the source root and in a deeper folder", async () => {
    const { source } = drive({ "Root 2001 - At the top.pdf": "r", "All Papers/D/Deep/Down 2002 - Further in.pdf": "d" });
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf([item("r", "Rita Root", 2001, "At the top"), item("d", "Dan Down", 2002, "Further in")]), source, readDoi);
    expect(itemOf(result, "r").attachments[0]!.sourcePath).toBe("Root 2001 - At the top.pdf");
    expect(itemOf(result, "d").attachments[0]!.sourcePath).toBe("All Papers/D/Deep/Down 2002 - Further in.pdf");
  });

  it("7.2b compares only the first 40 characters of the title", async () => {
    const title = "A comprehensive survey of waves in thin films across many materials";
    const { source } = drive({ "All Papers/A/Alder 2012 - A comprehensive survey of waves in thin films - extended edition.pdf": "long" });
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf([item("a", "Maria Alder", 2012, title)]), source, readDoi);
    expect(itemOf(result, "a").attachments).toHaveLength(1);
  });

  it("7.2b does not match a file of another year or another title", async () => {
    const { source } = drive({ "All Papers/A/Alder 2013 - Measuring waves.pdf": "x", "All Papers/A/Alder 2012 - Something quite different.pdf": "y" });
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf([item("a", "Maria Alder", 2012, "Measuring waves")]), source, readDoi);
    expect(itemOf(result, "a").attachments).toEqual([]);
  });

  it("7.2b puts the Drive PDF before the attachments the item already had", async () => {
    const existing = { sourcePath: "files/old.pdf", mime: "application/pdf", title: "Old" };
    const { source } = drive({ "All Papers/A/Alder 2012 - Measuring waves.pdf": "alder" });
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf([item("a", "Maria Alder", 2012, "Measuring waves", { attachments: [existing] })]), source, readDoi);
    const attachments = itemOf(result, "a").attachments;
    expect(attachments).toHaveLength(2);
    expect(attachments[0]!.sourcePath).toBe("All Papers/A/Alder 2012 - Measuring waves.pdf");
    expect(attachments[1]).toEqual(existing);
  });

  it("7.2b ignores files that are not PDFs", async () => {
    const { source, reads } = drive({ "All Papers/A/Alder 2012 - Measuring waves.txt": "notes", "readme.md": "hi" });
    const { readDoi, seen } = doiReader();
    const result = await matchDrivePdfs(libraryOf([item("a", "Maria Alder", 2012, "Measuring waves")]), source, readDoi);
    expect(itemOf(result, "a").attachments).toEqual([]);
    expect(reads).toEqual([]);
    expect(seen).toEqual([]);
  });
});

describe("matchDrivePdfs by DOI in the PDF", () => {
  it("7.2b attaches a PDF whose name matches nothing when readDoi returns the item's DOI", async () => {
    const { source } = drive({ "All Papers/C/Cole 2018 - Unrelated name.pdf": "doi:10.1000/dunn.1" });
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf([item("d", "Dan Dunn", 2020, "Something else", { doi: "10.1000/dunn.1" })]), source, readDoi);
    expect(itemOf(result, "d").attachments[0]!.sourcePath).toBe("All Papers/C/Cole 2018 - Unrelated name.pdf");
    expect(itemOf(result, "d").attachments[0]!.mime).toBe("application/pdf");
  });

  it("7.2b leaves an item unchanged when no PDF has its DOI", async () => {
    const { source } = drive({ "All Papers/C/Cole 2018 - Unrelated name.pdf": "doi:10.1000/other" });
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf([item("e", "Eve Evans", 2020, "No match", { doi: "10.1000/dunn.1" })]), source, readDoi);
    expect(itemOf(result, "e").attachments).toEqual([]);
  });

  it("7.2b leaves an item without a DOI to the name match only", async () => {
    const { source } = drive({ "All Papers/C/Cole 2018 - Unrelated name.pdf": "doi:10.1000/dunn.1" });
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf([item("e", "Eve Evans", 2020, "No doi here")]), source, readDoi);
    expect(itemOf(result, "e").attachments).toEqual([]);
  });

  it("7.2b ignores a PDF from which readDoi finds no DOI", async () => {
    const { source } = drive({ "All Papers/Z/Zed 2001 - Nothing.pdf": "no identifier inside" });
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf([item("e", "Eve Evans", 2020, "No match", { doi: "10.1000/dunn.1" })]), source, readDoi);
    expect(itemOf(result, "e").attachments).toEqual([]);
  });

  it("7.2b reads only the PDFs whose name did not match", async () => {
    const { source, reads } = drive({
      "All Papers/A/Alder 2012 - Measuring waves.pdf": "name only",
      "All Papers/C/Cole 2018 - Unrelated name.pdf": "doi:10.1000/dunn.1",
      "All Papers/Z/Zed 2001 - Nothing.pdf": "nothing",
    });
    const { readDoi, seen } = doiReader();
    await matchDrivePdfs(libraryOf([
      item("a", "Maria Alder", 2012, "Measuring waves"),
      item("d", "Dan Dunn", 2020, "Something else", { doi: "10.1000/dunn.1" }),
    ]), source, readDoi);
    expect(reads.sort()).toEqual(["All Papers/C/Cole 2018 - Unrelated name.pdf", "All Papers/Z/Zed 2001 - Nothing.pdf"]);
    expect(seen.sort()).toEqual(["doi:10.1000/dunn.1", "nothing"]);
  });
});

describe("matchDrivePdfs result", () => {
  const files = {
    "All Papers/A/Alder 2012 - Measuring waves.pdf": "alder",
    "All Papers/C/Cole 2018 - Unrelated name.pdf": "doi:10.1000/dunn.1",
  };
  const items = (): MigrationItem[] => [
    item("a", "Maria Alder", 2012, "Measuring waves"),
    item("d", "Dan Dunn", 2020, "Something else", { doi: "10.1000/dunn.1" }),
    item("e", "Eve Evans", 2020, "Nothing matches"),
  ];

  it("7.2b attaches by name and by DOI in one pass and leaves the rest alone", async () => {
    const { source } = drive(files);
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf(items()), source, readDoi);
    expect(itemOf(result, "a").attachments).toHaveLength(1);
    expect(itemOf(result, "d").attachments).toHaveLength(1);
    expect(itemOf(result, "e")).toEqual(items()[2]);
  });

  it("7.2b returns a new library and does not change the input", async () => {
    const { source } = drive(files);
    const { readDoi } = doiReader();
    const input = libraryOf(items());
    const before = JSON.stringify(input);
    const result = await matchDrivePdfs(input, source, readDoi);
    expect(result).not.toBe(input);
    expect(JSON.stringify(input)).toBe(before);
  });

  it("7.2b keeps source, collections, problems and item order", async () => {
    const { source } = drive(files);
    const { readDoi } = doiReader();
    const input = { ...libraryOf(items()), collections: [{ key: "c", name: "Physics", children: [] }], problems: [{ message: "kept" }] };
    const result = await matchDrivePdfs(input, source, readDoi);
    expect(result.source).toEqual(input.source);
    expect(result.collections).toEqual(input.collections);
    expect(result.problems).toEqual(input.problems);
    expect(result.items.map((candidate) => candidate.key)).toEqual(["a", "d", "e"]);
  });

  it("7.2b returns the library unchanged for an empty Drive folder", async () => {
    const { source } = drive({});
    const { readDoi } = doiReader();
    const result = await matchDrivePdfs(libraryOf(items()), source, readDoi);
    expect(result.items).toEqual(items());
  });
});
