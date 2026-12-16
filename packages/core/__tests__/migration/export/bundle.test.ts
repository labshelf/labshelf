/** Verifies buildExportBundle: zip name and entries, PDF copies (optionally embedded through an injected embed), notes and highlights Markdown, README.txt, progress, cancellation, and the A6 round trip through the session-1 and session-3 readers. */
import { strFromU8, strToU8, unzipSync } from "fflate";

import type { Annotation } from "../../../src/model/index";
import { readBibtexLibrary } from "../../../src/migration/bibtex/bibtexReader";
import { readCslLibrary } from "../../../src/migration/formats/cslReader";
import { readRisLibrary } from "../../../src/migration/formats/risReader";
import type { MigrationCollection, MigrationItem, MigrationLibrary } from "../../../src/migration/model";
import { readZoteroRdfLibrary } from "../../../src/migration/zotero/rdfReader";
import { buildExportBundle } from "../../../src/migration/export/bundle";
import { deriveBundleNames } from "../../../src/migration/export/bundleNames";
import { writeBibtexLibrary } from "../../../src/migration/export/bibtexWriter";
import { writeCslLibrary } from "../../../src/migration/export/cslWriter";
import type { ExportPaper } from "../../../src/migration/export/collectLibrary";
import { formatNotesMarkdown, deriveHighlightComments } from "../../../src/migration/export/notesMarkdown";
import { writeRisLibrary } from "../../../src/migration/export/risWriter";
import { writeZoteroRdfLibrary } from "../../../src/migration/export/rdfWriter";
import { formatAnnotationsMarkdown } from "../../../src/reader/protocol/readerPrefs";

type BuildInput = Parameters<typeof buildExportBundle>[0];

const DATE = new Date(2026, 2, 5, 12, 30);

const qmdItem = (n: number, anchor: string, body: string): string =>
  `::: {#n-01JB2QN${String(n).padStart(19, "0")} .labshelf-item anchor="${anchor}" author="Ana" created="2026-10-01T00:00:00.000Z"}\n${body}\n:::\n`;

const highlight = (id: string, paperId: string, extra: Partial<Annotation> = {}): Annotation => ({
  id, paperId, type: "highlight", pageNumber: 1, content: "quoted text", color: "yellow", position: { x: 0.1, y: 0.1, width: 0.5, height: 0.05 },
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", ...extra,
});

const pdfOf = (label: string): Uint8Array => strToU8(`%PDF-1.4\n${`${label} filler content for compression `.repeat(40)}\n%%EOF\n`);

interface Spec { key: string; title: string; authors?: string[]; year?: number; folder?: string; withPdf?: boolean; notesQmd?: string; annotations?: Annotation[]; tags?: string[]; collectionKeys?: string[] }

/** One ExportPaper whose bundlePath is the rule of deriveBundleNames for it alone. */
function makePaper(spec: Spec, bundlePath?: string): ExportPaper {
  const folder = spec.folder ?? "";
  const authors = spec.authors ?? ["Jane Smith"];
  const base = bundlePath ?? deriveBundleNames([{ paperId: spec.key, folder, authors, year: spec.year ?? 2020, title: spec.title }]).get(spec.key)!;
  const item: MigrationItem = {
    key: spec.key, citeKey: spec.key, entryType: "article",
    fields: { title: spec.title, authors, year: spec.year ?? 2020, venue: "Journal of Tests" },
    tags: spec.tags ?? [], keywords: [], collectionKeys: spec.collectionKeys ?? (folder ? [folder] : []), notes: [],
    attachments: spec.withPdf === false ? [] : [{ sourcePath: `${base}.pdf`, mime: "application/pdf", title: "Full Text PDF" }],
    annotations: [],
  };
  return { item, paperId: spec.key, folder, bundlePath: base, pdfPath: spec.withPdf === false ? undefined : `/library/${spec.key}/paper.pdf`, notesQmd: spec.notesQmd ?? "", annotations: spec.annotations ?? [] };
}

