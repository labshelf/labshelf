/** Verifies the four glossary mutations: adopt, hide, override and add keep everything else and never duplicate. */
import type { Glossary, GlossaryTerm } from "../../../src/glossary/entry";
import { conceptKey } from "../../../src/glossary/entry";
import { addOwnEntry, adoptSuggestion, hideSuggestion, overrideEntry } from "../../../src/glossary/inherit/mutations";

function term(id: string, text: string, over: Partial<GlossaryTerm> = {}): GlossaryTerm {
  return { id, term: text, definition: `definition of ${id}`, extra: {}, ...over };
}

const EXISTING = [term("e1", "existing one"), term("e2", "existing two", { symbol: "\\two", origin: "user" })];

function base(terms: readonly GlossaryTerm[] = EXISTING): Glossary {
  return {
    terms,
    invalidTerms: [{ id: 7, broken: true }],
    generated: { heuristics: 3, contentHash: "abc" },
    extra: { futureKey: { nested: 1 } },
  } as Glossary;
}

function keepsTheRest(before: Glossary, after: Glossary): void {
  expect(after.invalidTerms).toEqual(before.invalidTerms);
  expect(after.extra).toEqual(before.extra);
  expect((after as { generated?: unknown }).generated).toEqual((before as { generated?: unknown }).generated);
}

const entry = term("t1", "learning rate", { symbol: "\\eta", definition: "the step size", anchor: { page: 4, quote: "q" } });

describe("adoptSuggestion", () => {
  it("2.1e writes the snapshot with source.paperId and source.termId", () => {
    const after = adoptSuggestion(base(), "p1", entry, "new1");
    expect(after.terms).toHaveLength(EXISTING.length + 1);
    expect(after.terms[after.terms.length - 1]).toMatchObject({
      id: "new1",
      term: "learning rate",
      symbol: "\\eta",
      definition: "the step size",
      origin: "user",
      source: { paperId: "p1", termId: "t1", page: 4 },
    });
  });

  it("2.1e leaves the source page out when the entry has no anchor", () => {
    const after = adoptSuggestion(base(), "p1", term("t9", "batch size"), "new1");
    expect(after.terms[after.terms.length - 1]?.source?.page).toBeUndefined();
    expect(after.terms[after.terms.length - 1]?.source?.termId).toBe("t9");
  });

  it("2.1e copies the kind of an abbreviation", () => {
    const abbreviation = term("t2", "MoE", { kind: "abbreviation" });
    const after = adoptSuggestion(base(), "p1", abbreviation, "new1");
    expect(after.terms[after.terms.length - 1]?.kind).toBe("abbreviation");
  });

  it("2.1e keeps the existing entries in place before the new one", () => {
    const after = adoptSuggestion(base(), "p1", entry, "new1");
    expect(after.terms.slice(0, EXISTING.length)).toEqual(EXISTING);
  });

  it("2.1e is idempotent for the same paperId and termId", () => {
    const once = adoptSuggestion(base(), "p1", entry, "new1");
    const twice = adoptSuggestion(once, "p1", entry, "new2");
    expect(twice.terms).toHaveLength(once.terms.length);
    expect(twice).toEqual(once);
  });

  it("2.1e adopts the same term id of another paper as a new entry", () => {
    const once = adoptSuggestion(base(), "p1", entry, "new1");
    const other = adoptSuggestion(once, "p2", entry, "new2");
    expect(other.terms).toHaveLength(once.terms.length + 1);
  });

  it("2.1e keeps invalidTerms, generated and extra", () => {
    const before = base();
    keepsTheRest(before, adoptSuggestion(before, "p1", entry, "new1"));
  });
});

describe("hideSuggestion", () => {
  const key = conceptKey({ term: "learning rate" });

  it("2.1e appends a hidden stub whose concept key is the key", () => {
    const after = hideSuggestion(base(), key, "learning rate", "h1");
    const stub = after.terms[after.terms.length - 1];
    expect(after.terms).toHaveLength(EXISTING.length + 1);
    expect(stub).toMatchObject({ id: "h1", term: "learning rate", definition: "", hidden: true, origin: "user" });
    expect(conceptKey(stub as GlossaryTerm)).toBe(key);
  });

  it("2.1e is idempotent per key", () => {
    const once = hideSuggestion(base(), key, "learning rate", "h1");
    const twice = hideSuggestion(once, key, "Learning Rate", "h2");
    expect(twice.terms).toHaveLength(once.terms.length);
    expect(twice).toEqual(once);
  });

  it("2.1e hides a second key as another stub", () => {
    const once = hideSuggestion(base(), key, "learning rate", "h1");
    const other = hideSuggestion(once, conceptKey({ term: "batch size" }), "batch size", "h2");
    expect(other.terms).toHaveLength(once.terms.length + 1);
  });

  it("2.1e keeps the existing entries, invalidTerms, generated and extra", () => {
    const before = base();
    const after = hideSuggestion(before, key, "learning rate", "h1");
    expect(after.terms.slice(0, EXISTING.length)).toEqual(EXISTING);
    keepsTheRest(before, after);
  });
});

