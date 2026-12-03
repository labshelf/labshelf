/**
 * The browser library page's Import library… and Export library…: the source pick, the preview, the confirmation, the apply
 * and the export download, driven with fakes over the real core and an in-memory library.
 */
const mockSendRuntime = jest.fn();
const mockRuntimeSendMessage = jest.fn();
jest.mock("../../../src/platform", () => ({
  watchVisibility: () => () => undefined,
  sendRuntime: (...a: unknown[]) => mockSendRuntime(...a),
  bx: { runtime: { sendMessage: (...a: unknown[]) => mockRuntimeSendMessage(...a), onMessage: { addListener: jest.fn(), removeListener: jest.fn() } } },
}));

import {
  BibtexService, createZipSource, posixPathOps,
  type Annotation, type DirectoryHandleLike, type HostToUi, type MutationContext, type PaperRecord,
} from "@labshelf/core";
import { createBrowserMigration, type BrowserMigrationDeps } from "../../../src/libraryUi/host/migration";
import { FakeDir, FakeFile } from "../../support/fakeDirectoryHandle";
import { memoryLibraryFs } from "../../support/memoryLibraryFs";

const RDF_HINT = "Reading the Zotero database needs LabShelf for VS Code or the terminal. In Zotero, use File › Export Library… › Zotero RDF with Export Files, zip the folder and import the zip.";
const ACCEPT = ".zip,.bib,.ris,.json,.rdf";

const enc = new TextEncoder();
const bytesOf = (text: string): Uint8Array => enc.encode(text);
const pdfBytes = (body = "fake"): Uint8Array => bytesOf(`%PDF-1.7\n${body}\n%%EOF\n`);

const BIB = `
@article{lee2020study,
  title = {A Study of Things},
  author = {Lee, Alice},
  year = {2020},
  journal = {Journal of Tests},
  file = {A.pdf:files/a.pdf:application/pdf}
}

@inproceedings{kim2021second,
  title = {Second Paper},
  author = {Kim, Bo},
  year = {2021},
  file = {B.pdf:files/b.pdf:application/pdf}
}
`;
const PLAIN_BIB = "@article{ng2019first, title = {First File Paper}, author = {Ng, Cy}, year = {2019}}\n";

// ---- a stored (uncompressed) zip, so the test needs no zip library to make its upload
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) { c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
  return c >>> 0;
});
function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) { crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8); }
  return (crc ^ 0xffffffff) >>> 0;
}
function storedZip(files: Record<string, Uint8Array>): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBytes = bytesOf(name);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true);
    lv.setUint32(14, crc32(data), true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const entry = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint32(16, crc32(data), true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true); cv.setUint32(42, offset, true);
    entry.set(nameBytes, 46);
    parts.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true); ev.setUint16(10, central.length, true);
  ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of all) { out.set(part, at); at += part.length; }
  return out;
}

const bibZip = (): Uint8Array => storedZip({ "library.bib": bytesOf(BIB), "files/a.pdf": pdfBytes("a"), "files/b.pdf": pdfBytes("b") });

const upload = (name: string, bytes: Uint8Array): { name: string; arrayBuffer(): Promise<ArrayBuffer> } =>
  ({ name, arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer });

function folderWith(name: string, files: Record<string, string>): DirectoryHandleLike {
  const dir = new FakeDir(name);
  for (const [file, text] of Object.entries(files)) { dir.children.set(file, new FakeFile(file, bytesOf(text))); }
  return dir as unknown as DirectoryHandleLike;
}

// ---- the harness
interface Preview {
  requestId: string; sourceLabel: string; rootFolder: string;
  counts: Record<string, number>; items: Array<{ title: string; state: string; folder: string; problem?: string }>;
}
interface Harness {
  deps: BrowserMigrationDeps;
  migration: ReturnType<typeof createBrowserMigration>;
  fs: ReturnType<typeof memoryLibraryFs>;
  posted: HostToUi[];
  notices: Array<[string, string]>;
  download: jest.Mock;
  reload: jest.Mock;
  sidecar: { importAnnotations: jest.Mock; getAnnotations: jest.Mock };
}

