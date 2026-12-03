/** applyMigration over the in-memory library file system: folders, papers, notes, attachments, held papers, annotations, progress and cancel. */
import { countImportOutcomes, parseItemFile, readPaperOnFileSystem, type ImportOutcome } from "@labshelf/core";

import { applyMigration, type ApplyMigrationDeps, type ConvertedAnnotations } from "../../../src/migration/apply/applyMigration";
import type { MigrationAnnotation, MigrationItem, MigrationLibrary } from "../../../src/migration/model";
import type { MigrationPlan, PlannedItem } from "../../../src/migration/plan/planMigration";
import type { MigrationSource } from "../../../src/migration/source/port";
import { makeHarness, PAPERS, pdfBytes, type MutationHarness } from "../../support/mutationHarness";

const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const ROOT = "From Zotero";

function item(key: string, over: Partial<MigrationItem> = {}): MigrationItem {
  return {
    key, entryType: "article", citeKey: `smith2020${key}`,
    fields: { title: `Title ${key}`, authors: ["Jo Smith"], year: 2020 },
    tags: [], keywords: [], collectionKeys: [], notes: [], attachments: [], annotations: [],
    ...over,
  };
}

const pdfAttachment = (path: string) => ({ sourcePath: path, mime: "application/pdf", title: "Full Text PDF" });

function library(items: MigrationItem[]): MigrationLibrary {
  return { source: { kind: "zotero", name: "Export" }, collections: [], items, problems: [] };
}

function planned(source: MigrationItem, over: Partial<PlannedItem> = {}): PlannedItem {
  return { itemKey: source.key, title: source.fields.title, state: "new", folder: ROOT, tags: [], ...over };
}

function planOf(items: PlannedItem[], folders: string[] = [ROOT]): MigrationPlan {
  const count = (state: PlannedItem["state"]) => items.filter((i) => i.state === state).length;
  return { rootFolder: ROOT, folders, items, counts: { new: count("new"), held: count("held"), attachPdf: count("attach-pdf"), withoutPdf: 0, problems: count("problem") } };
}

function fakeSource(files: Record<string, Uint8Array>, onRead?: (path: string) => void): MigrationSource {
  return {
    name: "Export",
    async list() { return []; },
    async stat(path) { const file = files[path]; return file ? { kind: "file", size: file.length } : undefined; },
    async read(path) {
      onRead?.(path);
      const file = files[path];
      if (!file) { throw new Error(`File not found: ${path}`); }
      return file;
    },
  };
}

interface Run { h: MutationHarness; deps: ApplyMigrationDeps; imports: Array<{ paperId: string; entries: readonly unknown[] }> }

function setup(files: Record<string, Uint8Array> = {}, over: Partial<ApplyMigrationDeps> = {}, onRead?: (path: string) => void): Run {
  const h = makeHarness();
  const imports: Run["imports"] = [];
  let n = 0;
  const deps: ApplyMigrationDeps = {
    source: fakeSource(files, onRead),
    libraryRoot: PAPERS,
    sidecar: {
      async importAnnotations(paperId, entries) {
        imports.push({ paperId, entries });
        return entries.map((entry) => ({ id: `ann-${++n}`, paperId, type: "highlight" as const, pageNumber: entry.pageNumber, content: entry.content, createdAt: entry.createdAt, updatedAt: entry.updatedAt }));
      },
    },
    takenIds: () => [],
    ...over,
  };
  return { h, deps, imports };
}

const added = (outcome: ImportOutcome | undefined) => {
  if (outcome?.status !== "added") { throw new Error(`Expected added, got ${outcome?.status}`); }
  return outcome;
};

const noteItems = async (h: MutationHarness, folder: string) =>
  parseItemFile(await h.fs.readText(`${folder}/notes.qmd`)).segments.flatMap((segment) => (segment.kind === "item" ? [segment] : []));

