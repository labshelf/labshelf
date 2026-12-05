/** Verifies glossary generation: merging candidates into a paper glossary without losing user work, and the generator that reads PDF text and source facts, skips unchanged content and never rejects. */
import { autoEntryId } from "../../../src/glossary/autoId";
import type { Glossary, GlossaryTerm } from "../../../src/glossary/entry";
import type { GlossaryCandidate } from "../../../src/glossary/extract/candidate";
import { createGlossaryGenerator, GLOSSARY_HEURISTICS_VERSION, mergeGenerated } from "../../../src/glossary/extract/generate";
import { parseGlossaryFile } from "../../../src/glossary/glossaryFile";
import { createPaperGlossaryStore } from "../../../src/glossary/paperGlossaryStore";
import type { GlossaryStore } from "../../../src/glossary/paperGlossaryStore";
import { SOURCE_FACTS_VERSION } from "../../../src/paperSource/index";
import type { SourceGlossaryFacts } from "../../../src/paperSource/glossaryFacts";

const PAPER = "smith2020x";

const empty = (): Glossary => parseGlossaryFile(undefined).glossary;
const withTerms = (terms: GlossaryTerm[], rest: Partial<Glossary> = {}): Glossary => ({ ...empty(), ...rest, terms });
const entry = (id: string, fields: Partial<GlossaryTerm> = {}): GlossaryTerm => ({ id, term: id, definition: `${id} defined`, extra: {}, ...fields });

const moe: GlossaryCandidate = {
  kind: "abbreviation", term: "MoE", definition: "Mixture of Experts", aliases: ["Mixture of Experts"], page: 3, quote: "a Mixture of Experts (MoE) layer", confidence: 0.9,
};
const eta: GlossaryCandidate = {
  kind: "symbol", term: "learning rate", symbol: "\\eta", definition: "the learning rate", page: 4, quote: "Let eta denote the learning rate.", confidence: 0.8,
};
const dim: GlossaryCandidate = {
  kind: "term", term: "hidden dimension", definition: "the width of each layer", quote: "the hidden dimension is the width of each layer", confidence: 0.6,
};

const idOf = (candidate: GlossaryCandidate): string => autoEntryId(PAPER, candidate.kind, candidate.symbol ?? candidate.term, candidate.page);
const ids = (glossary: Glossary): string[] => glossary.terms.map((term) => term.id);

