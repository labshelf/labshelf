// Tests for `labshelf import-library` / `export-library` (runImportLibrary, runExportLibrary), their flags, the usage text,
// and the TUI commands :import-library / :export-library.
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { createZipSource, type MigrationLibrary, type MigrationSource } from "@labshelf/core";
import { ZoteroLockedError } from "@labshelf/core/node";

import { USAGE, parseArgs } from "../../src/cli";
import { runExportLibrary, runImportLibrary } from "../../src/cli/migrationCommands";
import type { Session } from "../fixtures/cliSession";
import { CliSessionHarness, PAPERS, highlight } from "../fixtures/cliSession";
import {
  eventually, exists, idle, makeTmpRoot, openApp, press, screenText, seedLibrary, typeText,
} from "../fixtures/appHarness";
import type { App } from "../../src/libraryUi/libraryScreen";
import type { AppContext } from "../../src/compositionRoot";
import { listFiles, makeTempDir, type PaperFixture } from "../fixtures/library";

// ---------------------------------------------------------------------------------------------------------------------
// Fixtures

const LONG_TITLE = "Comprehensive Survey of Everything Known About Long Titles In Bibliographies Parts One Through Nine";

const BIB = `@article{smith2020birds,
  title = {Deep Learning for Birds},
  author = {Smith, Jane and Lee, Ho},
  journal = {Journal of Birds},
  year = {2020},
  doi = {10.1234/birds.2020.1},
  keywords = {birds, deep learning},
  abstract = {Birds are studied with deep learning.},
  file = {Full Text PDF:files/1/Smith 2020.pdf:application/pdf},
}

@article{doe2019fish,
  title = {Fish Migration Revisited},
  author = {Doe, John},
  journal = {Journal of Fish},
  year = {2019},
  doi = {10.1234/fish.2019.2},
  file = {Full Text PDF:files/2/Doe 2019.pdf:application/pdf},
}

@article{roe2018long,
  title = {${LONG_TITLE}},
  author = {Roe, Richard},
  journal = {Journal of Titles},
  year = {2018},
  doi = {10.1234/long.2018.3},
}
`;

const RIS = `TY  - JOUR
TI  - Ris Paper About Glaciers
AU  - Frost, Ada
PY  - 2017
DO  - 10.4321/glacier.2017
ER  -

`;

/** A real two-page PDF (valid xref table), so that the export can embed highlights into its copy. */
function buildPdf(pages = 2): string {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>"];
  const kids = Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(" ");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  for (let i = 0; i < pages; i++) { objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>"); }
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

const PDF_TEXT = (label: string): string => `%PDF-1.4\n% ${label}\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n`;

/** Writes <parent>/<name>/refs.bib plus the two PDFs the first two entries name; returns the folder. */
async function writeBibFolder(name = "bibexport"): Promise<string> {
  const dir = path.join(await makeTempDir("labshelf-src-"), name);
  await fs.mkdir(path.join(dir, "files", "1"), { recursive: true });
  await fs.mkdir(path.join(dir, "files", "2"), { recursive: true });
  await fs.writeFile(path.join(dir, "refs.bib"), BIB);
  await fs.writeFile(path.join(dir, "files", "1", "Smith 2020.pdf"), PDF_TEXT("smith"));
  await fs.writeFile(path.join(dir, "files", "2", "Doe 2019.pdf"), PDF_TEXT("doe"));
  return dir;
}

async function writeFileIn(prefix: string, name: string, content: string): Promise<string> {
  const dir = await makeTempDir(prefix);
  const file = path.join(dir, name);
  await fs.writeFile(file, content);
  return file;
}

// ---------------------------------------------------------------------------------------------------------------------
// Helpers

type ImportDeps = Parameters<typeof runImportLibrary>[3];
type ExportDeps = Parameters<typeof runExportLibrary>[3];

function importLibrary(s: Session, argv: string[], deps?: ImportDeps): Promise<number> {
  return runImportLibrary(s.ctx, parseArgs(["import-library", ...argv]), { out: (t) => s.out.push(t), err: (t) => s.err.push(t), columns: 100 }, deps);
}

function exportLibrary(s: Session, argv: string[], deps?: ExportDeps): Promise<number> {
  return runExportLibrary(s.ctx, parseArgs(["export-library", ...argv]), { out: (t) => s.out.push(t), err: (t) => s.err.push(t), columns: 100 }, deps);
}

/** Everything a command printed, on either stream. */
const everything = (s: Session): string => [...s.out, ...s.err].join("\n");

/** What a failing command reports: its exit code (or the thrown error) and everything it printed. */
async function failure(s: Session, run: () => Promise<number>): Promise<{ failed: boolean; text: string }> {
  try {
    const code = await run();
    return { failed: code !== 0, text: everything(s) };
  } catch (error) {
    return { failed: true, text: `${everything(s)}\n${error instanceof Error ? error.message : String(error)}` };
  }
}

async function zipFiles(source: MigrationSource, dir = ""): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await source.list(dir)) {
    const child = dir === "" ? entry.name : `${dir}/${entry.name}`;
    if (entry.kind === "directory") { found.push(...await zipFiles(source, child)); } else { found.push(child); }
  }
  return found.sort();
}