describe("applyMigration folders and papers", () => {
  it("2.3b creates the root and every collection folder, empty ones included", async () => {
    const { h, deps } = setup();
    const folders = [ROOT, `${ROOT}/Thesis`, `${ROOT}/Thesis/Chapter 2`, `${ROOT}/Empty`];

    await applyMigration(h.ctx, library([]), planOf([], folders), deps);

    for (const folder of folders) { expect(await h.fs.exists(`${PAPERS}/${folder}`)).toBe(true); }
  });

  it("2.3b keeps a folder that already exists with its files", async () => {
    const { h, deps } = setup();
    await h.fs.writeText(`${PAPERS}/${ROOT}/keep.txt`, "mine");

    await applyMigration(h.ctx, library([]), planOf([], [ROOT]), deps);

    expect(await h.fs.readText(`${PAPERS}/${ROOT}/keep.txt`)).toBe("mine");
  });

  it("2.3b writes a new paper with its PDF into the item's folder", async () => {
    const pdf = pdfBytes("one");
    const source = item("a", { attachments: [pdfAttachment("files/1/a.pdf")] });
    const { h, deps } = setup({ "files/1/a.pdf": pdf });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source, { folder: `${ROOT}/Thesis` })], [ROOT, `${ROOT}/Thesis`]), deps);

    const folder = `${PAPERS}/${ROOT}/Thesis/smith2020a`;
    expect(await h.fs.readFile(`${folder}/paper.pdf`)).toEqual(pdf);
    expect(await h.fs.exists(`${folder}/metadata.yaml`)).toBe(true);
    const outcome = added(result.outcomes[0]);
    expect(outcome.record.path).toBe(folder);
    expect(outcome.needsReview).toBe(false);
    expect(result.rootFolder).toBe(ROOT);
    expect(result.cancelled).toBe(false);
  });

  it("2.3b puts an item without a collection at the root folder", async () => {
    const source = item("a", { attachments: [pdfAttachment("a.pdf")] });
    const { h, deps } = setup({ "a.pdf": pdfBytes() });

    await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    expect(await h.fs.exists(`${PAPERS}/${ROOT}/smith2020a/paper.pdf`)).toBe(true);
  });

  it("2.3b writes tags, type, abstract and the other metadata into metadata.yaml", async () => {
    const source = item("a", {
      entryType: "book",
      fields: { title: "A Book", authors: ["Jo Smith"], year: 2019, publisher: "Fine Press", doi: "10.1000/abc", abstract: "What it says." },
      keywords: ["subject"],
      attachments: [pdfAttachment("a.pdf")],
    });
    const { h, deps } = setup({ "a.pdf": pdfBytes() });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source, { tags: ["alpha", "Thesis / Chapter 2"] })]), deps);

    const record = await readPaperOnFileSystem(h.ctx, added(result.outcomes[0]).record.path);
    expect(record).toMatchObject({ title: "A Book", authors: ["Jo Smith"], year: 2019, publisher: "Fine Press", doi: "10.1000/abc", summary: "What it says.", type: "book", keywords: ["subject"] });
    expect(record?.tags).toEqual(["alpha", "Thesis / Chapter 2"]);
    expect(await h.fs.readText(`${added(result.outcomes[0]).record.path}/bib.bib`)).toContain("@book");
  });

  it("2.3b leaves type out of metadata.yaml for an article", async () => {
    const source = item("a", { attachments: [pdfAttachment("a.pdf")] });
    const { h, deps } = setup({ "a.pdf": pdfBytes() });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    expect(await h.readMeta(added(result.outcomes[0]).record.path)).not.toHaveProperty("type");
  });

  it("2.3b gives two items with the same cite key different ids", async () => {
    const first = item("a", { citeKey: "same2020" });
    const second = item("b", { citeKey: "same2020" });
    const { h, deps } = setup();

    const result = await applyMigration(h.ctx, library([first, second]), planOf([planned(first), planned(second)]), deps);

    const [one, two] = result.outcomes.map((outcome) => added(outcome).record.id);
    expect(one).not.toBe(two);
    expect(new Set([one, two].map((id) => id!.toLowerCase())).size).toBe(2);
  });

  it("2.3b avoids the ids the caller reports as taken", async () => {
    const source = item("a", { citeKey: "taken2020" });
    const { h, deps } = setup({}, { takenIds: () => ["taken2020"] });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    expect(added(result.outcomes[0]).record.id).not.toBe("taken2020");
  });

  it("2.3c adds an item without attachments as a paper without PDF and no problem", async () => {
    const source = item("a");
    const { h, deps } = setup();

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    expect(added(result.outcomes[0]).record.hasPdf).toBe(false);
    expect(await h.fs.exists(`${added(result.outcomes[0]).record.path}/paper.pdf`)).toBe(false);
    expect(result.problems).toEqual([]);
  });
});

