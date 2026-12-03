/** createPaper takes optional initial notes text, a reading status and extra attachment files. */
import { createPaper, readPaperOnFileSystem } from "@labshelf/core";

import { makeHarness, PAPERS, pdfBytes, type MutationHarness } from "../../support/mutationHarness";

const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const decode = async (h: MutationHarness, file: string): Promise<string> => new TextDecoder().decode(await h.fs.readFile(file));
const FOLDER = `${PAPERS}/smith2020`;
const base = { citeKey: "smith2020", fields: { title: "A Paper", authors: ["Jo Smith"], year: 2020 }, sourceName: "smith.pdf" };

describe("createPaper notes, status and attachments", () => {
  it("1.1e writes the given notes text into notes.qmd as is", async () => {
    const h = makeHarness();
    const notes = "---\ntitle: Notes\n---\n\nFirst thought.\n";

    await createPaper(h.ctx, [], PAPERS, { ...base, pdf: pdfBytes(), notes });

    expect(await decode(h, `${FOLDER}/notes.qmd`)).toBe(notes);
  });

  it("1.1e writes an empty notes.qmd when no notes are given", async () => {
    const h = makeHarness();

    await createPaper(h.ctx, [], PAPERS, { ...base, pdf: pdfBytes() });

    expect(await h.fs.readFile(`${FOLDER}/notes.qmd`)).toEqual(new Uint8Array());
  });

  it("1.1e writes the given status into metadata.yaml and the returned record", async () => {
    const h = makeHarness();

    const record = await createPaper(h.ctx, [], PAPERS, { ...base, pdf: pdfBytes(), status: "reading" });

    expect(record.status).toBe("reading");
    expect((await h.readMeta(FOLDER))["status"]).toBe("reading");
  });

  it("1.1e stamps statusChangedAt for a status other than unread", async () => {
    const h = makeHarness();

    const record = await createPaper(h.ctx, [], PAPERS, { ...base, pdf: pdfBytes(), status: "done" });

    const stamp = (await h.readMeta(FOLDER))["statusChangedAt"];
    expect(typeof stamp).toBe("string");
    expect(Number.isFinite(Date.parse(String(stamp)))).toBe(true);
    expect(record.statusChangedAt).toBe(stamp);
  });

  it("1.1e keeps a statusChangedAt that fields already holds", async () => {
    const h = makeHarness();
    const fields = { ...base.fields, statusChangedAt: "2024-05-06T07:08:09.000Z" };

    await createPaper(h.ctx, [], PAPERS, { ...base, fields, pdf: pdfBytes(), status: "done" });

    expect((await h.readMeta(FOLDER))["statusChangedAt"]).toBe("2024-05-06T07:08:09.000Z");
  });

  it("1.1e defaults to unread without a statusChangedAt", async () => {
    const h = makeHarness();

    const record = await createPaper(h.ctx, [], PAPERS, { ...base, pdf: pdfBytes() });

    expect(record.status).toBe("unread");
    expect(await h.readMeta(FOLDER)).not.toHaveProperty("statusChangedAt");
  });

  it("1.1e does not stamp statusChangedAt for an explicit unread", async () => {
    const h = makeHarness();

    await createPaper(h.ctx, [], PAPERS, { ...base, pdf: pdfBytes(), status: "unread" });

    expect(await h.readMeta(FOLDER)).not.toHaveProperty("statusChangedAt");
  });

  it("1.1e writes extra attachment files next to paper.pdf", async () => {
    const h = makeHarness();

    await createPaper(h.ctx, [], PAPERS, {
      ...base, pdf: pdfBytes(),
      attachments: [{ name: "data.csv", bytes: text("a,b\n1,2\n") }, { name: "figure.png", bytes: new Uint8Array([1, 2, 3]) }],
    });

    expect(await decode(h, `${FOLDER}/data.csv`)).toBe("a,b\n1,2\n");
    expect(await h.fs.readFile(`${FOLDER}/figure.png`)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await h.fs.readFile(`${FOLDER}/paper.pdf`)).toEqual(pdfBytes());
  });

  it("1.1e reduces an attachment name to its base name", async () => {
    const h = makeHarness();

    await createPaper(h.ctx, [], PAPERS, { ...base, pdf: pdfBytes(), attachments: [{ name: "../../other/slides.pdf", bytes: text("s") }] });

    expect(await decode(h, `${FOLDER}/slides.pdf`)).toBe("s");
    expect(h.fs.fileList().filter((f) => f.endsWith("slides.pdf"))).toEqual([`${FOLDER}/slides.pdf`]);
  });

  it("1.1e renames attachments that clash with the paper's own files", async () => {
    const h = makeHarness();
    const pdf = pdfBytes("main");

    await createPaper(h.ctx, [], PAPERS, {
      ...base, pdf, notes: "my notes",
      attachments: [
        { name: "paper.pdf", bytes: text("pdf2") },
        { name: "metadata.yaml", bytes: text("meta2") },
        { name: "bib.bib", bytes: text("bib2") },
        { name: "notes.qmd", bytes: text("notes2") },
      ],
    });

    expect(await h.fs.readFile(`${FOLDER}/paper.pdf`)).toEqual(pdf);
    expect(await decode(h, `${FOLDER}/notes.qmd`)).toBe("my notes");
    expect(await decode(h, `${FOLDER}/paper 2.pdf`)).toBe("pdf2");
    expect(await decode(h, `${FOLDER}/metadata 2.yaml`)).toBe("meta2");
    expect(await decode(h, `${FOLDER}/bib 2.bib`)).toBe("bib2");
    expect(await decode(h, `${FOLDER}/notes 2.qmd`)).toBe("notes2");
    expect((await h.readMeta(FOLDER))["citekey"]).toBe("smith2020");
  });

  it("1.1e compares a clashing name ignoring case", async () => {
    const h = makeHarness();

    await createPaper(h.ctx, [], PAPERS, { ...base, pdf: pdfBytes("main"), attachments: [{ name: "Paper.PDF", bytes: text("x") }] });

    expect(await h.fs.readFile(`${FOLDER}/paper.pdf`)).toEqual(pdfBytes("main"));
    expect(await decode(h, `${FOLDER}/Paper 2.PDF`)).toBe("x");
  });

  it("1.1e numbers attachments that repeat an earlier attachment name", async () => {
    const h = makeHarness();

    await createPaper(h.ctx, [], PAPERS, {
      ...base, pdf: pdfBytes(),
      attachments: [
        { name: "data.csv", bytes: text("one") },
        { name: "data.csv", bytes: text("two") },
        { name: "DATA.csv", bytes: text("three") },
      ],
    });

    expect(await decode(h, `${FOLDER}/data.csv`)).toBe("one");
    expect(await decode(h, `${FOLDER}/data 2.csv`)).toBe("two");
    expect(await decode(h, `${FOLDER}/DATA 3.csv`)).toBe("three");
  });

  it("1.1e writes attachments before the artifacts so a files description may refer to them", async () => {
    const h = makeHarness();
    const seen: boolean[] = [];
    const ctx = {
      ...h.ctx,
      artifacts: {
        async writePaperArtifacts(folder: string, paper: Parameters<typeof h.ctx.artifacts.writePaperArtifacts>[1], source: string): Promise<void> {
          seen.push(await h.fs.exists(`${folder}/data.csv`));
          await h.ctx.artifacts.writePaperArtifacts(folder, paper, source);
        },
      },
    };

    await createPaper(ctx, [], PAPERS, { ...base, pdf: pdfBytes(), attachments: [{ name: "data.csv", bytes: text("a") }] });

    expect(seen).toEqual([true]);
  });

  it("1.1e creates a paper from notes, status and attachments without a PDF, readable back from disk", async () => {
    const h = makeHarness();

    const record = await createPaper(h.ctx, [], PAPERS, {
      ...base, notes: "only notes", status: "reading", attachments: [{ name: "data.csv", bytes: text("a") }],
    });

    expect(await decode(h, `${FOLDER}/notes.qmd`)).toBe("only notes");
    expect(await h.fs.exists(`${FOLDER}/paper.pdf`)).toBe(false);
    expect(await readPaperOnFileSystem(h.ctx, FOLDER)).toMatchObject({ id: record.id, status: "reading" });
  });
});