const libraryOf = (papers: ExportPaper[], collections: MigrationCollection[] = []): MigrationLibrary => ({
  source: { kind: "bibtex", name: "LabShelf" }, collections, items: papers.map((paper) => paper.item), problems: [],
});

function input(papers: ExportPaper[], extra: Partial<BuildInput> = {}, collections: MigrationCollection[] = []): BuildInput {
  return { library: libraryOf(papers, collections), papers, readPdf: async (paperId) => pdfOf(paperId), readFile: async () => undefined, date: DATE, ...extra };
}

async function entriesOf(options: BuildInput): Promise<Record<string, Uint8Array>> {
  const { bytes } = await buildExportBundle(options);
  return unzipSync(bytes);
}

const text = (entries: Record<string, Uint8Array>, path: string): string => strFromU8(entries[path]!);

describe("buildExportBundle name and library files", () => {
  it("5.2b names the zip 'LabShelf library <YYYY-MM-DD>.zip' from the local date", async () => {
    expect((await buildExportBundle(input([], { date: new Date(2026, 2, 5, 12, 30) }))).name).toBe("LabShelf library 2026-03-05.zip");
  });

  it("5.2b zero-pads month and day and uses the local date near midnight", async () => {
    expect((await buildExportBundle(input([], { date: new Date(2027, 0, 2, 23, 59, 59) }))).name).toBe("LabShelf library 2027-01-02.zip");
    expect((await buildExportBundle(input([], { date: new Date(2027, 11, 31, 0, 0, 1) }))).name).toBe("LabShelf library 2027-12-31.zip");
  });

  it("5.2b returns the bytes of a readable zip", async () => {
    const { bytes } = await buildExportBundle(input([makePaper({ key: "smith2020", title: "Deep learning" })]));
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(Object.keys(unzipSync(bytes)).length).toBeGreaterThan(0);
  });

  it("5.2b writes library.rdf, library.bib, library.ris and library.json from the 5.1 writers", async () => {
    const papers = [makePaper({ key: "smith2020", title: "Deep learning", tags: ["ml"] }), makePaper({ key: "doe2019", title: "Other work", authors: ["Ann Doe"], year: 2019 })];
    const options = input(papers);
    const entries = await entriesOf(options);
    expect(text(entries, "library.rdf")).toBe(writeZoteroRdfLibrary(options.library));
    expect(text(entries, "library.bib")).toBe(writeBibtexLibrary(options.library));
    expect(text(entries, "library.ris")).toBe(writeRisLibrary(options.library));
    expect(text(entries, "library.json")).toBe(writeCslLibrary(options.library));
  });

  it("5.2b writes the four library files and README.txt even for an empty library", async () => {
    const entries = await entriesOf(input([]));
    expect(Object.keys(entries).sort()).toEqual(["README.txt", "library.bib", "library.json", "library.ris", "library.rdf"].sort());
  });
});