async function openZip(file: string): Promise<MigrationSource> {
  return createZipSource(new Uint8Array(await fs.readFile(file)), path.basename(file));
}

const decode = (bytes: Uint8Array): string => Buffer.from(bytes).toString("latin1");

const lineMatching = (text: string, pattern: RegExp): boolean => pattern.test(text);

const paperTitles = (ctx: AppContext): string[] => [...ctx.store.snapshot.papers.values()].map((entry) => entry.record.title);

let harness: CliSessionHarness;

beforeEach(async () => {
  harness = new CliSessionHarness();
  await harness.setup();
});

afterEach(async () => {
  await harness.teardown();
});

// ---------------------------------------------------------------------------------------------------------------------
// 6.2a / A5: the dry run

describe("import-library --dry-run", () => {
  it("6.2a prints 'Import from <label> into <root folder>' first", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    expect(await importLibrary(s, [dir, "--dry-run"])).toBe(0);
    expect(s.text().split("\n")[0]).toMatch(/^Import from .+ into From bibexport$/);
  });

  it("A5 shows the target folder the papers would go into", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    await importLibrary(s, [dir, "--dry-run"]);
    expect(s.text()).toContain("From bibexport");
  });

  it("6.2a prints the non-zero counts one per line with the preview sentences", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    await importLibrary(s, [dir, "--dry-run"]);
    const text = s.text();
    expect(lineMatching(text, /^\s*3 new papers\s*$/m)).toBe(true);
    expect(lineMatching(text, /^\s*1 without a PDF\s*$/m)).toBe(true);
  });

  it("6.2a leaves the zero counts out", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    await importLibrary(s, [dir, "--dry-run"]);
    const text = s.text();
    expect(text).not.toContain("already in your library");
    expect(text).not.toContain("with problems");
    expect(text).not.toContain("PDFs added to papers you have");
  });

  it("6.2a prints a table headed State, Folder, Title with one row per item", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    await importLibrary(s, [dir, "--dry-run"]);
    const lines = s.text().split("\n");
    expect(lines.some((line) => /State\s+Folder\s+Title/.test(line))).toBe(true);
    for (const title of ["Deep Learning for Birds", "Fish Migration Revisited"]) {
      const row = lines.find((line) => line.includes(title));
      expect(row).toBeDefined();
      expect(row).toContain("From bibexport");
    }
  });

  it("6.2a cuts long titles in the table to 60 characters", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    await importLibrary(s, [dir, "--dry-run"]);
    const row = s.text().split("\n").find((line) => line.includes(LONG_TITLE.slice(0, 40)));
    expect(row).toBeDefined();
    expect(row).toContain(LONG_TITLE.slice(0, 50));
    expect(s.text()).not.toContain(LONG_TITLE);
  });

  it("6.2a writes nothing: no files in the library and no papers added", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    const before = await listFiles(s.lib.root);
    expect(await importLibrary(s, [dir, "--dry-run"])).toBe(0);
    expect(await listFiles(s.lib.root)).toEqual(before);
    expect(s.ctx.store.snapshot.papers.size).toBe(0);
    expect(await exists(path.join(s.lib.root, "papers", "From bibexport"))).toBe(false);
  });

  it("A5 reports an already imported library as held and writes nothing", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    expect(await importLibrary(s, [dir])).toBe(0);
    const before = await listFiles(s.lib.root);
    s.out.length = 0;
    expect(await importLibrary(s, [dir, "--dry-run"])).toBe(0);
    expect(lineMatching(s.text(), /^\s*3 already in your library\s*$/m)).toBe(true);
    expect(s.text()).not.toContain("new papers");
    expect(await listFiles(s.lib.root)).toEqual(before);
  });

  it("A8 is reachable as `labshelf import-library <path> --dry-run` through runLibraryCommand", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    expect(await s.run("import-library", dir, "--dry-run")).toBe(0);
    expect(s.text()).toMatch(/^Import from .+ into From bibexport$/m);
    expect(s.ctx.store.snapshot.papers.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 6.2b: importing

describe("import-library", () => {
  it("6.2b imports the papers into the 'From <name>' folder and prints the counts first", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    expect(await importLibrary(s, [dir])).toBe(0);
    expect(lineMatching(s.text(), /^\s*3 new papers\s*$/m)).toBe(true);
    const papers = [...s.ctx.store.snapshot.papers.values()];
    expect(papers.map((entry) => entry.record.title).sort()).toEqual(["Deep Learning for Birds", "Fish Migration Revisited", LONG_TITLE].sort());
    for (const paper of papers) { expect(paper.record.path).toContain("From bibexport"); }
  });

  it("6.2b attaches the PDFs the export names", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    await importLibrary(s, [dir]);
    const pdfs = (await listFiles(path.join(s.lib.root, "papers"))).filter((file) => file.endsWith("paper.pdf"));
    expect(pdfs).toHaveLength(2);
    expect(pdfs.every((file) => file.startsWith("From bibexport/"))).toBe(true);
  });

  it("6.2b writes a progress line on stderr", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    await importLibrary(s, [dir]);
    expect(s.errText().length).toBeGreaterThan(0);
  });

  it("6.2b ends with the countImportOutcomes summary", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    await importLibrary(s, [dir]);
    expect(s.text()).toContain("3 added");
  });

  it("6.2b reports every item as already in the library on a second run and adds nothing", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    await importLibrary(s, [dir]);
    const sizeAfterFirst = s.ctx.store.snapshot.papers.size;
    const filesAfterFirst = await listFiles(path.join(s.lib.root, "papers"));
    s.out.length = 0;
    s.err.length = 0;
    expect(await importLibrary(s, [dir])).toBe(0);
    expect(s.text()).toContain("0 added");
    expect(s.text()).toContain("3 already in the library");
    expect(s.ctx.store.snapshot.papers.size).toBe(sizeAfterFirst);
    expect(await listFiles(path.join(s.lib.root, "papers"))).toEqual(filesAfterFirst);
  });

  it("6.2b matches papers the library already holds and does not import them again", async () => {
    const existing: PaperFixture = {
      id: "smith2020birds", collection: "Mine", title: "Deep Learning for Birds", pdf: true,
      meta: { authors: ["Jane Smith", "Ho Lee"], year: 2020, doi: "10.1234/birds.2020.1" },
    };
    const s = await harness.session([existing]);
    const dir = await writeBibFolder();
    await importLibrary(s, [dir, "--dry-run"]);
    expect(lineMatching(s.text(), /^\s*2 new papers\s*$/m)).toBe(true);
    expect(lineMatching(s.text(), /^\s*1 already in your library\s*$/m)).toBe(true);
  });

  it("6.2b reloads the store so the new papers are visible to the same session", async () => {
    const s = await harness.session(PAPERS);
    const before = s.ctx.store.snapshot.papers.size;
    const dir = await writeBibFolder();
    await importLibrary(s, [dir]);
    expect(s.ctx.store.snapshot.papers.size).toBe(before + 3);
    expect(paperTitles(s.ctx)).toContain("Deep Learning for Birds");
  });

  it("A8 is reachable as `labshelf import-library <path>` through runLibraryCommand", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    expect(await s.run("import-library", dir)).toBe(0);
    expect(s.ctx.store.snapshot.papers.size).toBe(3);
  });

  it("6.2b stops without importing when the abort signal is already set", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    const abort = new AbortController();
    abort.abort();
    await failure(s, () => importLibrary(s, [dir], { signal: abort.signal }));
    expect(s.ctx.store.snapshot.papers.size).toBe(0);
    expect((await listFiles(path.join(s.lib.root, "papers"))).filter((file) => file.endsWith("paper.pdf"))).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Reading the source

describe("import-library sources", () => {
  it("6.2b reads a single .bib file and names the folder after the file", async () => {
    const s = await harness.session([]);
    const file = await writeFileIn("labshelf-src-", "refs.bib", BIB);
    expect(await importLibrary(s, [file, "--dry-run"])).toBe(0);
    expect(s.text()).toMatch(/^Import from .+ into From refs$/m);
    expect(lineMatching(s.text(), /^\s*3 new papers\s*$/m)).toBe(true);
  });

  it("6.2b reads a single .ris file", async () => {
    const s = await harness.session([]);
    const file = await writeFileIn("labshelf-src-", "glaciers.ris", RIS);
    expect(await importLibrary(s, [file, "--dry-run"])).toBe(0);
    expect(s.text()).toContain("Ris Paper About Glaciers");
    expect(s.text()).toMatch(/into From glaciers$/m);
  });

  it("6.2b --from ris forces the RIS reader for a file whose extension says otherwise", async () => {
    const s = await harness.session([]);
    const file = await writeFileIn("labshelf-src-", "export.json", RIS);
    expect(await importLibrary(s, [file, "--from", "ris", "--dry-run"])).toBe(0);
    expect(s.text()).toContain("Ris Paper About Glaciers");
  });

  it("6.2b --from mendeley names the folder after the tool", async () => {
    const s = await harness.session([]);
    const dir = await writeBibFolder();
    expect(await importLibrary(s, [dir, "--from", "mendeley", "--dry-run"])).toBe(0);
    expect(s.text()).toMatch(/^Import from .+ into From Mendeley$/m);
  });

  it("6.2b reads a library zip written by export-library", async () => {
    const source = await harness.session(PAPERS);
    const outDir = await makeTempDir("labshelf-zip-");
    const zip = path.join(outDir, "roundtrip.zip");
    expect(await exportLibrary(source, ["-o", zip])).toBe(0);

    const target = await harness.session([]);
    expect(await importLibrary(target, [zip, "--dry-run"])).toBe(0);
    expect(lineMatching(target.text(), /^\s*4 new papers\s*$/m)).toBe(true);
    expect(target.text()).toContain("Attention Is All You Need");
  });

  it("6.2b exits 1 with 'Nothing to import in <label>.' for a folder without an export", async () => {
    const s = await harness.session([]);
    const dir = path.join(await makeTempDir("labshelf-src-"), "emptyfolder");
    await fs.mkdir(dir);
    const result = await failure(s, () => importLibrary(s, [dir]));
    expect(result.failed).toBe(true);
    expect(result.text).toContain("Nothing to import in emptyfolder.");
    expect(s.ctx.store.snapshot.papers.size).toBe(0);
  });

  it("6.2b reads a folder holding zotero.sqlite through readZoteroDatabase with that data folder", async () => {
    const s = await harness.session([]);
    const dir = path.join(await makeTempDir("labshelf-src-"), "zdata");
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "zotero.sqlite"), "not a real database");
    const calls: string[] = [];
    const library: MigrationLibrary = {
      source: { kind: "zotero", name: "zdata" }, collections: [], problems: [],
      items: [{
        key: "K1", entryType: "article", fields: { title: "Paper From The Zotero Database", authors: ["Ann Author"], year: 2021, doi: "10.9999/zdb" },
        tags: [], keywords: [], collectionKeys: [], notes: [], attachments: [], annotations: [],
      }],
    };
    const readZoteroDatabase = async (dataDir: string): Promise<MigrationLibrary> => { calls.push(dataDir); return library; };
    expect(await importLibrary(s, [dir, "--dry-run"], { readZoteroDatabase: readZoteroDatabase as never })).toBe(0);
    expect(calls).toEqual([dir]);
    expect(s.text()).toContain("Paper From The Zotero Database");
    expect(s.text()).toMatch(/into From Zotero$/m);
  });

  it("6.2b reads zotero.sqlite given directly through its folder", async () => {
    const s = await harness.session([]);
    const dir = path.join(await makeTempDir("labshelf-src-"), "zdata");
    await fs.mkdir(dir);
    const sqlite = path.join(dir, "zotero.sqlite");
    await fs.writeFile(sqlite, "not a real database");
    const calls: string[] = [];
    const readZoteroDatabase = async (dataDir: string): Promise<MigrationLibrary> => {
      calls.push(dataDir);
      return { source: { kind: "zotero", name: "zdata" }, collections: [], items: [], problems: [] };
    };
    await failure(s, () => importLibrary(s, [sqlite, "--dry-run"], { readZoteroDatabase: readZoteroDatabase as never }));
    expect(calls).toEqual([dir]);
  });

  it("6.2b exits 1 with the quit-Zotero message when Zotero holds the database", async () => {
    const s = await harness.session([]);
    const dir = path.join(await makeTempDir("labshelf-src-"), "zdata");
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "zotero.sqlite"), "locked");
    const readZoteroDatabase = async (): Promise<MigrationLibrary> => { throw new ZoteroLockedError(); };
    const result = await failure(s, () => importLibrary(s, [dir], { readZoteroDatabase: readZoteroDatabase as never }));
    expect(result.failed).toBe(true);
    expect(result.text).toContain("Quit Zotero");
    expect(s.ctx.store.snapshot.papers.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 6.2b / A8: export

describe("export-library", () => {
  it("6.2b writes a zip with library.bib and files/ and prints the path and the paper count", async () => {
    const s = await harness.session(PAPERS);
    const zip = path.join(await makeTempDir("labshelf-zip-"), "out.zip");
    expect(await exportLibrary(s, ["-o", zip])).toBe(0);
    expect(s.text()).toMatch(new RegExp(`Exported 4 papers? to ${zip.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    const source = await openZip(zip);
    const files = await zipFiles(source);
    expect(files).toEqual(expect.arrayContaining(["library.bib", "library.rdf", "library.ris", "library.json", "README.txt"]));
    expect(files.filter((file) => file.startsWith("files/") && file.endsWith(".pdf"))).toHaveLength(2);
    expect(decode(await source.read("library.bib"))).toContain("Attention Is All You Need");
  });

  it("6.2b puts the PDFs under files/<folder path>/", async () => {
    const s = await harness.session(PAPERS);
    const zip = path.join(await makeTempDir("labshelf-zip-"), "out.zip");
    await exportLibrary(s, ["-o", zip]);
    const files = await zipFiles(await openZip(zip));
    expect(files.some((file) => file.startsWith("files/ML/Language/") && file.endsWith(".pdf"))).toBe(true);
  });

  it("6.2b writes the zip at the -o path, not under the bundle's own name", async () => {
    const s = await harness.session(PAPERS);
    const outDir = await makeTempDir("labshelf-zip-");
    const zip = path.join(outDir, "my export.zip");
    expect(await exportLibrary(s, ["-o", zip], { now: () => new Date(2026, 2, 5, 12) })).toBe(0);
    expect(await fs.readdir(outDir)).toEqual(["my export.zip"]);
  });

  it("6.2b resolves a relative -o against the current directory", async () => {
    const s = await harness.session(PAPERS);
    const outDir = await makeTempDir("labshelf-cwd-");
    const previous = process.cwd();
    process.chdir(outDir);
    try {
      expect(await exportLibrary(s, ["-o", "relative.zip"])).toBe(0);
    } finally {
      process.chdir(previous);
    }
    expect(await exists(path.join(outDir, "relative.zip"))).toBe(true);
  });

  it("6.2b fails with 'export-library needs -o <file.zip>' when -o is missing and writes nothing", async () => {
    const s = await harness.session(PAPERS);
    const cwd = await makeTempDir("labshelf-cwd-");
    const previous = process.cwd();
    process.chdir(cwd);
    let result: { failed: boolean; text: string };
    try {
      result = await failure(s, () => exportLibrary(s, []));
    } finally {
      process.chdir(previous);
    }
    expect(result.failed).toBe(true);
    expect(result.text).toContain("export-library needs -o <file.zip>");
    expect(await fs.readdir(cwd)).toEqual([]);
  });

  it("6.2b --folder limits the export to that folder's subtree", async () => {
    const s = await harness.session(PAPERS);
    const zip = path.join(await makeTempDir("labshelf-zip-"), "ml.zip");
    expect(await exportLibrary(s, ["--folder", "ML", "-o", zip])).toBe(0);
    expect(s.text()).toMatch(/Exported 3 papers? to /);
    const bib = decode(await (await openZip(zip)).read("library.bib"));
    expect(bib).toContain("Attention Is All You Need");
    expect(bib).toContain("BERT: Pre-training");
    expect(bib).toContain("Deep Residual Learning");
    expect(bib).not.toContain("Loose notes");
  });

  it("6.2b --folder accepts a leading papers/ and a nested folder", async () => {
    const s = await harness.session(PAPERS);
    const zip = path.join(await makeTempDir("labshelf-zip-"), "lang.zip");
    expect(await exportLibrary(s, ["--folder", "papers/ML/Language", "-o", zip])).toBe(0);
    expect(s.text()).toMatch(/Exported 1 papers? to /);
    const bib = decode(await (await openZip(zip)).read("library.bib"));
    expect(bib).toContain("BERT: Pre-training");
    expect(bib).not.toContain("Attention Is All You Need");
  });

  describe("highlights", () => {
    const withRealPdf = (): PaperFixture[] => [
      {
        ...PAPERS[0]!,
        pdf: buildPdf(2),
        sidecar: { annotations: [highlight("h1", 1, "first"), highlight("h2", 2, "second")], theme: "dark" },
      },
    ];

    const pdfsOf = async (zip: string): Promise<string[]> => {
      const source = await openZip(zip);
      const files = (await zipFiles(source)).filter((file) => file.endsWith(".pdf"));
      return Promise.all(files.map(async (file) => decode(await source.read(file))));
    };

    it("6.2b embeds the highlights into the exported PDF copy by default", async () => {
      const s = await harness.session(withRealPdf());
      const zip = path.join(await makeTempDir("labshelf-zip-"), "embed.zip");
      expect(await exportLibrary(s, ["-o", zip])).toBe(0);
      const pdfs = await pdfsOf(zip);
      expect(pdfs).toHaveLength(1);
      expect(pdfs[0]!.match(/\/Highlight/g)).toHaveLength(2);
    });

    it("6.2b --no-embed leaves the exported PDF without annotations", async () => {
      const s = await harness.session(withRealPdf());
      const zip = path.join(await makeTempDir("labshelf-zip-"), "plain.zip");
      expect(await exportLibrary(s, ["--no-embed", "-o", zip])).toBe(0);
      const pdfs = await pdfsOf(zip);
      expect(pdfs).toHaveLength(1);
      expect(pdfs[0]).not.toContain("/Highlight");
    });

    it("6.2b never modifies the library's own PDF", async () => {
      const fixtures = withRealPdf();
      const s = await harness.session(fixtures);
      const zip = path.join(await makeTempDir("labshelf-zip-"), "embed.zip");
      await exportLibrary(s, ["-o", zip]);
      const own = await fs.readFile(path.join(s.lib.paperDir("vaswani2017attention", "ML"), "paper.pdf"), "latin1");
      expect(own).toBe(fixtures[0]!.pdf);
    });

    it("6.2b writes the highlights as Markdown beside the PDF", async () => {
      const s = await harness.session(withRealPdf());
      const zip = path.join(await makeTempDir("labshelf-zip-"), "md.zip");
      await exportLibrary(s, ["--no-embed", "-o", zip]);
      const source = await openZip(zip);
      const markdown = (await zipFiles(source)).filter((file) => file.endsWith(".md"));
      expect(markdown.length).toBeGreaterThan(0);
      const texts = await Promise.all(markdown.map(async (file) => decode(await source.read(file))));
      expect(texts.some((text) => text.includes("first") && text.includes("second"))).toBe(true);
    });
  });

  it("A8 is reachable as `labshelf export-library -o <file.zip>` through runLibraryCommand", async () => {
    const s = await harness.session(PAPERS);
    const zip = path.join(await makeTempDir("labshelf-zip-"), "cli.zip");
    expect(await s.run("export-library", "-o", zip)).toBe(0);
    expect(await exists(zip)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Flags and usage

describe("migration CLI vocabulary", () => {
  it("A8 reads --from, --dry-run, --folder and --no-embed as flags, not positionals", () => {
    expect(parseArgs(["import-library", "export", "--from", "zotero", "--dry-run"])).toEqual({
      command: "import-library", positionals: ["export"], flags: { from: "zotero", "dry-run": true },
    });
    expect(parseArgs(["export-library", "--folder", "ML/Vision", "--no-embed", "-o", "out.zip"])).toEqual({
      command: "export-library", positionals: [], flags: { folder: "ML/Vision", "no-embed": true, output: "out.zip" },
    });
  });

  it("A8 reads --from=<kind> with an equals sign", () => {
    expect(parseArgs(["import-library", "x", "--from=csl"]).flags).toEqual({ from: "csl" });
  });

  it("A8 lists import-library and export-library in the usage text", () => {
    expect(USAGE).toMatch(/^\s+import-library .*--dry-run/m);
    expect(USAGE).toMatch(/^\s+export-library .*-o /m);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 6.2c: the TUI command line

describe("TUI :import-library and :export-library", () => {
  let tmp: string;
  let root: string;
  let ctx: AppContext;
    let app: App;

  beforeEach(async () => {
    ({ tmp, root } = await makeTmpRoot());
    await seedLibrary(root);
    ({ ctx, app } = await openApp(root, tmp));
  });

  afterEach(async () => {
    await idle(app).catch(() => undefined);
    await ctx.dispose();
    await fs.rm(tmp, { recursive: true, force: true });
  });

  const command = (line: string): void => {
    press(app, ":");
    typeText(app, line);
    press(app, "enter");
  };

  /** Answers the 'Import? (y/n)' question, whether it is a confirmation or a one-line prompt. */
  const answer = (yes: boolean): void => {
    press(app, yes ? "y" : "n");
    if (app.overlay?.kind === "prompt") { press(app, "enter"); }
  };

  async function writeSource(): Promise<string> {
    const dir = path.join(tmp, "bibexport");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "refs.bib"), BIB.split("@article{roe2018long")[0]!);
    return dir;
  }

  const importedFolder = (): string => path.join(root, "papers", "From bibexport");

  it("6.2c :import-library <path> shows the dry run and asks 'Import? (y/n)'", async () => {
    const dir = await writeSource();
    command(`import-library ${dir}`);
    await eventually(() => app.overlay !== undefined && screenText(app).includes("Import? (y/n)"), "the import question", app);
    const text = screenText(app);
    expect(text).toContain("Import from");
    expect(text).toContain("From bibexport");
    expect(text).toContain("2 new papers");
    expect(await exists(importedFolder())).toBe(false);
  });

  it("6.2c answering n imports nothing", async () => {
    const dir = await writeSource();
    command(`import-library ${dir}`);
    await eventually(() => app.overlay !== undefined && screenText(app).includes("Import? (y/n)"), "the import question", app);
    answer(false);
    expect(app.overlay).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 150));
    await idle(app);
    expect(await exists(importedFolder())).toBe(false);
    expect(ctx.store.snapshot.papers.size).toBe(5);
  });

  it("6.2c answering y imports the papers into the 'From <name>' folder", async () => {
    const dir = await writeSource();
    command(`import-library ${dir}`);
    await eventually(() => app.overlay !== undefined && screenText(app).includes("Import? (y/n)"), "the import question", app);
    answer(true);
    await eventually(() => ctx.store.snapshot.papers.size === 7, "the two papers to appear", app, 8000);
    expect(await exists(importedFolder())).toBe(true);
    expect([...ctx.store.snapshot.papers.values()].map((entry) => entry.record.title)).toEqual(expect.arrayContaining(["Deep Learning for Birds", "Fish Migration Revisited"]));
  });

  it("6.2c :export-library <file.zip> writes the bundle", async () => {
    const file = path.join(tmp, "tui-export.zip");
    command(`export-library ${file}`);
    await eventually(async () => await exists(file), "the zip to be written", app, 8000);
    await idle(app);
    const source = await openZip(file);
    const files = await zipFiles(source);
    expect(files).toContain("library.bib");
    expect(files.some((name) => name.startsWith("files/") && name.endsWith(".pdf"))).toBe(true);
    expect(decode(await source.read("library.bib"))).toContain("Zebra Study of Stripes");
  });

  it("6.2c neither command is reported as unknown", async () => {
    const file = path.join(tmp, "known.zip");
    command(`export-library ${file}`);
    await eventually(async () => await exists(file), "the zip to be written", app, 8000);
    await idle(app);
    expect(app.message?.text ?? "").not.toContain("Unknown command");
    command("import-library");
    expect(app.message?.text ?? "").not.toContain("Unknown command");
  });
});

