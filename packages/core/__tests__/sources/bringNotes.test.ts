import { PaperNotesStore, parseItemFile } from "../../src/qmd";
import { createBroughtNote, createTextAnchor, planBroughtNotes, type AnchoredNote, type BringNotesInput } from "../../src/sources";

const OLD = "fn one\nalpha beta gamma delta epsilon zeta\nfn two\nsecond line of the old file here\n";

async function noteOn(text: string, path: string, start: number, end = start): Promise<AnchoredNote> {
  const anchor = await createTextAnchor(text, path, { start, end });
  const { quote: _quote, ...ref } = anchor!;
  return { id: "n-old", anchor: ref, body: "My note\n", author: "ana", created: "2026-01-01T00:00:00.000Z" };
}

const reader = (files: Record<string, string>) => async (path: string): Promise<string | undefined> => files[path];

async function plan(note: AnchoredNote, oldFiles: Record<string, string>, newFiles: Record<string, string>, extra: Partial<BringNotesInput> = { paths: Object.keys(newFiles) }) {
  return (await planBroughtNotes({ notes: [note], oldFile: reader(oldFiles), newFile: reader(newFiles), ...extra }))[0]!;
}

describe("planBroughtNotes", () => {
  it("ticks only the note whose lines are the same", async () => {
    const note = await noteOn(OLD, "a.txt", 2);
    expect(await plan(note, { "a.txt": OLD }, { "a.txt": OLD })).toMatchObject({ group: "exact", certain: true, preselected: true, to: { path: "a.txt", lines: { start: 2, end: 2 } } });
    const moved = await plan(note, { "a.txt": OLD }, { "a.txt": `new\n${OLD}` });
    expect(moved).toMatchObject({ group: "moved", certain: true, preselected: false, to: { lines: { start: 3, end: 3 } }, oldText: "alpha beta gamma delta epsilon zeta", newText: "alpha beta gamma delta epsilon zeta" });
  });

  it("shows both texts of changed lines, which are never certain", async () => {
    const changed = await plan(await noteOn(OLD, "a.txt", 2), { "a.txt": OLD }, { "a.txt": OLD.replace("epsilon", "eta") });
    expect(changed).toMatchObject({ group: "changed", certain: false, preselected: false, oldText: "alpha beta gamma delta epsilon zeta", newText: "alpha beta gamma delta eta zeta" });
  });

  it("gives the candidates and no place when several fit", async () => {
    const line = "alpha beta gamma delta epsilon zeta";
    const ambiguous = await plan(await noteOn(OLD, "a.txt", 2), { "a.txt": OLD }, { "b.txt": `${line}\n`, "c.txt": `${line}\n` });
    expect(ambiguous).toMatchObject({ group: "ambiguous", certain: false, preselected: false });
    expect(ambiguous.to).toBeUndefined();
    expect(ambiguous.candidates.map(({ path }) => path)).toEqual(["b.txt", "c.txt"]);
  });

  it("says how much was searched for a lost text unless every file was", async () => {
    const note = await noteOn(OLD, "a.txt", 2);
    const all = await plan(note, { "a.txt": OLD }, { "b.txt": "nothing like it\n" });
    expect(all.group).toBe("lost");
    expect(all.caution).toBeUndefined();
    expect((await plan(note, { "a.txt": OLD }, { "b.txt": "nothing like it\n" }, {})).caution).toContain("own file");
    expect((await plan(note, { "a.txt": OLD }, { "b.txt": "nothing like it\n" }, { paths: ["b.txt", "unreadable.txt"] })).caution).toContain("part of the files");
  });

  it("leaves a short text in another file to the user, but trusts a renamed file", async () => {
    const note = await noteOn("x = 1\n", "a.txt", 1);
    expect(await plan(note, { "a.txt": "x = 1\n" }, { "b.txt": "y\nx = 1\n" })).toMatchObject({ group: "ambiguous", certain: false, preselected: false, candidates: [{ path: "b.txt", lines: { start: 2, end: 2 } }], caution: expect.stringContaining("too common") });
    const renamed = await plan(note, { "a.txt": "x = 1\n" }, { "b.txt": "x = 1\n" }, { paths: ["b.txt"], renamedPaths: new Map([["a.txt", "b.txt"]]) });
    expect(renamed).toMatchObject({ group: "moved", certain: true });
  });

  it("warns about a common line that is only left elsewhere", async () => {
    const f = "function f(x) {\n  return null;\n}\n";
    const g = "function g(y, z) {\n  log(z);\n  return null;\n}\n";
    const found = await plan(await noteOn(f + g, "a.js", 2), { "a.js": f + g }, { "a.js": g });
    expect(found).toMatchObject({ group: "moved", certain: false, preselected: false, caution: expect.stringContaining("another passage") });
  });

  it("says nothing about the new version when the old text is not the one noted", async () => {
    const note = await noteOn(OLD, "a.txt", 2);
    for (const files of [{ "a.txt": "other\ntext\n" }, {} as Record<string, string>]) {
      const unverified = await plan(note, files, { "a.txt": OLD });
      expect(unverified).toMatchObject({ group: "unverified", certain: false, preselected: false, caution: "The text under this note differs from the one it was written on." });
      expect(unverified.to).toBeUndefined();
    }
  });
});

describe("createBroughtNote", () => {
  it("keeps the text, author and date, anchors on the new text and records where it came from through a later edit", async () => {
    const commit = "a".repeat(40);
    const copy = await createBroughtNote(await noteOn(OLD, "a.txt", 2), commit, { path: "a.txt", lines: { start: 3, end: 3 } }, `new\n${OLD}`);
    let file: string | null = null;
    const store = new PaperNotesStore({ read: async () => file, write: async (_id, text) => { file = text; } });
    const added = await store.addItem("item", copy!);
    await store.editItem("item", added, "Edited\n");
    const [item] = parseItemFile(file ?? "").segments;
    expect(item).toMatchObject({ body: "Edited\n", author: "ana", created: "2026-01-01T00:00:00.000Z", anchor: { kind: "code", path: "a.txt", lines: { start: 3, end: 3 } } });
    expect(item!.kind === "item" && item.attrs).toContainEqual(["copied-from", `${commit} n-old`]);
  });

  it("gives none for lines that are not in the text", async () => {
    expect(await createBroughtNote(await noteOn(OLD, "a.txt", 2), "c", { path: "a.txt", lines: { start: 9, end: 9 } }, OLD)).toBeUndefined();
  });
});