describe("buildExportBundle papers", () => {
  it("5.2b holds exactly the library files, README.txt, the PDF and both Markdown files of one paper", async () => {
    const qmd = qmdItem(1, "p1 point 0.2 0.3", "A note");
    const paper = makePaper({ key: "smith2020", title: "Deep learning", folder: "Thesis", notesQmd: qmd, annotations: [highlight("a1", "smith2020")] });
    const entries = await entriesOf(input([paper]));
    expect(Object.keys(entries).sort()).toEqual([
      "README.txt", "library.bib", "library.json", "library.ris", "library.rdf",
      "files/Thesis/Smith 2020 - Deep learning.pdf", "files/Thesis/Smith 2020 - Deep learning.md", "files/Thesis/Smith 2020 - Deep learning - highlights.md",
    ].sort());
  });

  it("5.2b puts a paper at the library root directly under files/", async () => {
    const entries = await entriesOf(input([makePaper({ key: "smith2020", title: "Deep learning" })]));
    expect(entries["files/Smith 2020 - Deep learning.pdf"]).toBeDefined();
  });

  it("5.2b writes the PDF bytes as read when no embed is given, annotations or not", async () => {
    const original = pdfOf("smith2020");
    const paper = makePaper({ key: "smith2020", title: "Deep learning", annotations: [highlight("a1", "smith2020")] });
    const entries = await entriesOf(input([paper], { readPdf: async () => original }));
    expect(Array.from(entries["files/Smith 2020 - Deep learning.pdf"]!)).toEqual(Array.from(original));
  });

  it("5.2b reads each PDF by its paper id", async () => {
    const requested: string[] = [];
    const papers = [makePaper({ key: "a", title: "One" }), makePaper({ key: "b", title: "Two", authors: ["Bob Roe"] })];
    const entries = await entriesOf(input(papers, { readPdf: async (id) => { requested.push(id); return pdfOf(id); } }));
    expect(requested.sort()).toEqual(["a", "b"]);
    expect(Array.from(entries[`${papers[0]!.bundlePath}.pdf`]!)).toEqual(Array.from(pdfOf("a")));
    expect(Array.from(entries[`${papers[1]!.bundlePath}.pdf`]!)).toEqual(Array.from(pdfOf("b")));
  });

  it("5.2b stores PDFs uncompressed (zip method 0)", async () => {
    const paper = makePaper({ key: "smith2020", title: "Deep learning" });
    const { bytes } = await buildExportBundle(input([paper]));
    const name = strToU8(`${paper.bundlePath}.pdf`);
    let header = -1;
    for (let i = 0; i + 30 + name.length <= bytes.length && header < 0; i++) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) {
        const nameLength = bytes[i + 26]! | (bytes[i + 27]! << 8);
        if (nameLength === name.length && name.every((byte, k) => bytes[i + 30 + k] === byte)) { header = i; }
      }
    }
    expect(header).toBeGreaterThanOrEqual(0);
    expect(bytes[header + 8]! | (bytes[header + 9]! << 8)).toBe(0);
  });

  it("5.2b writes <base>.md with the notes Markdown when notes exist", async () => {
    const qmd = qmdItem(1, "p4 point 0.2 0.3", "A note") + qmdItem(2, "hl:a1", "On a highlight");
    const paper = makePaper({ key: "smith2020", title: "Deep learning", notesQmd: qmd });
    const entries = await entriesOf(input([paper]));
    expect(text(entries, `${paper.bundlePath}.md`)).toBe(formatNotesMarkdown(qmd, "Deep learning"));
    expect(text(entries, `${paper.bundlePath}.md`)).toContain("## Note 1 — page 4");
  });

  it("5.2b writes no <base>.md when the notes are empty", async () => {
    const paper = makePaper({ key: "smith2020", title: "Deep learning", notesQmd: "" });
    const entries = await entriesOf(input([paper]));
    expect(entries[`${paper.bundlePath}.md`]).toBeUndefined();
  });

  it("5.2b writes no <base>.md when every note is blank", async () => {
    const paper = makePaper({ key: "smith2020", title: "Deep learning", notesQmd: qmdItem(1, "", "  ") });
    const entries = await entriesOf(input([paper]));
    expect(entries[`${paper.bundlePath}.md`]).toBeUndefined();
  });

  it("5.2b writes '<base> - highlights.md' with formatAnnotationsMarkdown when annotations exist", async () => {
    const annotations = [highlight("a1", "smith2020", { pageNumber: 2, content: "first quote" }), highlight("a2", "smith2020", { color: "red", content: "second quote" })];
    const paper = makePaper({ key: "smith2020", title: "Deep learning", annotations });
    const entries = await entriesOf(input([paper]));
    expect(text(entries, `${paper.bundlePath} - highlights.md`)).toBe(
      formatAnnotationsMarkdown({ citeKey: "smith2020", title: "Deep learning", authors: ["Jane Smith"], year: 2020 }, annotations),
    );
  });

  it("5.2b writes no highlights file when there are no annotations", async () => {
    const paper = makePaper({ key: "smith2020", title: "Deep learning" });
    const entries = await entriesOf(input([paper]));
    expect(entries[`${paper.bundlePath} - highlights.md`]).toBeUndefined();
  });

  it("5.2b gives a paper without PDF its Markdown files and no .pdf entry", async () => {
    const paper = makePaper({ key: "smith2020", title: "Deep learning", folder: "Thesis", withPdf: false, notesQmd: qmdItem(1, "", "A note"), annotations: [highlight("a1", "smith2020")] });
    const read = jest.fn(async () => pdfOf("x"));
    const entries = await entriesOf(input([paper], { readPdf: read }));
    expect(entries["files/Thesis/Smith 2020 - Deep learning.md"]).toBeDefined();
    expect(entries["files/Thesis/Smith 2020 - Deep learning - highlights.md"]).toBeDefined();
    expect(Object.keys(entries).filter((path) => path.endsWith(".pdf"))).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("5.2b writes no .pdf entry when readPdf has no bytes, and still writes the other files", async () => {
    const paper = makePaper({ key: "smith2020", title: "Deep learning", notesQmd: qmdItem(1, "", "A note") });
    const entries = await entriesOf(input([paper], { readPdf: async () => undefined }));
    expect(entries[`${paper.bundlePath}.pdf`]).toBeUndefined();
    expect(entries[`${paper.bundlePath}.md`]).toBeDefined();
  });

  it("5.2b writes the files of the papers it is given and of no other item", async () => {
    const kept = makePaper({ key: "kept", title: "Kept paper" });
    const other = makePaper({ key: "other", title: "Other paper", authors: ["Tim Roe"], notesQmd: qmdItem(1, "", "n"), annotations: [highlight("a1", "other")] });
    const options = input([kept]);
    options.library = libraryOf([kept, other]);
    const entries = await entriesOf(options);
    expect(Object.keys(entries).filter((path) => path.startsWith("files/"))).toEqual([`${kept.bundlePath}.pdf`]);
  });

  it("5.2b keeps non-ASCII file names and text intact", async () => {
    const paper = makePaper({ key: "muller2020", title: "Über die Zukunft", authors: ["Hans Müller"], notesQmd: qmdItem(1, "", "Café — 日本") });
    const entries = await entriesOf(input([paper]));
    expect(paper.bundlePath).toContain("Müller");
    expect(text(entries, `${paper.bundlePath}.md`)).toContain("Café — 日本");
  });

  it("5.2b has every attachment path of the library files in the zip", async () => {
    const papers = [makePaper({ key: "a", title: "One", folder: "X" }), makePaper({ key: "b", title: "Two", authors: ["Bob Roe"], folder: "X/Y" }), makePaper({ key: "c", title: "Three", authors: ["Cy Poe"] })];
    const options = input(papers);
    const entries = await entriesOf(options);
    const attachments = options.library.items.flatMap((item) => item.attachments.map((attachment) => attachment.sourcePath));
    expect(attachments.length).toBe(3);
    for (const path of attachments) { expect(entries[path]).toBeDefined(); }
  });
});

