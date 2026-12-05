/** Verifies the shared glossary.json shape: Space bytes unchanged, the additive entry fields, generated, and tolerance of wrong-typed fields. */
import { parseGlossaryFile, serializeGlossaryFile } from "../../src/glossary/glossaryFile";
import * as spaces from "../../src/spaces/index";

const text = (doc: unknown): string => `${JSON.stringify(doc, null, 2)}\n`;
const roundTrip = (source: string): string => serializeGlossaryFile(parseGlossaryFile(source).glossary);

describe("glossary file of an existing Space", () => {
  const spaceDoc = {
    version: 1,
    terms: [
      { id: "t1", term: "Segment Anything", symbol: "SAM", definition: "a promptable model", source: { paperId: "p1", page: 4, quote: "q" }, tags: ["x"] },
      { id: "t2", term: "IoU", definition: "overlap" },
      { id: "t3", term: "Plain", definition: "", note: { deep: [1, 2] } },
      { term: "No id", definition: "invalid, kept as is" },
      { id: "t5", term: "Bad source", definition: "d", source: { page: 2 } },
    ],
    lang: "en",
    custom: { a: 1 },
  };

  it("1.1a parse then serialize gives the same bytes (no new fields, unknown keys, invalid terms)", () => {
    const original = text(spaceDoc);
    expect(roundTrip(original)).toBe(original);
  });

  it("1.1a still reads the valid terms and keeps unknown keys in extra", () => {
    const { glossary } = parseGlossaryFile(text(spaceDoc));
    expect(glossary.terms.map((term) => term.id)).toEqual(["t1", "t2", "t3"]);
    expect(glossary.terms[0]?.extra).toEqual({ tags: ["x"] });
    expect(glossary.extra).toEqual({ lang: "en", custom: { a: 1 } });
    expect(glossary.invalidTerms).toHaveLength(2);
  });

  it("A1 reads a missing file as an empty writable glossary", () => {
    const result = parseGlossaryFile(undefined);
    expect(result.glossary.terms).toEqual([]);
    expect(result.readOnlyReason).toBeUndefined();
  });

  it("A1 makes unparsable content read-only", () => {
    const result = parseGlossaryFile("{ broken");
    expect(result.glossary.terms).toEqual([]);
    expect(result.readOnlyReason).toEqual(expect.any(String));
  });

  it("A1 writes the same bytes as the Space module for the same file", () => {
    const original = text(spaceDoc);
    expect(roundTrip(original)).toBe(spaces.serializeGlossaryFile(spaces.parseGlossaryFile(original).glossary));
  });

  it("A1 keeps the Space module's exported names working on the same parser", () => {
    const original = text({ version: 1, terms: [{ id: "t1", term: "A", kind: "symbol", definition: "d", origin: "auto" }] });
    expect(spaces.parseGlossaryFile(original).glossary.terms[0]?.kind).toBe("symbol");
    expect(spaces.serializeGlossaryFile(spaces.parseGlossaryFile(original).glossary)).toBe(original);
    expect(typeof spaces.createEntryId).toBe("function");
  });
});

