// Checks which glossary terms and symbols a text line matches, and which definition is valid at a page.
import { definitionAt, findGlossaryMatches } from "../../src/reader/glossaryLookup";
import { conceptKey, type GlossaryTerm } from "../../src/glossary/entry";

function entry(fields: Partial<GlossaryTerm> & { id: string; term: string }): GlossaryTerm {
  return { definition: "defined", extra: {}, ...fields };
}

const moe = entry({ id: "moe", term: "mixture of experts", aliases: ["MoE"], kind: "abbreviation" });
const eta = entry({ id: "eta", term: "learning rate", symbol: "\\eta" });
const x = entry({ id: "x", term: "input", symbol: "x" });
const gate = entry({ id: "gate", term: "gate" });

const texts = (text: string, terms: readonly GlossaryTerm[]) => findGlossaryMatches(text, terms).map((m) => ({ text: text.slice(m.start, m.end), key: m.key, underline: m.underline }));

describe("findGlossaryMatches", () => {
  it("matches an abbreviation and its long form as one entry", () => {
    const found = texts("A Mixture of Experts layer, or MoE, routes tokens.", [moe]);
    expect(found.map((f) => f.text)).toEqual(["Mixture of Experts", "MoE"]);
    expect(new Set(found.map((f) => f.key))).toEqual(new Set([conceptKey(moe)]));
  });

  it("matches the abbreviation only as written", () => {
    expect(texts("Moe and moe went home", [moe])).toEqual([]);
  });

  it("matches a Greek letter written as its LaTeX command", () => {
    expect(texts("with step size η = 0.1", [eta])).toEqual([{ text: "η", key: conceptKey(eta), underline: true }]);
  });

  it("matches a single Latin letter without underline, only when the glossary has it", () => {
    expect(texts("for every x in the set", [x])).toEqual([{ text: "x", key: conceptKey(x), underline: false }]);
    expect(texts("for every x in the set", [eta])).toEqual([]);
    expect(texts("the maximum value", [x])).toEqual([]);
  });

  it("matches whole words, case-insensitive for longer terms, plural included", () => {
    expect(texts("Gates open; the gatekeeper waits", [gate]).map((f) => f.text)).toEqual(["Gates"]);
  });

  it("is case-sensitive for terms shorter than four letters", () => {
    const kl = entry({ id: "kl", term: "KL" });
    expect(texts("KL and kl", [kl]).map((f) => f.text)).toEqual(["KL"]);
  });

  it("lets the longest match win", () => {
    const experts = entry({ id: "experts", term: "experts" });
    expect(texts("a mixture of experts", [experts, moe]).map((f) => f.key)).toEqual([conceptKey(moe)]);
  });

  it("never matches an entry with an empty definition", () => {
    expect(texts("the gate", [entry({ id: "g", term: "gate", definition: "  " })])).toEqual([]);
  });
});

describe("definitionAt", () => {
  const early = entry({ id: "a", term: "gate", definition: "first", anchor: { page: 3 } });
  const late = entry({ id: "b", term: "gate", definition: "second", anchor: { page: 7 } });
  const key = conceptKey(early);

  it("picks the entry defined last at or before the page", () => {
    expect(definitionAt([early, late], key, 5)?.id).toBe("a");
    expect(definitionAt([early, late], key, 8)?.id).toBe("b");
    expect(definitionAt([late, early], key, 7)?.id).toBe("b");
  });

  it("falls back to the first in file order before any anchor", () => {
    expect(definitionAt([late, early], key, 1)?.id).toBe("b");
  });

  it("skips hidden entries", () => {
    expect(definitionAt([early, { ...late, hidden: true }], key, 8)?.id).toBe("a");
  });
});