describe("overrideEntry", () => {
  const adoptedEntry = term("o1", "stored term", {
    symbol: "\\stored",
    definition: "stored definition",
    origin: "user",
    source: { paperId: "p1", termId: "t1", extra: {} },
  });
  const before = base([...EXISTING, adoptedEntry]);

  function find(glossary: Glossary, id: string): GlossaryTerm {
    const found = glossary.terms.find((candidate) => candidate.id === id);
    if (!found) { throw new Error(`missing ${id}`); }
    return found;
  }

  it("2.1e sets the patched field and records it in overridden", () => {
    const after = overrideEntry(before, "o1", { definition: "local definition" });
    expect(find(after, "o1").definition).toBe("local definition");
    expect(find(after, "o1").overridden).toEqual(["definition"]);
    expect(find(after, "o1").term).toBe("stored term");
  });

  it("2.1e records several patched fields in the order term, symbol, definition", () => {
    const after = overrideEntry(before, "o1", { definition: "d", symbol: "\\s", term: "t" });
    expect(find(after, "o1").overridden).toEqual(["term", "symbol", "definition"]);
    expect(find(after, "o1")).toMatchObject({ term: "t", symbol: "\\s", definition: "d" });
  });

  it("2.1e adds no duplicate to overridden on a second override", () => {
    const once = overrideEntry(before, "o1", { definition: "first" });
    const twice = overrideEntry(once, "o1", { definition: "second", term: "t" });
    expect(find(twice, "o1").overridden).toEqual(["term", "definition"]);
    expect(find(twice, "o1").definition).toBe("second");
  });

  it("2.1e keeps the source of the overridden entry", () => {
    const after = overrideEntry(before, "o1", { term: "t" });
    expect(find(after, "o1").source).toMatchObject({ paperId: "p1", termId: "t1" });
  });

  it("2.1e only sets the fields of a non-adopted entry", () => {
    const after = overrideEntry(before, "e1", { definition: "edited" });
    expect(find(after, "e1").definition).toBe("edited");
    expect(find(after, "e1").overridden).toBeUndefined();
  });

  it("2.1e returns the glossary unchanged for an unknown id", () => {
    expect(overrideEntry(before, "nope", { term: "x" })).toEqual(before);
  });

  it("2.1e keeps every other entry, invalidTerms, generated and extra", () => {
    const after = overrideEntry(before, "o1", { definition: "local" });
    expect(after.terms.filter((candidate) => candidate.id !== "o1")).toEqual(EXISTING);
    keepsTheRest(before, after);
  });
});

describe("addOwnEntry", () => {
  it("2.1e appends a user entry with term, definition, symbol and kind", () => {
    const after = addOwnEntry(base(), { term: "Adam", definition: "an optimizer", symbol: "\\theta", kind: "abbreviation" }, "n1");
    expect(after.terms).toHaveLength(EXISTING.length + 1);
    expect(after.terms[after.terms.length - 1]).toMatchObject({
      id: "n1",
      term: "Adam",
      definition: "an optimizer",
      symbol: "\\theta",
      kind: "abbreviation",
      origin: "user",
    });
  });

  it("2.1e leaves symbol and kind unset when not given", () => {
    const after = addOwnEntry(base(), { term: "Adam", definition: "an optimizer" }, "n1");
    const added = after.terms[after.terms.length - 1];
    expect(added?.symbol).toBeUndefined();
    expect(added?.kind).toBeUndefined();
    expect(added?.origin).toBe("user");
  });

  it("2.1e keeps the existing entries, invalidTerms, generated and extra", () => {
    const before = base();
    const after = addOwnEntry(before, { term: "Adam", definition: "x" }, "n1");
    expect(after.terms.slice(0, EXISTING.length)).toEqual(EXISTING);
    keepsTheRest(before, after);
  });
});
