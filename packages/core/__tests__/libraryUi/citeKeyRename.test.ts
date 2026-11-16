/** Verifies renaming a cite key: the pure rewrites of sources, notes and labshelf.yaml entries, and the count and rename over a fake host IO. */
import { countCiteKeyUses, formatCiteKeyUses, renameCiteKeyUses, type CiteKeyRenameIo, type NoteSource, type PaperRecord, type ReadyProject } from "@labshelf/core";
import { renameInListedPapers, renameInNoteText, renameInSource } from "../../src/writing/citations/index";
import { memoryCatalog, readText, writeTree } from "../support/memoryProjectCatalog";

describe("renameInSource", () => {
  it("renames LaTeX citations among other keys and with options, leaving other keys", () => {
    const text = "\\cite{a,old,b} and \\citep[p.~3]{old} but \\cite{older}";
    expect(renameInSource(text, "latex", "old", "new")).toEqual({ text: "\\cite{a,new,b} and \\citep[p.~3]{new} but \\cite{older}", count: 2 });
  });

  it("renames Typst @key and #cite(<key>)", () => {
    const result = renameInSource("See @old and #cite(<old>).", "typst", "old", "new");
    expect(result).toEqual({ text: "See @new and #cite(<new>).", count: 2 });
  });

  it("returns the text unchanged with a zero count when the key is absent", () => {
    expect(renameInSource("\\cite{x}", "latex", "old", "new")).toEqual({ text: "\\cite{x}", count: 0 });
  });
});

describe("renameInNoteText", () => {
  it("keeps the page of a labshelf: link and leaves other papers alone", () => {
    const result = renameInNoteText("[p](labshelf:old#p3) and labshelf:other", "old", "new");
    expect(result).toEqual({ text: "[p](labshelf:new#p3) and labshelf:other", count: 1 });
  });
});

describe("renameInListedPapers", () => {
  it("renames the entry, or drops it when the new key is already listed", () => {
    expect(renameInListedPapers([{ key: "old", cited: true }], "old", "new")).toEqual([{ key: "new", cited: true }]);
    expect(renameInListedPapers([{ key: "old" }, { key: "new" }], "old", "new")).toEqual([{ key: "new" }]);
    expect(renameInListedPapers([{ key: "x" }], "old", "new")).toBeUndefined();
  });
});

const DIR = "/proj";
const project = { folder: DIR, main: "main.tex", settings: { id: "p", title: "Thesis", format: "latex", papers: [{ key: "old", cited: true }] } } as unknown as ReadyProject;
const papers = [{ id: "p1", citeKey: "new", title: "T", path: "/lib/papers/p1", status: "unread" }] as PaperRecord[];

async function harness() {
  const context = memoryCatalog();
  await writeTree(context.fs, DIR, {
    "labshelf.yaml": "id: p\nformat: latex\npapers:\n  - key: old\n    cited: true\n",
    "main.tex": "\\begin{document}\n\\cite{a,old}\n\\input{ch}\n\\end{document}\n",
    "ch.tex": "\\citep[p]{old} \\cite{old}\n",
    "other.tex": "\\cite{a}\n",
    "notes/n.qmd": "See labshelf:old#p3\n",
  });
  const paperItems = new Map([["p9", [{ kind: "item", id: "i1", body: "labshelf:old" }, { kind: "item", id: "i2", body: "nothing" }]]]);
  const edits: string[] = [];
  const notes: NoteSource = {
    papers: async () => papers,
    paperIdsWithNotes: async () => [...paperItems.keys()],
    paperNotesText: async (id) => (paperItems.get(id) ?? []).map((item) => item.body).join("\n\n"),
    projects: async () => [project],
    projectNotes: async () => ["notes/n.qmd"],
    readProjectFile: async (_p, file) => readText(context.fs, `${DIR}/${file}`),
    spaces: () => [],
    spaceNotes: { list: async () => [], read: async () => [] },
    warn: () => {},
  };
  const io: CiteKeyRenameIo = {
    project: context,
    open: { text: () => undefined, replace: async () => false },
    notes,
    paperNotes: {
      read: async (id: string) => ({ segments: paperItems.get(id) ?? [] }),
      editItem: async (id: string, item: string, body: string) => { edits.push(`${id}/${item}:${body}`); },
    } as unknown as CiteKeyRenameIo["paperNotes"],
    writeProjectFile: (_p, file, text) => context.fs.writeText(`${DIR}/${file}`, text),
  };
  return { context, io, edits };
}

describe("countCiteKeyUses and renameCiteKeyUses", () => {
  it("counts citations, files and notes that use the key", async () => {
    const { io } = await harness();
    const uses = await countCiteKeyUses(io, "old");
    expect(uses).toEqual({ citations: 3, files: 2, notes: 2 });
    expect(formatCiteKeyUses(uses)).toBe("3 citations in 2 files and 2 notes");
  });

  it("rewrites sources, notes and labshelf.yaml, then labshelf.bib", async () => {
    const { context, io, edits } = await harness();
    const report = await renameCiteKeyUses(io, "old", "new", papers);
    expect(report).toEqual({ citations: 3, files: 2, notes: 2, failed: [] });
    expect(readText(context.fs, `${DIR}/main.tex`)).toContain("\\cite{a,new}");
    expect(readText(context.fs, `${DIR}/ch.tex`)).toBe("\\citep[p]{new} \\cite{new}\n");
    expect(readText(context.fs, `${DIR}/notes/n.qmd`)).toBe("See labshelf:new#p3\n");
    expect(readText(context.fs, `${DIR}/labshelf.yaml`)).toContain("- key: new");
    expect(readText(context.fs, `${DIR}/labshelf.bib`)).toContain("{new,");
    expect(edits).toEqual(["p9/i1:labshelf:new"]);
  });

  it("names a file that fails and still updates the others", async () => {
    const { context, io } = await harness();
    const write = context.fs.writeText.bind(context.fs);
    context.fs.writeText = async (file: string, text: string) => {
      if (file.endsWith("ch.tex")) throw new Error("read-only");
      await write(file, text);
    };
    const report = await renameCiteKeyUses(io, "old", "new", papers);
    expect(report.failed).toEqual(["Thesis: ch.tex (read-only)"]);
    expect(readText(context.fs, `${DIR}/main.tex`)).toContain("\\cite{a,new}");
  });
});
