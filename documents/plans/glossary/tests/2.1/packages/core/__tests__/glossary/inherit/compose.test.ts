/** Verifies the pure glossary view: own entries resolved against live sources, and suggestions grouped by concept key and ranked. */
import type { Glossary, GlossaryTerm } from "../../../src/glossary/entry";
import { conceptKey } from "../../../src/glossary/entry";
import { composeGlossaryView } from "../../../src/glossary/inherit/compose";
import type { InheritedSource } from "../../../src/glossary/inherit/compose";

function term(id: string, text: string, over: Partial<GlossaryTerm> = {}): GlossaryTerm {
  return { id, term: text, definition: `definition of ${id}`, extra: {}, ...over };
}

function glossary(terms: readonly GlossaryTerm[]): Glossary {
  return { terms, invalidTerms: [], extra: {} };
}

function paper(id: string, entries: readonly GlossaryTerm[]): InheritedSource {
  return { kind: "paper", id, label: `Paper ${id}`, entries };
}

function adopted(id: string, paperId: string, termId: string, over: Partial<GlossaryTerm> = {}): GlossaryTerm {
  return term(id, "stored term", {
    symbol: "\\stored",
    definition: "stored definition",
    origin: "user",
    source: { paperId, termId, extra: {} },
    ...over,
  });
}

const LR = conceptKey({ term: "learning rate" });
const BATCH = conceptKey({ term: "batch size" });

describe("composeGlossaryView suggestions", () => {
  const sources = [
    paper("p1", [term("a", "learning rate", { symbol: "\\eta" }), term("b", "batch size")]),
    paper("p2", [term("a", "Learning rate", { symbol: "\\eta" })]),
    paper("p3", [term("a", "learning rate", { symbol: "\\alpha" })]),
  ];

  it("2.1a groups three papers defining learning rate and one batch size into two groups, learning rate first", () => {
    const view = composeGlossaryView(glossary([]), sources);
    expect(view.suggestions.map((group) => group.key)).toEqual([LR, BATCH]);
  });

  it("2.1a counts the symbols of a group by distinct source, most frequent first", () => {
    const view = composeGlossaryView(glossary([]), sources);
    expect(view.suggestions[0]?.symbols).toEqual([
      { symbol: "\\eta", count: 2 },
      { symbol: "\\alpha", count: 1 },
    ]);
  });

  it("2.1a lists the three sources of the learning rate group", () => {
    const view = composeGlossaryView(glossary([]), sources);
    const group = view.suggestions[0];
    expect(group?.sources.map((source) => source.sourceId).sort()).toEqual(["p1", "p2", "p3"]);
    expect(group?.sources.find((source) => source.sourceId === "p3")?.entry.symbol).toBe("\\alpha");
    expect(group?.sources.find((source) => source.sourceId === "p1")?.label).toBe("Paper p1");
  });

  it("2.1a labels a group with its most frequent original term", () => {
    const view = composeGlossaryView(glossary([]), sources);
    expect(view.suggestions[0]?.label).toBe("learning rate");
    expect(view.suggestions[1]?.label).toBe("batch size");
  });

  it("2.1a ranks groups with the same number of sources by label ascending", () => {
    const view = composeGlossaryView(glossary([]), [paper("p1", [term("a", "zeta"), term("b", "alpha"), term("c", "mu")])]);
    expect(view.suggestions.map((group) => group.label)).toEqual(["alpha", "mu", "zeta"]);
  });

  it("2.1a ranks by distinct sources, not by number of entries", () => {
    const view = composeGlossaryView(glossary([]), [
      paper("p1", [term("a", "momentum"), term("b", "momentum"), term("c", "momentum")]),
      paper("p2", [term("a", "dropout")]),
      paper("p3", [term("a", "dropout")]),
    ]);
    expect(view.suggestions.map((group) => group.label)).toEqual(["dropout", "momentum"]);
  });

  it("2.1a leaves hidden source entries out of the suggestions", () => {
    const view = composeGlossaryView(glossary([]), [paper("p1", [term("a", "secret", { hidden: true }), term("b", "visible")])]);
    expect(view.suggestions.map((group) => group.label)).toEqual(["visible"]);
  });

  it("2.1a suggests entries of a project source like those of a paper", () => {
    const project: InheritedSource = { kind: "project", id: "proj", label: "My project", entries: [term("a", "learning rate")] };
    const view = composeGlossaryView(glossary([]), [project]);
    expect(view.suggestions[0]?.sources[0]?.sourceId).toBe("proj");
  });

  it("2.1a returns no own entries and no suggestions for an empty glossary and no sources", () => {
    expect(composeGlossaryView(glossary([]), [])).toEqual({ own: [], suggestions: [] });
  });
});