async function harness(extra: Partial<BrowserMigrationDeps> = {}, options: { papers?: PaperRecord[]; onPost?: (message: HostToUi) => void; now?: Date } = {}): Promise<Harness> {
  const fs = memoryLibraryFs();
  await fs.mkdir("papers");
  const posted: HostToUi[] = [];
  const notices: Array<[string, string]> = [];
  const download = jest.fn(async () => undefined);
  const reload = jest.fn(async () => undefined);
  const sidecar = { importAnnotations: jest.fn(async () => [] as Annotation[]), getAnnotations: jest.fn(async () => [] as Annotation[]) };
  const logger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };
  const mutations: MutationContext = { fs, paths: posixPathOps, artifacts: new BibtexService(fs), logger, papersRoot: "papers" };
  const papers = options.papers ?? [];
  const deps: BrowserMigrationDeps = {
    mutations, sidecar,
    listPapers: async () => papers,
    takenIds: () => papers.map((paper) => paper.id),
    post: (message) => { posted.push(message); options.onPost?.(message); },
    notice: (kind, text) => { notices.push([kind, text]); },
    canPickFolder: () => false,
    chooseSourceKind: jest.fn(async () => undefined),
    pickFolder: jest.fn(async () => undefined),
    pickFile: jest.fn(async () => undefined),
    download, reload,
    now: () => options.now ?? new Date(2026, 2, 5),
    ...extra,
  };
  return { deps, migration: createBrowserMigration(deps), fs, posted, notices, download, reload, sidecar };
}