describe("applyMigration notes and attachments", () => {
  it("2.3b writes a Markdown note as a notes.qmd item as is", async () => {
    const source = item("a", { notes: [{ format: "markdown", text: "A *plain* markdown note" }] });
    const { h, deps } = setup();

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    const items = await noteItems(h, added(result.outcomes[0]).record.path);
    expect(items).toHaveLength(1);
    expect(items[0]!.body).toContain("A *plain* markdown note");
  });

  it("2.3b converts an HTML note to Markdown in its notes.qmd item", async () => {
    const source = item("a", { notes: [{ format: "html", text: "<p>An <b>html</b> note</p>" }] });
    const { h, deps } = setup();

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    const items = await noteItems(h, added(result.outcomes[0]).record.path);
    expect(items).toHaveLength(1);
    expect(items[0]!.body).toContain("An **html** note");
    expect(items[0]!.body).not.toContain("<b>");
  });

  it("2.3b writes one item per note in order and keeps a note's created date", async () => {
    const source = item("a", {
      notes: [
        { format: "markdown", text: "first note", created: "2022-03-04T05:06:07.000Z" },
        { format: "html", text: "<p>second note</p>" },
      ],
    });
    const { h, deps } = setup();

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    const items = await noteItems(h, added(result.outcomes[0]).record.path);
    expect(items.map((i) => i.body.trim())).toEqual(["first note", "second note"]);
    expect(items[0]!.created).toBe("2022-03-04T05:06:07.000Z");
  });

  it("2.3b leaves notes.qmd empty for an item without notes", async () => {
    const source = item("a");
    const { h, deps } = setup();

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    expect(await h.fs.readFile(`${added(result.outcomes[0]).record.path}/notes.qmd`)).toEqual(new Uint8Array());
  });

  it("2.3b writes the other attachments and further PDFs next to paper.pdf by base name", async () => {
    const source = item("a", {
      attachments: [
        pdfAttachment("files/1/main.pdf"),
        { sourcePath: "files/2/data.csv", mime: "text/csv", title: "Data" },
        { sourcePath: "files/3/slides.pdf", mime: "application/pdf", title: "Slides" },
      ],
    });
    const { h, deps } = setup({ "files/1/main.pdf": pdfBytes("main"), "files/2/data.csv": text("a,b\n1,2\n"), "files/3/slides.pdf": pdfBytes("slides") });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    const folder = added(result.outcomes[0]).record.path;
    expect(await h.fs.readFile(`${folder}/paper.pdf`)).toEqual(pdfBytes("main"));
    expect(await h.fs.readText(`${folder}/data.csv`)).toBe("a,b\n1,2\n");
    expect(await h.fs.readFile(`${folder}/slides.pdf`)).toEqual(pdfBytes("slides"));
  });
});