describe("buildExportBundle embedding", () => {
  const original = pdfOf("smith2020");
  const embedded = strToU8("%PDF-1.4 embedded copy");

  it("5.2b writes the embedded copy when embed is given and the paper has a highlight", async () => {
    const paper = makePaper({ key: "smith2020", title: "Deep learning", annotations: [highlight("a1", "smith2020")] });
    const embed = jest.fn(async () => embedded);
    const entries = await entriesOf(input([paper], { readPdf: async () => original, embed }));
    expect(Array.from(entries[`${paper.bundlePath}.pdf`]!)).toEqual(Array.from(embedded));
  });

  it("5.2b calls embed with the PDF bytes, the paper's annotations and the highlight comments", async () => {
    const qmd = qmdItem(1, "hl:a1", "My comment") + qmdItem(2, "", "Plain note");
    const annotations = [highlight("a1", "smith2020"), highlight("a2", "smith2020")];
    const paper = makePaper({ key: "smith2020", title: "Deep learning", notesQmd: qmd, annotations });
    const embed = jest.fn(async (_pdf: Uint8Array, _annotations: readonly Annotation[], _comments: ReadonlyMap<string, string>) => embedded);
    await buildExportBundle(input([paper], { readPdf: async () => original, embed }));
    expect(embed).toHaveBeenCalledTimes(1);
    const [pdf, passed, comments] = embed.mock.calls[0]!;
    expect(Array.from(pdf)).toEqual(Array.from(original));
    expect(passed).toEqual(annotations);
    expect(Array.from(comments.entries())).toEqual(Array.from(deriveHighlightComments(qmd).entries()));
    expect(comments.get("a1")).toBe("My comment");
  });

  it("5.2b does not call embed for a paper without annotations", async () => {
    const paper = makePaper({ key: "smith2020", title: "Deep learning" });
    const embed = jest.fn(async () => embedded);
    const entries = await entriesOf(input([paper], { readPdf: async () => original, embed }));
    expect(embed).not.toHaveBeenCalled();
    expect(Array.from(entries[`${paper.bundlePath}.pdf`]!)).toEqual(Array.from(original));
  });

  it("5.2b does not call embed for a paper whose annotations hold no highlight", async () => {
    const paper = makePaper({ key: "smith2020", title: "Deep learning", annotations: [{ ...highlight("a1", "smith2020"), type: "comment" }] });
    const embed = jest.fn(async () => embedded);
    const entries = await entriesOf(input([paper], { readPdf: async () => original, embed }));
    expect(embed).not.toHaveBeenCalled();
    expect(Array.from(entries[`${paper.bundlePath}.pdf`]!)).toEqual(Array.from(original));
  });

  it("5.2b does not call embed for a paper without PDF", async () => {
    const paper = makePaper({ key: "smith2020", title: "Deep learning", withPdf: false, annotations: [highlight("a1", "smith2020")] });
    const embed = jest.fn(async () => embedded);
    await entriesOf(input([paper], { embed }));
    expect(embed).not.toHaveBeenCalled();
  });

  it("5.2b writes the bytes as read, and still finishes, when embed throws", async () => {
    const papers = [makePaper({ key: "a", title: "One", annotations: [highlight("a1", "a")] }), makePaper({ key: "b", title: "Two", authors: ["Bob Roe"], annotations: [highlight("b1", "b")] })];
    let calls = 0;
    const embed = jest.fn(async () => { calls += 1; if (calls === 1) { throw new Error("cannot embed"); } return embedded; });
    const entries = await entriesOf(input(papers, { readPdf: async (id) => pdfOf(id), embed }));
    expect(Array.from(entries[`${papers[0]!.bundlePath}.pdf`]!)).toEqual(Array.from(pdfOf("a")));
    expect(Array.from(entries[`${papers[1]!.bundlePath}.pdf`]!)).toEqual(Array.from(embedded));
  });

  it("5.2b leaves the bytes the library handed over unchanged", async () => {
    const bytes = pdfOf("smith2020");
    const snapshot = Array.from(bytes);
    const paper = makePaper({ key: "smith2020", title: "Deep learning", annotations: [highlight("a1", "smith2020")] });
    const withEmbed = await buildExportBundle(input([paper], { readPdf: async () => bytes, embed: async () => embedded }));
    expect(Array.from(bytes)).toEqual(snapshot);
    const without = await buildExportBundle(input([paper], { readPdf: async () => bytes }));
    expect(Array.from(bytes)).toEqual(snapshot);
    expect(withEmbed.bytes.length).toBeGreaterThan(0);
    expect(without.bytes.length).toBeGreaterThan(0);
  });

  it("5.2b only reads from the library: the build needs nothing but readPdf", async () => {
    const reads: string[] = [];
    const paper = makePaper({ key: "smith2020", title: "Deep learning" });
    await buildExportBundle({ library: libraryOf([paper]), papers: [paper], readPdf: async (id) => { reads.push(id); return pdfOf(id); }, date: DATE });
    expect(reads).toEqual(["smith2020"]);
  });
});