describe("mergeGenerated", () => {
  it("3.3a turns a candidate into an auto entry with a deterministic id and its anchor", () => {
    const result = mergeGenerated(empty(), PAPER, [moe, eta], "hash-1");
    expect(result.terms).toHaveLength(2);
    expect(result.terms[0]).toMatchObject({
      id: idOf(moe), origin: "auto", confidence: 0.9, kind: "abbreviation", term: "MoE", definition: "Mixture of Experts",
      aliases: ["Mixture of Experts"], anchor: { page: 3, quote: "a Mixture of Experts (MoE) layer" },
    });
    expect(result.terms[1]).toMatchObject({
      id: idOf(eta), origin: "auto", confidence: 0.8, kind: "symbol", term: "learning rate", symbol: "\\eta", anchor: { page: 4 },
    });
  });

  it("3.3a keys the id of a candidate without a page on its term", () => {
    const result = mergeGenerated(empty(), PAPER, [dim], "h");
    expect(result.terms[0]?.id).toBe(autoEntryId(PAPER, "term", "hidden dimension", undefined));
    expect(result.terms[0]?.anchor?.quote).toBe(dim.quote);
  });

  it("3.3a records the heuristics version and the content hash in generated", () => {
    const result = mergeGenerated(empty(), PAPER, [moe], "hash-1");
    expect(result.generated?.heuristics).toBe(GLOSSARY_HEURISTICS_VERSION);
    expect(result.generated?.contentHash).toBe("hash-1");
  });

  it("3.3a keeps the ai provenance already in generated", () => {
    const ai = { provider: "openai", model: "m", at: "2026-01-01T00:00:00.000Z" };
    const before = withTerms([], { generated: { heuristics: 0, contentHash: "old", ai } });
    const result = mergeGenerated(before, PAPER, [moe], "new");
    expect(result.generated?.ai).toEqual(ai);
    expect(result.generated?.contentHash).toBe("new");
  });

  it("3.3a adds new auto entries in the order of the candidates", () => {
    const result = mergeGenerated(empty(), PAPER, [dim, moe, eta], "h");
    expect(ids(result)).toEqual([idOf(dim), idOf(moe), idOf(eta)]);
  });

  it("3.3a replaces plain auto entries that the new candidates no longer give", () => {
    const before = withTerms([entry("old-auto", { origin: "auto", confidence: 0.5 }), entry(idOf(moe), { origin: "auto", definition: "stale" })]);
    const result = mergeGenerated(before, PAPER, [moe], "h");
    expect(ids(result)).toEqual([idOf(moe)]);
    expect(result.terms[0]?.definition).toBe("Mixture of Experts");
  });

  it("3.3a keeps user, ai and edited auto entries and hidden stubs, and adds the new auto entries after them", () => {
    const before = withTerms([
      entry("u1", { origin: "user" }),
      entry("old-auto", { origin: "auto" }),
      entry("ai1", { origin: "ai" }),
      entry("edited-auto", { origin: "auto", edited: true, definition: "my words" }),
      entry("legacy"),
      entry("hidden-auto", { origin: "auto", hidden: true }),
    ]);
    const result = mergeGenerated(before, PAPER, [moe, eta], "h");
    expect(ids(result)).toEqual(["u1", "ai1", "edited-auto", "legacy", "hidden-auto", idOf(moe), idOf(eta)]);
    expect(result.terms.find((term) => term.id === "edited-auto")?.definition).toBe("my words");
  });

  it("3.3a keeps user and ai entries as they are", () => {
    const user = entry("u1", { origin: "user", symbol: "x", aliases: ["a"], overridden: ["definition"] });
    const ai = entry("ai1", { origin: "ai", confidence: 0.7, anchor: { page: 2, quote: "q" } });
    const result = mergeGenerated(withTerms([user, ai]), PAPER, [moe], "h");
    expect(result.terms[0]).toEqual(user);
    expect(result.terms[1]).toEqual(ai);
  });

  it("3.3a a hidden auto entry does not come back", () => {
    const stub = entry(idOf(moe), { origin: "auto", hidden: true, term: "MoE", definition: "" });
    const result = mergeGenerated(withTerms([stub]), PAPER, [moe, eta], "h");
    expect(ids(result)).toEqual([idOf(moe), idOf(eta)]);
    expect(result.terms[0]).toEqual(stub);
  });

  it("3.3a an edited auto entry is not duplicated or overwritten by the same candidate", () => {
    const edited = entry(idOf(moe), { origin: "auto", edited: true, definition: "my definition" });
    const result = mergeGenerated(withTerms([edited]), PAPER, [moe], "h");
    expect(result.terms).toEqual([edited]);
  });

  it("3.3a keeps invalid terms and unknown keys of the file", () => {
    const text = JSON.stringify({ version: 1, terms: [{ term: "no id", definition: "x" }, { id: "u1", term: "u", definition: "d" }], custom: { a: 1 } });
    const before = parseGlossaryFile(text).glossary;
    const result = mergeGenerated(before, PAPER, [moe], "h");
    expect(result.invalidTerms).toEqual(before.invalidTerms);
    expect(result.extra).toEqual({ custom: { a: 1 } });
  });

  it("3.3a does not change the glossary it is given", () => {
    const before = withTerms([entry("old-auto", { origin: "auto" }), entry("u1")]);
    const snapshot = JSON.stringify(before);
    mergeGenerated(before, PAPER, [moe], "h");
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});

interface Fixture {
  files: Map<string, string>;
  writes: string[];
  store: GlossaryStore<string>;
  pathOf(paperId: string): string;
}

/** A real paper glossary store over an in-memory file system. */
function fixture(initial: Record<string, string> = {}): Fixture {
  const files = new Map(Object.entries(initial));
  const writes: string[] = [];
  const pathOf = (paperId: string): string => `/library/papers/${paperId}/glossary.json`;
  const store = createPaperGlossaryStore({
    readText: async (file) => files.get(file),
    writeText: async (file, text) => { writes.push(file); files.set(file, text); },
    pathOf: async (paperId) => pathOf(paperId),
  });
  return { files, writes, store, pathOf };
}

const PAGES = [
  { page: 1, text: "Deep sparse models scale well." },
  { page: 2, text: "We use filler text here." },
  { page: 3, text: "In every block we use a Mixture of Experts (MoE) layer for capacity." },
  { page: 4, text: "Let η denote the learning rate." },
];

function pdf(hash = "pdf-hash-1", pages = PAGES): () => Promise<{ hash: string; pages: typeof PAGES }> {
  return async () => ({ hash, pages });
}

const stored = (fx: Fixture, paperId = PAPER): { terms: Array<Record<string, unknown>>; generated?: Record<string, unknown> } =>
  JSON.parse(fx.files.get(fx.pathOf(paperId)) ?? "{}");

describe("createGlossaryGenerator", () => {
  it("3.3b writes the auto entries found in the PDF text and the second call on the same content returns unchanged", async () => {
    const fx = fixture();
    const generator = createGlossaryGenerator({ store: fx.store, pdfText: pdf() });
    expect(await generator.generate(PAPER)).toBe("written");
    const file = stored(fx);
    expect(file.terms.length).toBeGreaterThan(0);
    expect(file.terms.every((term) => term.origin === "auto")).toBe(true);
    expect(file.terms.some((term) => term.term === "MoE" && term.kind === "abbreviation")).toBe(true);
    expect(await generator.generate(PAPER)).toBe("unchanged");
    expect(fx.writes).toHaveLength(1);
  });

  it("3.3b stores the content hash as pdf hash, source facts version and heuristics version", async () => {
    const fx = fixture();
    await createGlossaryGenerator({ store: fx.store, pdfText: pdf("abc") }).generate(PAPER);
    const generated = stored(fx).generated;
    expect(generated?.contentHash).toBe(`abc:${SOURCE_FACTS_VERSION}:${GLOSSARY_HEURISTICS_VERSION}`);
    expect(generated?.heuristics).toBe(GLOSSARY_HEURISTICS_VERSION);
  });

  it("3.3b a new generator over the same file also returns unchanged", async () => {
    const fx = fixture();
    await createGlossaryGenerator({ store: fx.store, pdfText: pdf() }).generate(PAPER);
    expect(await createGlossaryGenerator({ store: fx.store, pdfText: pdf() }).generate(PAPER)).toBe("unchanged");
  });

  it("3.3b a different PDF hash regenerates", async () => {
    const fx = fixture();
    await createGlossaryGenerator({ store: fx.store, pdfText: pdf("one") }).generate(PAPER);
    const result = await createGlossaryGenerator({ store: fx.store, pdfText: pdf("two") }).generate(PAPER);
    expect(result).toBe("written");
    expect(stored(fx).generated?.contentHash).toMatch(/^two:/);
  });

  it("3.3b force regenerates content that has not changed", async () => {
    const fx = fixture();
    const generator = createGlossaryGenerator({ store: fx.store, pdfText: pdf() });
    await generator.generate(PAPER);
    // Drop the auto entries but keep the stored hash: only a forced run brings them back.
    await fx.store.update(PAPER, (glossary) => ({ ...glossary, terms: [] }));
    expect(await generator.generate(PAPER)).toBe("unchanged");
    expect(stored(fx).terms).toEqual([]);
    expect(await generator.generate(PAPER, { force: true })).toBe("written");
    expect(stored(fx).terms.some((term) => term.term === "MoE")).toBe(true);
  });

  it("3.3b does not ask for the PDF text again once the hash matches... but still reads it to compare", async () => {
    const fx = fixture();
    let calls = 0;
    const generator = createGlossaryGenerator({ store: fx.store, pdfText: async () => { calls += 1; return { hash: "h", pages: PAGES }; } });
    await generator.generate(PAPER);
    await generator.generate(PAPER);
    expect(calls).toBe(2);
    expect(fx.writes).toHaveLength(1);
  });

  it("3.3b two calls started together for one paper write once", async () => {
    const fx = fixture();
    const generator = createGlossaryGenerator({ store: fx.store, pdfText: pdf() });
    const results = await Promise.all([generator.generate(PAPER), generator.generate(PAPER)]);
    expect(results).toEqual(["written", "unchanged"]);
    expect(fx.writes).toHaveLength(1);
  });

  it("3.3b jobs for different papers run one at a time", async () => {
    const fx = fixture();
    let active = 0;
    let peak = 0;
    const generator = createGlossaryGenerator({
      store: fx.store,
      pdfText: async (paperId) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return { hash: paperId, pages: PAGES };
      },
    });
    const results = await Promise.all(["p1", "p2", "p3"].map((paperId) => generator.generate(paperId)));
    expect(results).toEqual(["written", "written", "written"]);
    expect(peak).toBe(1);
  });

  it("3.3a merges a source candidate and a PDF candidate of the same abbreviation into one entry, the source winning the definition", async () => {
    const fx = fixture();
    const facts: SourceGlossaryFacts = {
      macros: [],
      entries: [{ kind: "acronym", term: "MoE", definition: "Sparsely gated Mixture of Experts" }],
    };
    const generator = createGlossaryGenerator({ store: fx.store, pdfText: pdf(), sourceFacts: async () => facts });
    expect(await generator.generate(PAPER)).toBe("written");
    const moeEntries = stored(fx).terms.filter((term) => term.term === "MoE");
    expect(moeEntries).toHaveLength(1);
    expect(moeEntries[0]?.definition).toBe("Sparsely gated Mixture of Experts");
    expect((moeEntries[0]?.anchor as { page?: number } | undefined)?.page).toBe(3);
  });

  it("3.3b a null source facts result generates from the PDF alone", async () => {
    const fx = fixture();
    const generator = createGlossaryGenerator({ store: fx.store, pdfText: pdf(), sourceFacts: async () => null });
    expect(await generator.generate(PAPER)).toBe("written");
    expect(stored(fx).terms.some((term) => term.term === "MoE")).toBe(true);
  });

  it("3.3c two generators on the same input write byte-identical files", async () => {
    const one = fixture();
    const two = fixture();
    const facts: SourceGlossaryFacts = { macros: [], entries: [{ kind: "nomenclature", symbol: "$\\eta$", definition: "learning rate" }] };
    await createGlossaryGenerator({ store: one.store, pdfText: pdf(), sourceFacts: async () => facts }).generate(PAPER);
    await createGlossaryGenerator({ store: two.store, pdfText: pdf(), sourceFacts: async () => facts }).generate(PAPER);
    const bytes = one.files.get(one.pathOf(PAPER));
    expect(bytes).toBeDefined();
    expect(two.files.get(two.pathOf(PAPER))).toBe(bytes);
  });

  it("3.3c a forced rerun on the same input leaves the same bytes", async () => {
    const fx = fixture();
    const generator = createGlossaryGenerator({ store: fx.store, pdfText: pdf() });
    await generator.generate(PAPER);
    const first = fx.files.get(fx.pathOf(PAPER));
    await generator.generate(PAPER, { force: true });
    expect(fx.files.get(fx.pathOf(PAPER))).toBe(first);
  });

  it("3.3d no PDF text gives skipped and no file", async () => {
    const fx = fixture();
    const result = await createGlossaryGenerator({ store: fx.store, pdfText: async () => null }).generate(PAPER);
    expect(result).toBe("skipped");
    expect(fx.writes).toEqual([]);
    expect(fx.files.size).toBe(0);
  });

  it("3.3d a read-only glossary file gives skipped and is left alone", async () => {
    const text = JSON.stringify({ version: 2, terms: [{ id: "x", term: "x", definition: "d" }] });
    const fx = fixture({ "/library/papers/smith2020x/glossary.json": text });
    const result = await createGlossaryGenerator({ store: fx.store, pdfText: pdf() }).generate(PAPER);
    expect(result).toBe("skipped");
    expect(fx.writes).toEqual([]);
    expect(fx.files.get(fx.pathOf(PAPER))).toBe(text);
  });

  it("3.3d a throwing pdfText gives failed and the promise resolves", async () => {
    const fx = fixture();
    const generator = createGlossaryGenerator({ store: fx.store, pdfText: async () => { throw new Error("pdf boom"); } });
    await expect(generator.generate(PAPER)).resolves.toBe("failed");
    expect(fx.writes).toEqual([]);
  });

  it("3.3d a throwing sourceFacts gives failed and the promise resolves", async () => {
    const fx = fixture();
    const generator = createGlossaryGenerator({ store: fx.store, pdfText: pdf(), sourceFacts: async () => { throw new Error("source boom"); } });
    await expect(generator.generate(PAPER)).resolves.toBe("failed");
  });

  it("3.3d a store that rejects gives failed and the promise resolves", async () => {
    const store: GlossaryStore<string> = {
      read: async () => { throw new Error("read boom"); },
      update: async () => { throw new Error("update boom"); },
    };
    await expect(createGlossaryGenerator({ store, pdfText: pdf() }).generate(PAPER)).resolves.toBe("failed");
  });

  it("3.3d a failure does not stop the next job in the queue", async () => {
    const fx = fixture();
    const generator = createGlossaryGenerator({
      store: fx.store,
      pdfText: async (paperId) => {
        if (paperId === "bad") { throw new Error("boom"); }
        return { hash: "h", pages: PAGES };
      },
    });
    const results = await Promise.all([generator.generate("bad"), generator.generate("good")]);
    expect(results).toEqual(["failed", "written"]);
  });

  describe("regeneration over a glossary with user work", () => {
    const hiddenId = autoEntryId(PAPER, "abbreviation", "MoE", 3);
    const seed = (): Fixture => {
      const fx = fixture();
      fx.files.set(fx.pathOf(PAPER), JSON.stringify({
        version: 1,
        terms: [
          { id: "u1", term: "my term", definition: "mine" },
          { id: "auto-stale0000001", term: "stale", definition: "gone", origin: "auto" },
          { id: "ai1", term: "ai term", definition: "from a model", origin: "ai", confidence: 0.7 },
          { id: "auto-edited000001", term: "edited", definition: "my words", origin: "auto", edited: true },
          { id: hiddenId, term: "MoE", definition: "", kind: "abbreviation", origin: "auto", hidden: true },
        ],
        generated: { heuristics: 0, contentHash: "old", ai: { provider: "p", model: "m", at: "2026-01-01T00:00:00.000Z" } },
      }, null, 2));
      return fx;
    };

    it("A5 keeps edited, user and ai entries and hidden stubs, and drops stale plain auto entries", async () => {
      const fx = seed();
      expect(await createGlossaryGenerator({ store: fx.store, pdfText: pdf() }).generate(PAPER)).toBe("written");
      const terms = stored(fx).terms;
      const byId = (id: string) => terms.find((term) => term.id === id);
      expect(byId("u1")).toMatchObject({ term: "my term", definition: "mine" });
      expect(byId("ai1")).toMatchObject({ origin: "ai", confidence: 0.7 });
      expect(byId("auto-edited000001")).toMatchObject({ edited: true, definition: "my words" });
      expect(byId(hiddenId)).toMatchObject({ hidden: true });
      expect(byId("auto-stale0000001")).toBeUndefined();
      expect(terms.filter((term) => term.id === hiddenId)).toHaveLength(1);
    });

    it("A5 the hidden abbreviation does not come back as a second entry while other candidates are added", async () => {
      const fx = seed();
      await createGlossaryGenerator({ store: fx.store, pdfText: pdf() }).generate(PAPER);
      const terms = stored(fx).terms;
      expect(terms.filter((term) => term.term === "MoE")).toHaveLength(1);
      expect(terms.some((term) => term.symbol === "\\eta")).toBe(true);
    });

    it("A5 keeps the ai provenance of generated and an unchanged paper is skipped by content hash", async () => {
      const fx = seed();
      const generator = createGlossaryGenerator({ store: fx.store, pdfText: pdf() });
      await generator.generate(PAPER);
      expect(stored(fx).generated?.ai).toEqual({ provider: "p", model: "m", at: "2026-01-01T00:00:00.000Z" });
      const before = fx.files.get(fx.pathOf(PAPER));
      expect(await generator.generate(PAPER)).toBe("unchanged");
      expect(fx.files.get(fx.pathOf(PAPER))).toBe(before);
    });
  });
});