describe("applyMigration held, attach-pdf, missing and problem items", () => {
  async function withExistingPaper(files: Record<string, Uint8Array> = {}, over: Partial<ApplyMigrationDeps> = {}) {
    const run = setup(files, over);
    await run.h.seedPaper(`${PAPERS}/existing1`, { title: "Existing", citekey: "existing1", authors: ["Jo Smith"], year: 2020 }, { pdf: false });
    await run.h.seedPaper(`${PAPERS}/existing2`, { title: "Other", citekey: "existing2" });
    return run;
  }

  it("2.3c writes nothing for a held item and reports a duplicate of the held paper", async () => {
    const source = item("a", { attachments: [pdfAttachment("a.pdf")] });
    const { h, deps } = await withExistingPaper({ "a.pdf": pdfBytes() });
    const before = new Map(h.fs.files);
    const writes = h.fs.writes;

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source, { state: "held", heldPaperId: "existing2" })]), deps);

    expect(h.fs.writes).toBe(writes);
    expect([...h.fs.files.keys()].sort()).toEqual([...before.keys()].sort());
    expect(result.outcomes).toHaveLength(1);
    expect(result.outcomes[0]).toMatchObject({ status: "duplicate", existingId: "existing2" });
  });

  it("2.3c writes paper.pdf into the existing paper for an attach-pdf item", async () => {
    const pdf = pdfBytes("attached");
    const source = item("a", { attachments: [pdfAttachment("files/1/a.pdf")] });
    const { h, deps } = await withExistingPaper({ "files/1/a.pdf": pdf });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source, { state: "attach-pdf", heldPaperId: "existing1", pdfPath: "files/1/a.pdf" })]), deps);

    expect(await h.fs.readFile(`${PAPERS}/existing1/paper.pdf`)).toEqual(pdf);
    expect((await readPaperOnFileSystem(h.ctx, `${PAPERS}/existing1`))?.hasPdf).toBe(true);
    expect(result.outcomes[0]).toMatchObject({ status: "duplicate", existingId: "existing1" });
  });

  it("2.3c writes an attach-pdf item's PDF into the existing paper only", async () => {
    const source = item("a", { attachments: [pdfAttachment("a.pdf")] });
    const { h, deps } = await withExistingPaper({ "a.pdf": pdfBytes("x") });
    const before = new Map(h.fs.files);

    await applyMigration(h.ctx, library([source]), planOf([planned(source, { state: "attach-pdf", heldPaperId: "existing1", pdfPath: "a.pdf" })]), deps);

    const changed = [...h.fs.files.keys()].filter((file) => !before.has(file) || before.get(file) !== h.fs.files.get(file));
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every((file) => file.startsWith(`${PAPERS}/existing1/`))).toBe(true);
    expect(await h.fs.readFile(`${PAPERS}/existing2/paper.pdf`)).toEqual(pdfBytes());
    expect([...h.fs.files.keys()].some((file) => file.startsWith(`${PAPERS}/${ROOT}/`))).toBe(false);
  });

  it("2.3c adds a paper without PDF and a problem line when the PDF is missing from the source", async () => {
    const source = item("a", { attachments: [pdfAttachment("files/9/missing.pdf")] });
    const { h, deps } = setup();

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    const outcome = added(result.outcomes[0]);
    expect(outcome.record.hasPdf).toBe(false);
    expect(await h.fs.exists(`${outcome.record.path}/paper.pdf`)).toBe(false);
    expect(result.problems.some((line) => line.includes("PDF not found: files/9/missing.pdf"))).toBe(true);
  });

  it("2.3c treats a PDF attachment whose bytes are not a PDF as missing", async () => {
    const source = item("a", { attachments: [pdfAttachment("files/9/fake.pdf")] });
    const { h, deps } = setup({ "files/9/fake.pdf": text("<html>not a pdf</html>") });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    expect(added(result.outcomes[0]).record.hasPdf).toBe(false);
    expect(result.problems.some((line) => line.includes("PDF not found: files/9/fake.pdf"))).toBe(true);
  });

  it("2.3c skips a problem item without writing a paper", async () => {
    const source = item("a", { fields: { title: "", authors: [] } });
    const { h, deps } = setup();
    const writes = h.fs.writes;

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source, { state: "problem", problem: "No title" })]), deps);

    expect(result.outcomes).toHaveLength(1);
    expect(result.outcomes[0]!.status).toBe("skipped");
    expect(h.fs.writes).toBe(writes);
  });
});

