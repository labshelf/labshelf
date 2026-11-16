import { collectNoteTexts, deriveNoteUses, deriveSpaceUses, indexNoteLinks } from "../../../src/libraryUi/protocol/paperUses.js";
import type { PaperRecord } from "../../../src/model/index.js";
import type { Space, SpaceReadResult } from "../../../src/spaces/space.js";
import type { ReadyProject } from "../../../src/writing/project/index.js";

function ready(space: Partial<Space> & Pick<Space, "id" | "name">): SpaceReadResult {
  const full = { folders: [], papers: [], projects: [], dates: [], invalid: {}, ...space } as unknown as Space;
  return { state: "ready", path: `spaces/${space.id}`, space: full, warnings: [] };
}

describe("indexNoteLinks", () => {
  it("counts each note's links per cite key and leaves out the paper's own notes", () => {
    const project = { kind: "project" as const, id: "t", file: "notes/a.qmd" };
    const index = indexNoteLinks([
      { ref: project, title: "A", place: "t", text: "see labshelf:vaswani2017 and labshelf:vaswani2017#p3." },
      { ref: { kind: "paper", id: "p1" }, title: "Self", place: "Paper notes", text: "labshelf:vaswani2017" },
      { ref: { kind: "space", id: "s", file: "notes/b.qmd" }, title: "B", place: "Space", text: "no links here" },
    ]);
    expect(deriveNoteUses(index, "vaswani2017", "p1")).toEqual([{ ref: project, title: "A", place: "t", links: 2 }]);
    expect(deriveNoteUses(index, "vaswani2017", "other")).toHaveLength(2);
    expect(deriveNoteUses(index, "missing", "p1")).toEqual([]);
  });
});

describe("collectNoteTexts", () => {
  it("reads paper, project and Space notes that hold a link, and skips one that fails", async () => {
    const warnings: string[] = [];
    const project = { settings: { id: "thesis", title: "Thesis" } } as unknown as ReadyProject;
    const notes = await collectNoteTexts({
      papers: async () => [{ id: "p1", title: "Attention" } as PaperRecord],
      paperIdsWithNotes: async () => ["p1", "p2"],
      paperNotesText: async (id) => { if (id === "p2") throw new Error("gone"); return "labshelf:x"; },
      projects: async () => [project],
      projectNotes: async () => ["notes/ideas.qmd", "notes/plain.qmd"],
      readProjectFile: async (_p, file) => file.includes("ideas") ? "# Ideas\nlabshelf:x" : "nothing",
      spaces: () => [ready({ id: "geo", name: "Geometry" }), ready({ id: "bin", name: "Bin", trashedAt: "2026-01-01T00:00:00Z" })],
      spaceNotes: {
        list: async (id) => id === "geo" ? [{ path: "notes/week.qmd", title: "Week 1", updated: "" }] : [],
        read: async () => [{ id: "i", body: "labshelf:x" }],
      },
      warn: (m) => warnings.push(m),
    });
    expect(notes.map((n) => [n.ref, n.title, n.place])).toEqual([
      [{ kind: "paper", id: "p1" }, "Attention", "Paper notes"],
      [{ kind: "project", id: "thesis", file: "notes/ideas.qmd" }, "Ideas", "Thesis"],
      [{ kind: "space", id: "geo", file: "notes/week.qmd" }, "Week 1", "Geometry"],
    ]);
    expect(warnings).toEqual(["Used in: could not read the notes of paper p2: gone"]);
  });
});

describe("deriveSpaceUses", () => {
  it("finds the paper in folders, on the desk and in reading dates, skipping Trash and unreadable Spaces", () => {
    const results: SpaceReadResult[] = [
      ready({
        id: "geo", name: "Geometry",
        folders: [{ id: "f1", name: "Reading", extra: {} }, { id: "f2", name: "Week 1", parent: "f1", extra: {} }],
        papers: [{ id: "p1", folder: "f2", focus: true, extra: {} }] as unknown as Space["papers"],
        dates: [{ id: "d", kind: "read", title: "Ricci flow", date: "2026-11-20", paperIds: ["p1"], extra: {} }] as unknown as Space["dates"],
      }),
      ready({ id: "arc", name: "Archive", archived: true, papers: [{ id: "p1", focus: false, extra: {} }] as unknown as Space["papers"] }),
      ready({ id: "bin", name: "Bin", trashedAt: "2026-01-01T00:00:00Z", papers: [{ id: "p1", focus: false, extra: {} }] as unknown as Space["papers"] }),
      ready({ id: "none", name: "Other" }),
      { state: "unreadable", id: "bad", path: "spaces/bad", reason: "broken" },
    ];
    expect(deriveSpaceUses(results, "p1")).toEqual([
      { id: "arc", name: "Archive", folders: [], desk: false, reading: [], archived: true },
      { id: "geo", name: "Geometry", folders: ["Reading › Week 1"], desk: true, reading: ["Ricci flow"], archived: false },
    ]);
  });
});