describe("buildExportBundle README.txt", () => {
  async function readme(): Promise<string> {
    return text(await entriesOf(input([makePaper({ key: "smith2020", title: "Deep learning" })])), "README.txt");
  }

  it("5.2b has Zotero, Mendeley and Paperpile headings on their own lines, in that order", async () => {
    const lines = (await readme()).split(/\r?\n/);
    const at = ["Zotero", "Mendeley", "Paperpile"].map((heading) => lines.indexOf(heading));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("5.2b ends with a newline", async () => {
    expect((await readme()).endsWith("\n")).toBe(true);
  });

  it("5.2b tells how to import into Zotero", async () => {
    const body = await readme();
    expect(body).toContain("library.rdf");
    expect(body).toContain("Place imported collections and items into new collection");
    expect(body).toContain("Import Annotations");
  });

  it("5.2b tells Mendeley and Paperpile users which file to import", async () => {
    const body = await readme();
    const mendeley = body.slice(body.indexOf("\nMendeley"), body.indexOf("\nPaperpile"));
    expect(mendeley).toContain("library.bib");
    expect(mendeley).toContain("library.ris");
    expect(body.slice(body.indexOf("\nPaperpile"))).toContain("library.bib");
    expect(body).toContain("files/");
  });
});

describe("buildExportBundle progress and cancel", () => {
  const three = (): ExportPaper[] => [makePaper({ key: "a", title: "One" }), makePaper({ key: "b", title: "Two", authors: ["Bob Roe"] }), makePaper({ key: "c", title: "Three", authors: ["Cy Poe"] })];

  it("5.2b reports progress from 0 to total, one step per paper", async () => {
    const calls: Array<[number, number]> = [];
    await buildExportBundle(input(three(), { onProgress: (done, total) => { calls.push([done, total]); } }));
    expect(calls).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
  });

  it("5.2b reports progress before a paper is read", async () => {
    const events: string[] = [];
    await buildExportBundle(input(three(), { onProgress: (done) => { events.push(`p${done}`); }, readPdf: async (id) => { events.push(`r${id}`); return pdfOf(id); } }));
    expect(events).toEqual(["p0", "ra", "p1", "rb", "p2", "rc", "p3"]);
  });

  it("5.2b reports 0 of 0 then finishes for no papers", async () => {
    const calls: Array<[number, number]> = [];
    await buildExportBundle(input([], { onProgress: (done, total) => { calls.push([done, total]); } }));
    expect(calls).toEqual([[0, 0]]);
  });

  it("5.2b works without onProgress and without signal", async () => {
    await expect(buildExportBundle(input(three()))).resolves.toBeDefined();
  });

  it("5.2b rejects with signal.reason and reads nothing when already aborted", async () => {
    const controller = new AbortController();
    const reason = new Error("stop now");
    controller.abort(reason);
    const read = jest.fn(async () => pdfOf("x"));
    await expect(buildExportBundle(input(three(), { signal: controller.signal, readPdf: read }))).rejects.toBe(reason);
    expect(read).not.toHaveBeenCalled();
  });

  it("5.2b rejects with signal.reason when aborted midway and reads no further paper", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled");
    const read = jest.fn(async (id: string) => { if (id === "a") { controller.abort(reason); } return pdfOf(id); });
    await expect(buildExportBundle(input(three(), { signal: controller.signal, readPdf: read }))).rejects.toBe(reason);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("5.2b does not report the final step of a cancelled export", async () => {
    const controller = new AbortController();
    const calls: Array<[number, number]> = [];
    const read = jest.fn(async (id: string) => { if (id === "b") { controller.abort(new Error("x")); } return pdfOf(id); });
    await expect(buildExportBundle(input(three(), { signal: controller.signal, readPdf: read, onProgress: (done, total) => { calls.push([done, total]); } }))).rejects.toBeDefined();
    expect(calls).not.toContainEqual([3, 3]);
  });
});

describe("buildExportBundle round trip (A6)", () => {
  const collections: MigrationCollection[] = [{ key: "Thesis", name: "Thesis", children: [{ key: "Thesis/Chapter 1", name: "Chapter 1", children: [] }] }];

  async function exported() {
    const a = makePaper({ key: "smith2020", title: "Deep learning for tests", authors: ["Jane Smith", "Ann Lee"], year: 2020, folder: "Thesis/Chapter 1", tags: ["ml", "testing"], collectionKeys: ["Thesis/Chapter 1"], notesQmd: qmdItem(1, "", "A remembered insight") });
    const b = makePaper({ key: "doe2019", title: "Another study", authors: ["Ann Doe"], year: 2019, folder: "", tags: ["biology"], collectionKeys: [] });
    a.item.notes = [{ format: "markdown", text: "A remembered insight" }];
    const options = input([a, b], {}, collections);
    const entries = await entriesOf(options);
    return { a, b, options, entries };
  }

  const summary = (items: MigrationItem[]) => items.map((item) => ({ title: item.fields.title, authors: item.fields.authors, year: item.fields.year })).sort((x, y) => x.title.localeCompare(y.title));
  const wanted = [
    { title: "Another study", authors: ["Ann Doe"], year: 2019 },
    { title: "Deep learning for tests", authors: ["Jane Smith", "Ann Lee"], year: 2020 },
  ];
  const tagsOf = (library: MigrationLibrary, title: string): string[] => {
    const item = library.items.find((candidate) => candidate.fields.title === title)!;
    return [...item.tags, ...item.keywords].map((tag) => tag.toLowerCase()).sort();
  };

  it("5.2b A6 library.bib reads back the same titles, authors, years, tags and folder", async () => {
    const { entries } = await exported();
    const library = readBibtexLibrary(text(entries, "library.bib"), { name: "export" });
    expect(summary(library.items)).toEqual(wanted);
    expect(tagsOf(library, "Deep learning for tests")).toEqual(["ml", "testing"]);
    expect(tagsOf(library, "Another study")).toEqual(["biology"]);
    const deep = library.items.find((item) => item.fields.title === "Deep learning for tests")!;
    expect(deep.collectionKeys).toEqual(["Thesis/Chapter 1"]);
    expect(library.collections[0]?.name).toBe("Thesis");
    expect(library.collections[0]?.children[0]?.name).toBe("Chapter 1");
    expect(library.items.find((item) => item.fields.title === "Another study")!.collectionKeys).toEqual([]);
  });

  it("5.2b A6 library.bib file fields name the PDFs inside the zip", async () => {
    const { entries, a } = await exported();
    const library = readBibtexLibrary(text(entries, "library.bib"), { name: "export" });
    const deep = library.items.find((item) => item.fields.title === "Deep learning for tests")!;
    expect(deep.attachments.map((attachment) => attachment.sourcePath)).toEqual([`${a.bundlePath}.pdf`]);
    expect(entries[`${a.bundlePath}.pdf`]).toBeDefined();
    expect(a.bundlePath).toBe("files/Thesis/Chapter 1/Smith 2020 - Deep learning for tests");
  });

  it("5.2b A6 library.ris reads back the same titles, authors, years and tags", async () => {
    const { entries } = await exported();
    const library = readRisLibrary(text(entries, "library.ris"), { name: "export" });
    expect(summary(library.items)).toEqual(wanted);
    expect(tagsOf(library, "Deep learning for tests")).toEqual(["ml", "testing"]);
  });

  it("5.2b A6 library.json reads back the same titles, authors, years and tags", async () => {
    const { entries } = await exported();
    const library = readCslLibrary(text(entries, "library.json"), { name: "export" });
    expect(summary(library.items)).toEqual(wanted);
    expect(tagsOf(library, "Deep learning for tests")).toEqual(["ml", "testing"]);
  });

  it("5.2b A6 library.rdf reads back the same titles, authors, years, tags, folders and notes", async () => {
    const { entries } = await exported();
    const library = readZoteroRdfLibrary(text(entries, "library.rdf"), { name: "export" });
    expect(summary(library.items)).toEqual(wanted);
    expect(tagsOf(library, "Deep learning for tests")).toEqual(["ml", "testing"]);
    expect(library.collections.map((collection) => collection.name)).toEqual(["Thesis"]);
    expect(library.collections[0]?.children.map((collection) => collection.name)).toEqual(["Chapter 1"]);
    const deep = library.items.find((item) => item.fields.title === "Deep learning for tests")!;
    expect(deep.collectionKeys.length).toBe(1);
    expect(deep.notes.map((note) => note.text).join("\n")).toContain("A remembered insight");
  });
});