describe("applyMigration annotations", () => {
  const annotation = (id: string, path: string, over: Partial<MigrationAnnotation> = {}): MigrationAnnotation =>
    ({ id, kind: "highlight", attachmentPath: path, pageIndex: 0, rects: [[10, 10, 100, 20]], text: `text ${id}`, ...over });

  const CONVERTED: ConvertedAnnotations = {
    highlights: [
      { pageNumber: 1, content: "first highlight", color: "yellow", position: { x: 0.1, y: 0.1, width: 0.4, height: 0.05 }, createdAt: "2021-01-01T00:00:00.000Z", updatedAt: "2021-01-02T00:00:00.000Z", comment: "my comment" },
      { pageNumber: 2, content: "second highlight", color: "green", createdAt: "2021-02-01T00:00:00.000Z", updatedAt: "2021-02-01T00:00:00.000Z" },
    ],
    items: [{ anchor: "p3 point 0.2 0.3", body: "a sticky note", created: "2021-03-03T00:00:00.000Z" }],
    skipped: 2,
  };

  function withAnnotations(key: string, path = "files/1/a.pdf") {
    return item(key, {
      attachments: [pdfAttachment(path)],
      annotations: [annotation("z1", path), annotation("z2", path, { kind: "note" }), annotation("other", "files/1/other.pdf")],
    });
  }

  it("2.3d calls convertAnnotations with the annotations of the PDF and its bytes", async () => {
    const pdf = pdfBytes("annotated");
    const source = withAnnotations("a");
    const calls: Array<{ ids: string[]; pdf: Uint8Array }> = [];
    const { h, deps } = setup({ "files/1/a.pdf": pdf }, {
      convertAnnotations: async (annotations, bytes) => { calls.push({ ids: annotations.map((a) => a.id), pdf: bytes }); return CONVERTED; },
    });

    await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.ids).toEqual(["z1", "z2"]);
    expect(calls[0]!.pdf).toEqual(pdf);
  });

  it("2.3d writes the converted highlights with one sidecar call per paper", async () => {
    const source = withAnnotations("a");
    const { h, deps, imports } = setup({ "files/1/a.pdf": pdfBytes() }, { convertAnnotations: async () => CONVERTED });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    expect(imports).toHaveLength(1);
    expect(imports[0]!.paperId).toBe(added(result.outcomes[0]).record.id);
    expect(imports[0]!.entries).toEqual([
      expect.objectContaining({ pageNumber: 1, content: "first highlight", color: "yellow", createdAt: "2021-01-01T00:00:00.000Z", updatedAt: "2021-01-02T00:00:00.000Z" }),
      expect.objectContaining({ pageNumber: 2, content: "second highlight", color: "green", createdAt: "2021-02-01T00:00:00.000Z" }),
    ]);
  });

  it("2.3d calls the sidecar once per paper for several papers", async () => {
    const a = withAnnotations("a", "files/1/a.pdf");
    const b = withAnnotations("b", "files/2/b.pdf");
    const { h, deps, imports } = setup({ "files/1/a.pdf": pdfBytes("a"), "files/2/b.pdf": pdfBytes("b") }, { convertAnnotations: async () => CONVERTED });

    const result = await applyMigration(h.ctx, library([a, b]), planOf([planned(a), planned(b)]), deps);

    expect(imports.map((call) => call.paperId)).toEqual(result.outcomes.map((outcome) => added(outcome).record.id));
  });

  it("2.3d turns a highlight's comment into a notes.qmd item anchored hl:<returned id>", async () => {
    const source = withAnnotations("a");
    const { h, deps } = setup({ "files/1/a.pdf": pdfBytes() }, { convertAnnotations: async () => CONVERTED });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    const items = await noteItems(h, added(result.outcomes[0]).record.path);
    const commented = items.filter((i) => i.anchor.kind === "highlight");
    expect(commented).toHaveLength(1);
    expect(commented[0]!.anchor).toEqual({ kind: "highlight", annotationId: "ann-1" });
    expect(commented[0]!.body).toContain("my comment");
  });

  it("2.3d adds the converted notes.qmd items with their anchors and created dates", async () => {
    const source = withAnnotations("a");
    const { h, deps } = setup({ "files/1/a.pdf": pdfBytes() }, { convertAnnotations: async () => CONVERTED });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    const items = await noteItems(h, added(result.outcomes[0]).record.path);
    const sticky = items.find((i) => i.anchor.kind === "point");
    expect(sticky?.anchor).toEqual({ kind: "point", page: 3, x: 0.2, y: 0.3 });
    expect(sticky?.body).toContain("a sticky note");
    expect(sticky?.created).toBe("2021-03-03T00:00:00.000Z");
  });

  it("2.3d keeps the item's own notes next to the annotation items", async () => {
    const source = { ...withAnnotations("a"), notes: [{ format: "markdown" as const, text: "my own note" }] };
    const { h, deps } = setup({ "files/1/a.pdf": pdfBytes() }, { convertAnnotations: async () => CONVERTED });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    const items = await noteItems(h, added(result.outcomes[0]).record.path);
    expect(items.some((i) => i.body.includes("my own note"))).toBe(true);
    expect(items.some((i) => i.anchor.kind === "highlight")).toBe(true);
    expect(items.some((i) => i.anchor.kind === "point")).toBe(true);
  });

  it("2.3d writes notes.qmd at most twice for a paper with notes and highlight comments", async () => {
    const source = { ...withAnnotations("a"), notes: [{ format: "markdown" as const, text: "my own note" }] };
    const { h, deps } = setup({ "files/1/a.pdf": pdfBytes() }, { convertAnnotations: async () => CONVERTED });
    const original = h.fs.writeFile.bind(h.fs);
    let notesWrites = 0;
    h.fs.writeFile = async (file, content) => { if (file.endsWith("/notes.qmd")) { notesWrites += 1; } await original(file, content); };

    await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    expect(notesWrites).toBeGreaterThanOrEqual(1);
    expect(notesWrites).toBeLessThanOrEqual(2);
  });

  it("2.3d adds the skipped count of the conversion to skippedAnnotations", async () => {
    const a = withAnnotations("a", "files/1/a.pdf");
    const b = withAnnotations("b", "files/2/b.pdf");
    const { h, deps } = setup({ "files/1/a.pdf": pdfBytes("a"), "files/2/b.pdf": pdfBytes("b") }, { convertAnnotations: async () => CONVERTED });

    const result = await applyMigration(h.ctx, library([a, b]), planOf([planned(a), planned(b)]), deps);

    expect(result.skippedAnnotations).toBe(4);
  });

  it("2.3d counts the annotations as skipped and writes none without convertAnnotations", async () => {
    const source = item("a", { attachments: [pdfAttachment("a.pdf")], annotations: [annotation("z1", "a.pdf"), annotation("z2", "a.pdf")] });
    const { h, deps, imports } = setup({ "a.pdf": pdfBytes() });

    const result = await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    expect(result.skippedAnnotations).toBe(2);
    expect(imports).toHaveLength(0);
  });

  it("2.3d does not convert annotations of a paper without a PDF", async () => {
    const source = item("a", { attachments: [pdfAttachment("files/missing.pdf")], annotations: [annotation("z1", "files/missing.pdf")] });
    let converted = 0;
    const { h, deps, imports } = setup({}, { convertAnnotations: async () => { converted += 1; return CONVERTED; } });

    await applyMigration(h.ctx, library([source]), planOf([planned(source)]), deps);

    expect(converted).toBe(0);
    expect(imports).toHaveLength(0);
  });
});