describe("composeGlossaryView own entries", () => {
  const live = term("t1", "live term", { symbol: "\\live", definition: "live definition" });

  it("2.1b shows the live paper definition of an adopted entry", () => {
    const view = composeGlossaryView(glossary([adopted("o1", "p1", "t1")]), [paper("p1", [live])]);
    expect(view.own).toHaveLength(1);
    expect(view.own[0]?.live).toBe(true);
    expect(view.own[0]?.entry.term).toBe("live term");
    expect(view.own[0]?.entry.symbol).toBe("\\live");
    expect(view.own[0]?.entry.definition).toBe("live definition");
    expect(view.own[0]?.entry.id).toBe("o1");
  });

  it("2.1b shows the local definition after an override while the term still follows the paper", () => {
    const own = adopted("o1", "p1", "t1", { definition: "local definition", overridden: ["definition"] });
    const updated = term("t1", "renamed live term", { symbol: "\\live", definition: "newer live definition" });
    const view = composeGlossaryView(glossary([own]), [paper("p1", [updated])]);
    expect(view.own[0]?.entry.definition).toBe("local definition");
    expect(view.own[0]?.entry.term).toBe("renamed live term");
    expect(view.own[0]?.live).toBe(true);
  });

  it("2.1b keeps a locally overridden term and symbol over the paper's", () => {
    const own = adopted("o1", "p1", "t1", { term: "my term", symbol: "\\mine", overridden: ["term", "symbol"] });
    const view = composeGlossaryView(glossary([own]), [paper("p1", [live])]);
    expect(view.own[0]?.entry.term).toBe("my term");
    expect(view.own[0]?.entry.symbol).toBe("\\mine");
    expect(view.own[0]?.entry.definition).toBe("live definition");
  });

  it("2.1b shows the stored copy with live false when the paper is missing", () => {
    const view = composeGlossaryView(glossary([adopted("o1", "p1", "t1")]), []);
    expect(view.own[0]?.live).toBe(false);
    expect(view.own[0]?.entry.term).toBe("stored term");
    expect(view.own[0]?.entry.symbol).toBe("\\stored");
    expect(view.own[0]?.entry.definition).toBe("stored definition");
  });

  it("2.1b shows the stored copy with live false when the paper no longer has the entry", () => {
    const view = composeGlossaryView(glossary([adopted("o1", "p1", "t1")]), [paper("p1", [term("other", "other")])]);
    expect(view.own[0]?.live).toBe(false);
    expect(view.own[0]?.entry.definition).toBe("stored definition");
  });

  it("2.1b returns a non-adopted own entry as stored with live false", () => {
    const own = term("o1", "my term", { definition: "my definition", origin: "user" });
    const view = composeGlossaryView(glossary([own]), [paper("p1", [live])]);
    expect(view.own).toEqual([{ entry: own, live: false }]);
  });

  it("2.1b resolves an adopted entry against the source named by source.paperId only", () => {
    const other = term("t1", "other paper term", { definition: "other definition" });
    const view = composeGlossaryView(glossary([adopted("o1", "p1", "t1")]), [paper("p2", [other]), paper("p1", [live])]);
    expect(view.own[0]?.entry.definition).toBe("live definition");
  });

  it("2.1c keeps hidden own entries out of view.own", () => {
    const stub = term("h1", "learning rate", { definition: "", hidden: true, origin: "user" });
    const shown = term("o1", "mine", { origin: "user" });
    const view = composeGlossaryView(glossary([stub, shown]), []);
    expect(view.own.map((resolved) => resolved.entry.id)).toEqual(["o1"]);
  });
});

describe("composeGlossaryView suggestion filtering", () => {
  const sources = [
    paper("p1", [term("t1", "learning rate"), term("t2", "batch size")]),
  ];

  it("2.1c removes the suggestion of an adopted entry even when its term was renamed", () => {
    const own = adopted("o1", "p1", "t1", { term: "step size" });
    const view = composeGlossaryView(glossary([own]), sources);
    expect(view.suggestions.map((group) => group.key)).toEqual([BATCH]);
  });

  it("2.1c keeps the suggestion of an entry adopted from another paper's id", () => {
    const own = adopted("o1", "p2", "t1", { term: "step size" });
    const view = composeGlossaryView(glossary([own]), sources);
    expect(view.suggestions.map((group) => group.key).sort()).toEqual([BATCH, LR].sort());
  });

  it("2.1c removes the suggestion whose concept key equals an own entry's", () => {
    const own = term("o1", "Learning rates", { origin: "user" });
    const view = composeGlossaryView(glossary([own]), sources);
    expect(view.suggestions.map((group) => group.key)).toEqual([BATCH]);
  });

  it("2.1c removes the suggestion whose concept key equals a hidden stub's", () => {
    const stub = term("h1", "learning rate", { definition: "", hidden: true, origin: "user" });
    const view = composeGlossaryView(glossary([stub]), sources);
    expect(view.suggestions.map((group) => group.key)).toEqual([BATCH]);
  });

  it("2.1c removes the whole group when an own entry has its key, whichever paper defines it", () => {
    const many = [paper("p1", [term("t1", "learning rate")]), paper("p2", [term("t1", "learning rate")])];
    const own = term("o1", "learning rate", { origin: "user" });
    expect(composeGlossaryView(glossary([own]), many).suggestions).toEqual([]);
  });
});

describe("composeGlossaryView abbreviations", () => {
  const sources = [
    paper("p1", [term("t1", "Mixture of Experts")]),
    paper("p2", [term("t2", "MoE", { kind: "abbreviation", aliases: ["mixture of experts"] })]),
  ];

  it("2.1d joins an abbreviation to the group of its alias's concept key", () => {
    const view = composeGlossaryView(glossary([]), sources);
    const group = view.suggestions.find((candidate) => candidate.key === conceptKey({ term: "Mixture of Experts" }));
    expect(group).toBeDefined();
    expect(group?.sources.map((source) => source.sourceId).sort()).toEqual(["p1", "p2"]);
    expect(group?.sources.find((source) => source.sourceId === "p2")?.entry.term).toBe("MoE");
  });

  it("2.1d ranks the joined group first by its two distinct sources", () => {
    const view = composeGlossaryView(glossary([]), [...sources, paper("p3", [term("t3", "dropout")])]);
    expect(view.suggestions[0]?.key).toBe(conceptKey({ term: "Mixture of Experts" }));
  });
});