async function waitFor<T>(read: () => T | undefined, what: string): Promise<T> {
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const value = read();
    if (value !== undefined) { return value; }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${what}`);
}
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));

const previewsOf = (posted: HostToUi[]): Preview[] =>
  posted.flatMap((message) => (message.type === "importLibraryPreview" ? [message.preview as unknown as Preview] : []));
const waitForPreview = (posted: HostToUi[]): Promise<Preview> => waitFor(() => previewsOf(posted)[0], "the import preview");
const tasksOf = (posted: HostToUi[]): Array<Extract<HostToUi, { type: "libraryTaskProgress" | "libraryTaskDone" }>> =>
  posted.flatMap((message) => (message.type === "libraryTaskProgress" || message.type === "libraryTaskDone" ? [message] : []));
const doneOf = (posted: HostToUi[]): Extract<HostToUi, { type: "libraryTaskDone" }> | undefined =>
  posted.flatMap((message) => (message.type === "libraryTaskDone" ? [message] : []))[0];
const waitForDone = (posted: HostToUi[]): Promise<Extract<HostToUi, { type: "libraryTaskDone" }>> => waitFor(() => doneOf(posted), "libraryTaskDone");

/** Starts an import of the zip upload and returns once its preview is posted. */
async function startZipImport(h: Harness, bytes = bibZip(), name = "My Library.zip"): Promise<{ run: Promise<void>; preview: Preview }> {
  (h.deps.pickFile as jest.Mock).mockResolvedValue(upload(name, bytes));
  const run = h.migration.importLibrary();
  return { run, preview: await waitForPreview(h.posted) };
}

const papersFolderEntries = (h: Harness): Promise<string[]> => h.fs.listDir("papers");

beforeEach(() => { mockSendRuntime.mockReset(); mockRuntimeSendMessage.mockReset(); });

describe("importLibrary: a zip upload of a BibTeX export", () => {
  it("6.1a posts the preview first and writes nothing until it is confirmed", async () => {
    const h = await harness();
    const { run, preview } = await startZipImport(h);

    expect(preview.requestId).toEqual(expect.any(String));
    expect(preview.requestId).not.toBe("");
    expect(preview.sourceLabel).toContain("My Library");
    expect(preview.rootFolder).toMatch(/^From /);
    expect(preview.counts).toMatchObject({ new: 2, held: 0, problems: 0 });
    expect(preview.items.map((item) => ({ title: item.title, state: item.state }))).toEqual([
      { title: "A Study of Things", state: "new" },
      { title: "Second Paper", state: "new" },
    ]);
    expect(await papersFolderEntries(h)).toEqual([]);
    expect(h.reload).not.toHaveBeenCalled();

    h.migration.confirm(preview.requestId, false);
    await run;
  });

  it("6.1a Cancel (confirm false) writes nothing, reloads nothing and starts no task", async () => {
    const h = await harness();
    const { run, preview } = await startZipImport(h);

    h.migration.confirm(preview.requestId, false);
    await run;
    await settle();

    expect(await papersFolderEntries(h)).toEqual([]);
    expect(h.reload).not.toHaveBeenCalled();
    expect(tasksOf(h.posted)).toEqual([]);
    expect(h.sidecar.importAnnotations).not.toHaveBeenCalled();
  });

  it("6.1a cancel(requestId) while the preview waits writes nothing", async () => {
    const h = await harness();
    const { run, preview } = await startZipImport(h);

    h.migration.cancel(preview.requestId);
    await run;
    await settle();

    expect(await papersFolderEntries(h)).toEqual([]);
    expect(h.reload).not.toHaveBeenCalled();
    expect(tasksOf(h.posted)).toEqual([]);
  });

  it("6.1a imports the papers and their PDFs into the From folder once confirmed", async () => {
    const h = await harness();
    const { run, preview } = await startZipImport(h);

    h.migration.confirm(preview.requestId, true);
    await waitForDone(h.posted);
    await run;

    expect(await h.fs.exists(`papers/${preview.rootFolder}`)).toBe(true);
    const folders = await h.fs.listDir(`papers/${preview.rootFolder}`);
    expect(folders).toHaveLength(2);
    const pdfs = await Promise.all(folders.map(async (dir) => new TextDecoder().decode(await h.fs.readFile(`papers/${preview.rootFolder}/${dir}/paper.pdf`))));
    expect(pdfs.sort()).toEqual([new TextDecoder().decode(pdfBytes("a")), new TextDecoder().decode(pdfBytes("b"))].sort());
  });

  it("6.1a reloads the page's library after the import", async () => {
    const h = await harness();
    const { run, preview } = await startZipImport(h);

    h.migration.confirm(preview.requestId, true);
    await waitForDone(h.posted);
    await run;

    expect(h.reload).toHaveBeenCalled();
  });

  it("6.1a posts libraryTaskProgress under the preview's requestId, naming each paper", async () => {
    const h = await harness();
    const { run, preview } = await startZipImport(h);

    h.migration.confirm(preview.requestId, true);
    await waitForDone(h.posted);
    await run;

    const progress = h.posted.flatMap((message) => (message.type === "libraryTaskProgress" ? [message] : []));
    expect(progress.length).toBeGreaterThan(0);
    for (const message of progress) {
      expect(message.requestId).toBe(preview.requestId);
      expect(message.total).toBe(2);
    }
    const labels = progress.map((message) => message.label);
    expect(labels).toEqual(expect.arrayContaining([expect.stringMatching(/^Importing \d+ of 2: "A Study of Things"$/), expect.stringMatching(/^Importing \d+ of 2: "Second Paper"$/)]));
  });

  it("6.1a ends with libraryTaskDone carrying the shared summary wording", async () => {
    const h = await harness();
    const { run, preview } = await startZipImport(h);

    h.migration.confirm(preview.requestId, true);
    const done = await waitForDone(h.posted);
    await run;

    expect(done.requestId).toBe(preview.requestId);
    expect(done.summary).toBe("2 added");
  });

  it("6.1a cancel(requestId) while the import runs stops it and says so in the summary", async () => {
    let migration: Harness["migration"] | undefined;
    const h = await harness({}, {
      onPost: (message) => { if (message.type === "libraryTaskProgress") { migration?.cancel(message.requestId); } },
    });
    migration = h.migration;
    const { run, preview } = await startZipImport(h);

    h.migration.confirm(preview.requestId, true);
    const done = await waitForDone(h.posted);
    await run;

    expect(done.summary.startsWith("Import cancelled. ")).toBe(true);
    const written = await h.fs.listDir(`papers/${preview.rootFolder}`).catch(() => []);
    expect(written.length).toBeLessThan(2);
    expect(h.reload).toHaveBeenCalled();
  });

  it("6.1a ignores an unknown requestId in confirm and cancel and keeps the waiting preview alive", async () => {
    const h = await harness();
    const { run, preview } = await startZipImport(h);

    expect(() => h.migration.confirm("no-such-request", true)).not.toThrow();
    expect(() => h.migration.cancel("no-such-request")).not.toThrow();
    expect(await papersFolderEntries(h)).toEqual([]);

    h.migration.confirm(preview.requestId, true);
    await waitForDone(h.posted);
    await run;
    expect(await h.fs.listDir(`papers/${preview.rootFolder}`)).toHaveLength(2);
  });

  it("6.1a marks a paper already in the library as held and does not add it again", async () => {
    const existing: PaperRecord = { id: "existing1", title: "A Study of Things", path: "papers/existing1", citeKey: "lee2020study", status: "unread", authors: ["Alice Lee"], year: 2020 };
    const h = await harness({}, { papers: [existing] });
    const { run, preview } = await startZipImport(h);

    expect(preview.counts).toMatchObject({ new: 1, held: 1 });
    expect(preview.items.find((item) => item.title === "A Study of Things")?.state).not.toBe("new");

    h.migration.confirm(preview.requestId, true);
    await waitForDone(h.posted);
    await run;
    expect(await h.fs.listDir(`papers/${preview.rootFolder}`)).toHaveLength(1);
  });

  it("6.1a numbers the From folder when its name is already taken", async () => {
    const h = await harness();
    const first = await startZipImport(h);
    h.migration.confirm(first.preview.requestId, true);
    await waitForDone(h.posted);
    await first.run;

    const second = await harness();
    await second.fs.mkdir(`papers/${first.preview.rootFolder}`);
    const { run, preview } = await startZipImport(second);
    expect(preview.rootFolder).not.toBe(first.preview.rootFolder);
    expect(preview.rootFolder).toMatch(/^From /);
    second.migration.confirm(preview.requestId, false);
    await run;
  });
});

describe("importLibrary: single files", () => {
  it("6.1a a .bib file previews its papers under From <file name without extension>", async () => {
    const h = await harness();
    (h.deps.pickFile as jest.Mock).mockResolvedValue(upload("refs.bib", bytesOf(PLAIN_BIB)));

    const run = h.migration.importLibrary();
    const preview = await waitForPreview(h.posted);

    expect(preview.rootFolder).toBe("From refs");
    expect(preview.counts).toMatchObject({ new: 1 });
    expect(preview.items.map((item) => item.title)).toEqual(["First File Paper"]);
    h.migration.confirm(preview.requestId, true);
    await waitForDone(h.posted);
    await run;
    expect(await h.fs.listDir("papers/From refs")).toHaveLength(1);
  });

  it("6.1a a .ris file previews its papers", async () => {
    const h = await harness();
    (h.deps.pickFile as jest.Mock).mockResolvedValue(upload("export.ris", bytesOf("TY  - JOUR\nTI  - Ris Paper\nAU  - Lee, Alice\nPY  - 2021\nER  - \n")));

    const run = h.migration.importLibrary();
    const preview = await waitForPreview(h.posted);

    expect(preview.rootFolder).toBe("From export");
    expect(preview.items.map((item) => item.title)).toEqual(["Ris Paper"]);
    h.migration.confirm(preview.requestId, false);
    await run;
  });

  it("6.1a a CSL-JSON .json file previews its papers", async () => {
    const h = await harness();
    const json = JSON.stringify([{ id: "x1", type: "article-journal", title: "Json Paper", author: [{ family: "Lee", given: "Alice" }], issued: { "date-parts": [[2020]] } }]);
    (h.deps.pickFile as jest.Mock).mockResolvedValue(upload("library.json", bytesOf(json)));

    const run = h.migration.importLibrary();
    const preview = await waitForPreview(h.posted);

    expect(preview.rootFolder).toBe("From library");
    expect(preview.items.map((item) => item.title)).toEqual(["Json Paper"]);
    h.migration.confirm(preview.requestId, false);
    await run;
  });

  it("6.1a an empty zip says there is nothing to import and shows no preview", async () => {
    const h = await harness();
    (h.deps.pickFile as jest.Mock).mockResolvedValue(upload("Empty.zip", storedZip({ "notes.txt": bytesOf("hello") })));

    await h.migration.importLibrary();

    expect(h.notices).toEqual([["error", "Nothing to import in Empty.zip."]]);
    expect(previewsOf(h.posted)).toEqual([]);
  });
});

describe("importLibrary: the source pick", () => {
  it("6.1b goes straight to the file input when the browser cannot pick a folder", async () => {
    const h = await harness({ canPickFolder: () => false });
    await h.migration.importLibrary();

    expect(h.deps.chooseSourceKind).not.toHaveBeenCalled();
    expect(h.deps.pickFolder).not.toHaveBeenCalled();
    expect(h.deps.pickFile).toHaveBeenCalledWith(ACCEPT);
  });

  it("6.1b offers the folder and the file choices when the browser can pick a folder", async () => {
    const h = await harness({ canPickFolder: () => true });
    await h.migration.importLibrary();

    expect(h.deps.chooseSourceKind).toHaveBeenCalledTimes(1);
    expect(h.deps.chooseSourceKind).toHaveBeenCalledWith(["folder", "file"]);
  });

  it("6.1b does nothing when the choice is dismissed", async () => {
    const h = await harness({ canPickFolder: () => true, chooseSourceKind: jest.fn(async () => undefined) });
    await h.migration.importLibrary();

    expect(h.deps.pickFolder).not.toHaveBeenCalled();
    expect(h.deps.pickFile).not.toHaveBeenCalled();
    expect(h.posted).toEqual([]);
    expect(h.notices).toEqual([]);
  });

  it("6.1b picks a file with the accepted extensions when file is chosen", async () => {
    const h = await harness({ canPickFolder: () => true, chooseSourceKind: jest.fn(async () => "file" as const) });
    await h.migration.importLibrary();

    expect(h.deps.pickFile).toHaveBeenCalledWith(ACCEPT);
    expect(h.deps.pickFolder).not.toHaveBeenCalled();
  });

  it("6.1b picks a folder when folder is chosen and previews what it holds", async () => {
    const handle = folderWith("Export", { "refs.bib": PLAIN_BIB });
    const h = await harness({ canPickFolder: () => true, chooseSourceKind: jest.fn(async () => "folder" as const), pickFolder: jest.fn(async () => handle) });

    const run = h.migration.importLibrary();
    const preview = await waitForPreview(h.posted);

    expect(h.deps.pickFolder).toHaveBeenCalledTimes(1);
    expect(h.deps.pickFile).not.toHaveBeenCalled();
    expect(preview.rootFolder).toMatch(/^From /);
    expect(preview.items.map((item) => item.title)).toEqual(["First File Paper"]);
    h.migration.confirm(preview.requestId, false);
    await run;
  });

  it("6.1b does nothing when the folder pick is dismissed", async () => {
    const h = await harness({ canPickFolder: () => true, chooseSourceKind: jest.fn(async () => "folder" as const), pickFolder: jest.fn(async () => undefined) });
    await h.migration.importLibrary();

    expect(h.posted).toEqual([]);
    expect(h.notices).toEqual([]);
  });

  it("6.1b does nothing when the file pick is dismissed", async () => {
    const h = await harness({ pickFile: jest.fn(async () => undefined) });
    await h.migration.importLibrary();

    expect(h.posted).toEqual([]);
    expect(h.notices).toEqual([]);
  });

  it("6.1b a picked folder with zotero.sqlite shows the RDF hint and no preview", async () => {
    const handle = folderWith("Zotero", { "zotero.sqlite": "SQLite format 3", "refs.bib": PLAIN_BIB });
    const h = await harness({ canPickFolder: () => true, chooseSourceKind: jest.fn(async () => "folder" as const), pickFolder: jest.fn(async () => handle) });

    await h.migration.importLibrary();

    expect(h.notices).toEqual([["error", RDF_HINT]]);
    expect(previewsOf(h.posted)).toEqual([]);
    expect(await papersFolderEntries(h)).toEqual([]);
  });

  it("6.1b a zip holding zotero.sqlite shows the same RDF hint and no preview", async () => {
    const h = await harness();
    (h.deps.pickFile as jest.Mock).mockResolvedValue(upload("Zotero.zip", storedZip({ "zotero.sqlite": bytesOf("SQLite format 3") })));

    await h.migration.importLibrary();

    expect(h.notices).toEqual([["error", RDF_HINT]]);
    expect(previewsOf(h.posted)).toEqual([]);
  });

  it("6.1b a picked folder with nothing to import says so by name", async () => {
    const handle = folderWith("Empty folder", { "readme.txt": "hello" });
    const h = await harness({ canPickFolder: () => true, chooseSourceKind: jest.fn(async () => "folder" as const), pickFolder: jest.fn(async () => handle) });

    await h.migration.importLibrary();

    expect(h.notices).toEqual([["error", "Nothing to import in Empty folder."]]);
    expect(previewsOf(h.posted)).toEqual([]);
  });
});

// ---- export
const seedPaper = async (h: Harness, dir: string, id: string, title: string, extra: Partial<PaperRecord> = {}, hasPdf = true): Promise<PaperRecord> => {
  const path = `${dir}/${id}`;
  if (hasPdf) { await h.fs.writeFile(`${path}/paper.pdf`, pdfBytes(id)); } else { await h.fs.mkdir(path); }
  return { id, title, path, citeKey: `key${id}`, status: "unread", authors: ["Alice Lee"], year: 2020, ...extra };
};

async function listAll(zip: Uint8Array): Promise<Map<string, Uint8Array>> {
  const source = createZipSource(zip, "export");
  const files = new Map<string, Uint8Array>();
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await source.list(dir)) {
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (entry.kind === "directory") { await walk(path); } else { files.set(path, await source.read(path)); }
    }
  };
  await walk("");
  return files;
}
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const pdfBodies = (files: Map<string, Uint8Array>): string[] =>
  [...files].filter(([name]) => name.startsWith("files/") && name.endsWith(".pdf")).map(([, bytes]) => text(bytes)).sort();

/** Seeds three papers (root, A, B) and returns a harness that lists them. */
async function exportHarness(options: { onPost?: (message: HostToUi) => void; now?: Date } = {}): Promise<Harness> {
  const probe = await harness();
  const papers = [
    await seedPaper(probe, "papers", "r1", "Root Paper"),
    await seedPaper(probe, "papers/A", "a1", "Alpha Paper"),
    await seedPaper(probe, "papers/B", "b1", "Beta Paper"),
  ];
  // The probe's file system holds the PDFs; build the real harness over the same mutations.
  const h = await harness({ mutations: probe.deps.mutations }, { ...options, papers });
  return { ...h, fs: probe.fs };
}
const pdfOf = (id: string): string => text(pdfBytes(id));

describe("exportLibrary", () => {
  it("6.1c downloads 'LabShelf library <date>.zip' as application/zip", async () => {
    const h = await exportHarness({ now: new Date(2026, 2, 5) });

    await h.migration.exportLibrary(undefined, false);

    expect(h.download).toHaveBeenCalledTimes(1);
    const [bytes, filename, mime] = h.download.mock.calls[0] as [Uint8Array, string, string];
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(filename).toBe("LabShelf library 2026-03-05.zip");
    expect(mime).toBe("application/zip");
  });

  it("6.1c names the file after today when the date is not injected", async () => {
    const h = await exportHarness();
    const { now: _now, ...rest } = h.deps;
    const migration = createBrowserMigration(rest);

    await migration.exportLibrary(undefined, false);

    expect(h.download.mock.calls[0]![1]).toMatch(/^LabShelf library \d{4}-\d{2}-\d{2}\.zip$/);
  });

  it("6.1c the zip holds the four library files and the README", async () => {
    const h = await exportHarness();
    await h.migration.exportLibrary(undefined, false);

    const files = await listAll(h.download.mock.calls[0]![0] as Uint8Array);
    for (const name of ["library.rdf", "library.bib", "library.ris", "library.json", "README.txt"]) { expect(files.has(name)).toBe(true); }
    expect(text(files.get("library.bib")!)).toContain("Alpha Paper");
  });

  it("6.1c exports the whole library with each PDF's own bytes when the folder is absent", async () => {
    const h = await exportHarness();
    await h.migration.exportLibrary(undefined, false);

    const files = await listAll(h.download.mock.calls[0]![0] as Uint8Array);
    expect(pdfBodies(files)).toEqual([pdfOf("a1"), pdfOf("b1"), pdfOf("r1")].sort());
  });

  it("6.1c exports the whole library when the folder is 'papers'", async () => {
    const h = await exportHarness();
    await h.migration.exportLibrary("papers", false);

    const files = await listAll(h.download.mock.calls[0]![0] as Uint8Array);
    expect(pdfBodies(files)).toEqual([pdfOf("a1"), pdfOf("b1"), pdfOf("r1")].sort());
  });

  it("6.1c exports only the papers under the folder when one is given", async () => {
    const h = await exportHarness();
    await h.migration.exportLibrary("papers/A", false);

    const files = await listAll(h.download.mock.calls[0]![0] as Uint8Array);
    expect(pdfBodies(files)).toEqual([pdfOf("a1")]);
    expect(text(files.get("library.bib")!)).toContain("Alpha Paper");
    expect(text(files.get("library.bib")!)).not.toContain("Beta Paper");
  });

  it("6.1c leaves trashed papers out", async () => {
    const probe = await harness();
    const kept = await seedPaper(probe, "papers", "k1", "Kept Paper");
    const trashed = await seedPaper(probe, "papers", "t1", "Trashed Paper", { trashedAt: "2026-01-01T00:00:00.000Z" });
    const h = await harness({ mutations: probe.deps.mutations }, { papers: [kept, trashed] });

    await h.migration.exportLibrary(undefined, false);

    const files = await listAll(h.download.mock.calls[0]![0] as Uint8Array);
    expect(pdfBodies(files)).toEqual([pdfOf("k1")]);
  });

  it("6.1c reads each paper's highlights from the sidecar and writes them beside the PDF", async () => {
    const h = await exportHarness();
    const highlight: Annotation = {
      id: "hl-1", paperId: "a1", type: "highlight", pageNumber: 1, content: "selected text", color: "yellow",
      position: { x: 0.1, y: 0.2, width: 0.5, height: 0.05 }, createdAt: "2024-01-02T03:04:05.000Z", updatedAt: "2024-01-02T03:04:05.000Z",
    };
    h.sidecar.getAnnotations.mockImplementation(async (id: string) => (id === "a1" ? [highlight] : []));

    await h.migration.exportLibrary(undefined, false);

    expect(h.sidecar.getAnnotations).toHaveBeenCalledWith("a1");
    const files = await listAll(h.download.mock.calls[0]![0] as Uint8Array);
    const highlights = [...files].filter(([name]) => name.endsWith(" - highlights.md"));
    expect(highlights).toHaveLength(1);
    expect(text(highlights[0]![1])).toContain("selected text");
  });

  it("6.1c still downloads when the highlights checkbox is on and the PDFs hold no highlights", async () => {
    const h = await exportHarness();
    await h.migration.exportLibrary(undefined, true);

    expect(h.download).toHaveBeenCalledTimes(1);
    const files = await listAll(h.download.mock.calls[0]![0] as Uint8Array);
    expect(pdfBodies(files)).toHaveLength(3);
  });

  it("6.1c never modifies the library's own PDFs", async () => {
    const h = await exportHarness();
    await h.migration.exportLibrary(undefined, true);

    expect(text(await h.fs.readFile("papers/A/a1/paper.pdf"))).toBe(pdfOf("a1"));
  });

  it("6.1c posts libraryTaskProgress and a libraryTaskDone with the count under one requestId", async () => {
    const h = await exportHarness();
    await h.migration.exportLibrary(undefined, false);

    const tasks = tasksOf(h.posted);
    const done = doneOf(h.posted)!;
    expect(done.summary).toBe("Exported 3 papers.");
    expect(done.requestId).toEqual(expect.any(String));
    expect(done.requestId).not.toBe("");
    const progress = tasks.filter((task) => task.type === "libraryTaskProgress");
    expect(progress.length).toBeGreaterThan(0);
    for (const task of tasks) { expect(task.requestId).toBe(done.requestId); }
    for (const task of progress) { expect(task.label).toMatch(/^Exporting \d+ of 3$/); }
    expect(h.posted.indexOf(done)).toBe(h.posted.length - 1);
  });

  it("6.1c uses a new requestId for each export", async () => {
    const h = await exportHarness();
    await h.migration.exportLibrary(undefined, false);
    await h.migration.exportLibrary(undefined, false);

    const ids = h.posted.flatMap((message) => (message.type === "libraryTaskDone" ? [message.requestId] : []));
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("6.1c cancel(requestId) during the export downloads nothing and says 'Export cancelled.'", async () => {
    let migration: Harness["migration"] | undefined;
    const h = await exportHarness({ onPost: (message) => { if (message.type === "libraryTaskProgress") { migration?.cancel(message.requestId); } } });
    migration = h.migration;

    await h.migration.exportLibrary(undefined, false);

    expect(h.download).not.toHaveBeenCalled();
    expect(doneOf(h.posted)?.summary).toBe("Export cancelled.");
  });

  it("6.1c no message posted to the page, and no runtime message, carries file bytes", async () => {
    const h = await exportHarness();
    const { run, preview } = await startZipImport(h);
    h.migration.confirm(preview.requestId, true);
    await waitForDone(h.posted);
    await run;
    await h.migration.exportLibrary(undefined, true);

    const carriesBytes = (value: unknown, depth = 0): boolean => {
      if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) { return true; }
      if (depth > 8 || value === null || typeof value !== "object") { return false; }
      return Object.values(value as Record<string, unknown>).some((inner) => carriesBytes(inner, depth + 1));
    };
    expect(h.posted.some((message) => carriesBytes(message))).toBe(false);
    expect(mockSendRuntime).not.toHaveBeenCalled();
    expect(mockRuntimeSendMessage).not.toHaveBeenCalled();
    // The bytes go to the page's own download, once.
    expect(h.download).toHaveBeenCalledTimes(1);
  });
});
