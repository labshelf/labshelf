// Tests that spaceGlossaryView reads the glossaries of a Space's papers and linked projects through the optional ports and composes the view.
import { spaceGlossaryView } from "../../src/spaces/spaceGlossaryView";
import type { Glossary, GlossaryTerm } from "../../src/glossary/entry";
import type { Space } from "../../src/spaces/space";

const term = (id: string, name: string, extra: Partial<GlossaryTerm> = {}): GlossaryTerm => ({ id, term: name, definition: `${name} def`, extra: {}, ...extra });
const glossaryOf = (...terms: GlossaryTerm[]): Glossary => ({ terms, invalidTerms: [], extra: {} });
const empty = glossaryOf();

const space = {
  id: "thesis", name: "Thesis", folders: [], dates: [], projects: ["proj"],
  papers: [{ id: "p1", focus: false, extra: {} }, { id: "p2", focus: false, extra: {} }],
} as unknown as Space;

const labels = { paperLabel: (id: string) => `Paper ${id}`, projectLabel: (id: string) => `Project ${id}` };

const papers: Record<string, Glossary> = {
  p1: glossaryOf(term("a", "learning rate", { symbol: "\\eta" })),
  p2: glossaryOf(term("b", "Learning rate")),
};
const projects: Record<string, Glossary> = {
  proj: glossaryOf(term("c", "learning rate"), term("d", "dropout", { hidden: true })),
};

describe("spaceGlossaryView", () => {
  it("groups a concept defined by two papers and a linked project into one suggestion with three sources", async () => {
    const view = await spaceGlossaryView(space, empty, {
      ...labels,
      paperGlossary: async (id) => papers[id] ?? null,
      projectGlossary: async (id) => projects[id] ?? null,
    });
    expect(view.own).toEqual([]);
    expect(view.suggestions).toHaveLength(1);
    expect(view.suggestions[0]!.sources.map((s) => [s.sourceId, s.label, s.entry.id])).toEqual([
      ["p1", "Paper p1", "a"], ["p2", "Paper p2", "b"], ["proj", "Project proj", "c"],
    ]);
  });

  it("offers no suggestions without the ports", async () => {
    const own = glossaryOf(term("o", "mine"));
    const view = await spaceGlossaryView(space, own, labels);
    expect(view).toEqual({ own: [{ entry: own.terms[0], live: false }], suggestions: [] });
  });

  it("skips a missing or unreadable paper and a project's hidden entries", async () => {
    const view = await spaceGlossaryView(space, empty, {
      ...labels,
      paperGlossary: async (id) => { if (id === "p1") { throw new Error("broken"); } return null; },
      projectGlossary: async (id) => projects[id] ?? null,
    });
    expect(view.suggestions.map((g) => g.sources.map((s) => s.sourceId))).toEqual([["proj"]]);
  });

  it("resolves an adopted own entry against its live source", async () => {
    const own = glossaryOf(term("o", "learning rate", { definition: "old", source: { paperId: "p1", termId: "a", extra: {} } }));
    const view = await spaceGlossaryView(space, own, { ...labels, paperGlossary: async (id) => papers[id] ?? null });
    expect(view.own).toEqual([{ entry: expect.objectContaining({ id: "o", definition: "learning rate def", symbol: "\\eta" }), live: true }]);
    expect(view.suggestions).toEqual([]);
  });
});