describe("new entry fields", () => {
  const fullEntry = {
    id: "auto-0123456789ab",
    term: "Learning rate",
    symbol: "\\eta",
    kind: "abbreviation",
    definition: "step size of the optimizer",
    aliases: ["step size", "LR"],
    origin: "ai",
    confidence: 0.75,
    anchor: { page: 3, quote: "where \\eta is the learning rate" },
    source: { paperId: "p1", page: 3, termId: "auto-ffffffffffff" },
    overridden: ["term", "definition"],
    hidden: true,
    edited: true,
  };

  it("1.1b reads every new field", () => {
    const entry = parseGlossaryFile(text({ version: 1, terms: [fullEntry] })).glossary.terms[0];
    expect(entry).toMatchObject({
      kind: "abbreviation", aliases: ["step size", "LR"], origin: "ai", confidence: 0.75,
      anchor: { page: 3, quote: "where \\eta is the learning rate" }, overridden: ["term", "definition"], hidden: true, edited: true,
    });
    expect(entry?.source).toMatchObject({ paperId: "p1", page: 3, termId: "auto-ffffffffffff" });
    expect(entry?.extra).toEqual({});
  });

  it("1.1b round-trips every new field byte for byte in the documented key order", () => {
    const original = text({ version: 1, terms: [fullEntry] });
    expect(roundTrip(original)).toBe(original);
  });

  it("1.1b writes known keys in the documented order whatever the input order", () => {
    const shuffled = {
      edited: true, hidden: true, overridden: ["term"], source: { paperId: "p1" }, anchor: { page: 1 }, confidence: 0.5, origin: "auto",
      aliases: ["a"], definition: "d", kind: "symbol", symbol: "x", term: "t", id: "e1", zzz: 1,
    };
    const out = JSON.parse(roundTrip(text({ version: 1, terms: [shuffled] })));
    expect(Object.keys(out.terms[0])).toEqual(
      ["id", "term", "symbol", "kind", "definition", "aliases", "origin", "confidence", "anchor", "source", "overridden", "hidden", "edited", "zzz"],
    );
  });

  it("1.1b omits optional keys that are unset", () => {
    const out = JSON.parse(roundTrip(text({ version: 1, terms: [{ id: "e1", term: "t", definition: "" }] })));
    expect(Object.keys(out.terms[0])).toEqual(["id", "term", "definition"]);
  });

  it("1.1b reads a term without origin as a user term and does not write an origin back", () => {
    const original = text({ version: 1, terms: [{ id: "e1", term: "t", definition: "d" }] });
    const entry = parseGlossaryFile(original).glossary.terms[0];
    expect([undefined, "user"]).toContain(entry?.origin);
    expect(JSON.parse(roundTrip(original)).terms[0]).not.toHaveProperty("origin");
  });

  it("1.1b keeps an explicit origin user", () => {
    const original = text({ version: 1, terms: [{ id: "e1", term: "t", definition: "d", origin: "user" }] });
    expect(parseGlossaryFile(original).glossary.terms[0]?.origin).toBe("user");
    expect(roundTrip(original)).toBe(original);
  });

  it("1.1b reads a term without kind as a plain term and does not write a kind back", () => {
    const original = text({ version: 1, terms: [{ id: "e1", term: "t", definition: "d" }] });
    expect(JSON.parse(roundTrip(original)).terms[0]).not.toHaveProperty("kind");
  });

  it("1.1b accepts an empty definition", () => {
    const { glossary } = parseGlossaryFile(text({ version: 1, terms: [{ id: "e1", term: "t", definition: "" }] }));
    expect(glossary.terms.map((term) => term.definition)).toEqual([""]);
    expect(glossary.invalidTerms).toEqual([]);
  });

  it.each([
    ["kind", 5], ["origin", 7], ["confidence", "high"], ["anchor", "page 3"], ["aliases", "LR"],
    ["overridden", "term"], ["hidden", "yes"], ["edited", 1],
  ])("1.1b keeps the term when %s has the wrong type and writes the value back unchanged", (field, value) => {
    const doc = { version: 1, terms: [{ id: "e1", term: "t", definition: "d", [field]: value }] };
    const original = text(doc);
    const { glossary } = parseGlossaryFile(original);
    expect(glossary.terms.map((term) => term.id)).toEqual(["e1"]);
    expect(glossary.invalidTerms).toEqual([]);
    expect((glossary.terms[0] as unknown as Record<string, unknown>)[field]).toBeUndefined();
    expect(glossary.terms[0]?.extra).toEqual({ [field]: value });
    expect(JSON.parse(roundTrip(original))).toEqual(doc);
  });

  it("1.1b keeps a wrong-typed new field next to valid new fields", () => {
    const doc = { version: 1, terms: [{ id: "e1", term: "t", definition: "d", kind: 5, origin: "auto", confidence: 0.4 }] };
    const entry = parseGlossaryFile(text(doc)).glossary.terms[0];
    expect(entry).toMatchObject({ origin: "auto", confidence: 0.4 });
    expect(JSON.parse(roundTrip(text(doc)))).toEqual(doc);
  });

  it.each([
    ["id", { term: "t", definition: "d" }],
    ["term", { id: "e1", term: 3, definition: "d" }],
    ["definition", { id: "e1", term: "t", definition: null }],
    ["symbol", { id: "e1", term: "t", definition: "d", symbol: 4 }],
    ["source", { id: "e1", term: "t", definition: "d", source: { page: 2 } }],
  ])("1.1b still invalidates a term whose %s has the wrong type and keeps it as written", (_field, term) => {
    const doc = { version: 1, terms: [term] };
    const { glossary, warnings } = parseGlossaryFile(text(doc));
    expect(glossary.terms).toEqual([]);
    expect(glossary.invalidTerms).toEqual([term]);
    expect(warnings.length).toBe(1);
    expect(JSON.parse(roundTrip(text(doc)))).toEqual(doc);
  });

  it("1.1b keeps unknown keys of a source next to termId", () => {
    const doc = { version: 1, terms: [{ id: "e1", term: "t", definition: "d", source: { paperId: "p", termId: "x", future: true } }] };
    expect(JSON.parse(roundTrip(text(doc)))).toEqual(doc);
  });
});

describe("generated and version", () => {
  const generated = {
    heuristics: 12, contentHash: "abc123", ai: { provider: "anthropic", model: "claude-haiku", at: "2026-12-01T10:00:00.000Z" },
  };

  it("1.1c reads generated", () => {
    const { glossary } = parseGlossaryFile(text({ version: 1, terms: [], generated }));
    expect(glossary.generated).toEqual(generated);
    expect(glossary.extra).toEqual({});
  });

  it("1.1c round-trips generated with heuristics only", () => {
    const original = text({ version: 1, terms: [], generated: { heuristics: 3 } });
    expect(parseGlossaryFile(original).glossary.generated).toEqual({ heuristics: 3 });
    expect(roundTrip(original)).toBe(original);
  });

  it("1.1c round-trips the full generated block byte for byte, after terms and before unknown keys", () => {
    const original = text({ version: 1, terms: [{ id: "e1", term: "t", definition: "d" }], generated, lang: "en" });
    expect(roundTrip(original)).toBe(original);
    expect(Object.keys(JSON.parse(roundTrip(original)))).toEqual(["version", "terms", "generated", "lang"]);
  });

  it("1.1c puts generated after terms and before unknown keys even when the input order differs", () => {
    const out = JSON.parse(roundTrip(text({ lang: "en", generated: { heuristics: 1 }, terms: [], version: 1 })));
    expect(Object.keys(out)).toEqual(["version", "terms", "generated", "lang"]);
  });

  it("1.1c writes no generated key when the file had none", () => {
    expect(JSON.parse(roundTrip(text({ version: 1, terms: [] })))).not.toHaveProperty("generated");
  });

  it("1.1c reads a file with version 2 as read-only", () => {
    expect(parseGlossaryFile(text({ version: 2, terms: [] })).readOnlyReason).toMatch(/version 2/);
  });

  it("1.1c reads version 1 as writable", () => {
    expect(parseGlossaryFile(text({ version: 1, terms: [] })).readOnlyReason).toBeUndefined();
  });

  it("A1 writes version 1", () => {
    expect(JSON.parse(roundTrip(text({ version: 1, terms: [] }))).version).toBe(1);
  });
});
