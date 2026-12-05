/** Verifies the project glossary runtime: the composed view over the project file and its papers' glossaries, the five user actions (one write each) and the own entries. */
import { createProjectGlossaryRuntime, type ProjectGlossaryAction } from "../../src/glossary/projectGlossaryRuntime";
import { createGlossaryFileStore } from "../../src/glossary/paperGlossaryStore";
import type { Glossary, GlossaryTerm } from "../../src/glossary/entry";

const FILE = "/work/thesis/.labshelf/glossary.json";

function term(id: string, name: string, extra: Partial<GlossaryTerm> = {}): GlossaryTerm {
  return { id, term: name, definition: `${name} defined`, extra: {}, ...extra };
}

function glossaryOf(terms: GlossaryTerm[]): Glossary {
  return { terms, invalidTerms: [], extra: {} };
}

const PAPERS: Record<string, Glossary> = {
  cited: glossaryOf([term("c1", "learning rate", { symbol: "\\eta" }), term("c2", "loss")]),
  other: glossaryOf([term("o1", "learning rate", { symbol: "\\eta" }), term("o2", "momentum")]),
};

function setup(initial?: string) {
  const files = new Map<string, string>(initial === undefined ? [] : [[FILE, initial]]);
  const writes: string[] = [];
  const store = createGlossaryFileStore<void>({
    readText: async (path) => files.get(path),
    writeText: async (path, text) => { writes.push(path); files.set(path, text); },
  }, async () => FILE, () => "no folder");
  const runtime = createProjectGlossaryRuntime({
    projectStore: store,
    paperIds: async () => ({ cited: ["cited", "missing"], others: ["other"] }),
    paperGlossary: async (paperId) => PAPERS[paperId] ?? null,
    paperTitle: (paperId) => ({ cited: "Cited paper", other: "Other paper" })[paperId],
  });
  return { runtime, writes, files };
}

describe("createProjectGlossaryRuntime", () => {
  it("11.1a lists suggestions from two paper glossaries, cited first, labelled by title; a null glossary is no source", async () => {
    const { runtime } = setup();
    const { view, readOnlyReason } = await runtime.view();
    expect(readOnlyReason).toBeUndefined();
    expect(view.own).toEqual([]);
    const rate = view.suggestions.find((group) => group.label === "learning rate");
    expect(rate?.sources.map((source) => [source.sourceId, source.label])).toEqual([["cited", "Cited paper"], ["other", "Other paper"]]);
    expect(view.suggestions.flatMap((group) => group.sources.map((source) => source.sourceId))).not.toContain("missing");
    expect(view.suggestions.map((group) => group.label).sort()).toEqual(["learning rate", "loss", "momentum"]);
  });

  it("11.1a adopt, hide, edit, add and remove each write the project file once and the next view reflects them", async () => {
    const { runtime, writes } = setup();
    const act = async (action: ProjectGlossaryAction) => { const before = writes.length; await runtime.act(action); expect(writes.length).toBe(before + 1); return (await runtime.view()).view; };

    let view = await act({ kind: "adopt", sourceId: "cited", termId: "c1" });
    expect(view.own.map((own) => [own.entry.term, own.entry.source?.paperId, own.live])).toEqual([["learning rate", "cited", true]]);
    expect(view.suggestions.map((group) => group.label)).not.toContain("learning rate");
    const adoptedId = view.own[0]!.entry.id;

    const momentum = view.suggestions.find((group) => group.label === "momentum")!;
    view = await act({ kind: "hide", key: momentum.key, label: momentum.label });
    expect(view.suggestions.map((group) => group.label)).toEqual(["loss"]);

    view = await act({ kind: "edit", termId: adoptedId, patch: { definition: "step size" } });
    expect(view.own[0]!.entry.definition).toBe("step size");
    expect(view.own[0]!.entry.overridden).toEqual(["definition"]);

    view = await act({ kind: "add", term: "batch", definition: "a slice of data", symbol: "B" });
    const added = view.own.find((own) => own.entry.term === "batch")!;
    expect(added.entry).toMatchObject({ symbol: "B", definition: "a slice of data", origin: "user" });
    expect(new Set(view.own.map((own) => own.entry.id)).size).toBe(view.own.length);

    view = await act({ kind: "remove", termId: added.entry.id });
    expect(view.own.map((own) => own.entry.term)).toEqual(["learning rate"]);
  });

  it("11.1a adopting a term the source does not have writes nothing", async () => {
    const { runtime, writes } = setup();
    await runtime.act({ kind: "adopt", sourceId: "cited", termId: "nope" });
    expect(writes).toEqual([]);
  });

  it("ownEntries returns the non-hidden own entries with adopted ones resolved against their source", async () => {
    const { runtime } = setup();
    await runtime.act({ kind: "adopt", sourceId: "other", termId: "o2" });
    const loss = (await runtime.view()).view.suggestions.find((group) => group.label === "loss")!;
    await runtime.act({ kind: "hide", key: loss.key, label: loss.label });
    await runtime.act({ kind: "add", term: "batch", definition: "a slice" });
    const entries = await runtime.ownEntries();
    expect(entries.map((entry) => [entry.term, entry.definition])).toEqual([["momentum", "momentum defined"], ["batch", "a slice"]]);
  });

  it("passes the project file's read-only reason with the view", async () => {
    const { runtime } = setup("{ not json");
    const { readOnlyReason } = await runtime.view();
    expect(readOnlyReason).toEqual(expect.any(String));
  });
});