describe("applyMigration progress, cancel and outcomes", () => {
  const three = () => [item("a"), item("b"), item("c")];

  it("2.3e reports progress before each item with the total and the title", async () => {
    const items = three();
    const calls: Array<[number, number, string]> = [];
    const { h, deps } = setup({}, { onProgress: (done, total, title) => { calls.push([done, total, title]); } });

    await applyMigration(h.ctx, library(items), planOf(items.map((i) => planned(i))), deps);

    expect(calls).toHaveLength(3);
    expect(calls.map((call) => call[2])).toEqual(["Title a", "Title b", "Title c"]);
    expect(calls.every((call) => call[1] === 3)).toBe(true);
    const done = calls.map((call) => call[0]);
    expect(done).toEqual([...done].sort((x, y) => x - y));
    expect(new Set(done).size).toBe(3);
    expect(done.every((value) => Number.isInteger(value) && value >= 0 && value <= 3)).toBe(true);
  });

  it("2.3e stops after the first item when the signal aborts during it", async () => {
    const items = [item("a", { attachments: [pdfAttachment("a.pdf")] }), item("b"), item("c")];
    const controller = new AbortController();
    const { h, deps } = setup({ "a.pdf": pdfBytes() }, { signal: controller.signal }, (path) => { if (path === "a.pdf") { controller.abort(); } });

    const result = await applyMigration(h.ctx, library(items), planOf(items.map((i) => planned(i))), deps);

    expect(result.cancelled).toBe(true);
    expect(result.outcomes).toHaveLength(1);
    expect(result.outcomes[0]!.status).toBe("added");
    expect(await h.fs.exists(`${PAPERS}/${ROOT}/smith2020b`)).toBe(false);
    expect(await h.fs.exists(`${PAPERS}/${ROOT}/smith2020c`)).toBe(false);
  });

  it("2.3e processes nothing when the signal is already aborted", async () => {
    const items = three();
    const controller = new AbortController();
    controller.abort();
    const calls: string[] = [];
    const { h, deps } = setup({}, { signal: controller.signal, onProgress: (_d, _t, title) => { calls.push(title); } });

    const result = await applyMigration(h.ctx, library(items), planOf(items.map((i) => planned(i))), deps);

    expect(result.cancelled).toBe(true);
    expect(result.outcomes).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("2.3e reports cancelled false when the run completes", async () => {
    const items = three();
    const { h, deps } = setup({}, { signal: new AbortController().signal });

    const result = await applyMigration(h.ctx, library(items), planOf(items.map((i) => planned(i))), deps);

    expect(result.cancelled).toBe(false);
    expect(result.outcomes).toHaveLength(3);
  });

  it("2.3e gives outcomes that countImportOutcomes words as added, already in the library and skipped", async () => {
    const newItem = item("a");
    const heldItem = item("b");
    const bad = item("c");
    const { h, deps } = setup();
    await h.seedPaper(`${PAPERS}/existing2`, { title: "Other", citekey: "existing2" });

    const result = await applyMigration(h.ctx, library([newItem, heldItem, bad]), planOf([
      planned(newItem), planned(heldItem, { state: "held", heldPaperId: "existing2" }), planned(bad, { state: "problem", problem: "No title" }),
    ]), deps);

    expect(result.outcomes.map((outcome) => outcome.status)).toEqual(["added", "duplicate", "skipped"]);
    expect(countImportOutcomes(result.outcomes).text).toBe("1 added, 1 already in the library, 1 skipped");
  });

  it("2.3e reports a failing item as failed and goes on with the next", async () => {
    const items = [item("a", { attachments: [pdfAttachment("a.pdf")] }), item("b")];
    const run = setup({ "a.pdf": pdfBytes() }, {}, (path) => { if (path === "a.pdf") { run.h.fs.failWrites = new Error("disk full"); } });
    run.deps.onProgress = (_done, _total, title) => { if (title === "Title b") { run.h.fs.failWrites = undefined; } };

    const result = await applyMigration(run.h.ctx, library(items), planOf(items.map((i) => planned(i))), run.deps);

    expect(result.outcomes).toHaveLength(2);
    expect(result.outcomes[0]).toMatchObject({ status: "failed" });
    expect((result.outcomes[0] as { error: string }).error).toContain("disk full");
    expect(result.outcomes[1]!.status).toBe("added");
    expect(result.cancelled).toBe(false);
  });
});
