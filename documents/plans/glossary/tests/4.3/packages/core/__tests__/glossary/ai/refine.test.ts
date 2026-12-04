/** Verifies the AI glossary refinement: sentence numbering, the prompt's candidate sentences, reply parsing, and refineGlossary's connection, merge and failure rules. */
import { DEFAULT_AI_SETTINGS, type AiSettings } from "../../../src/ai/aiSettings";
import type { AiCredentialStore } from "../../../src/ai/credentials";
import type { AiFetch } from "../../../src/ai/aiClient";
import { autoEntryId } from "../../../src/glossary/autoId";
import type { Glossary, GlossaryTerm } from "../../../src/glossary/entry";
import { buildRefinePrompt, numberSentences, parseRefineReply, refineGlossary, type GlossaryAiDeps } from "../../../src/glossary/ai/refine";

const KEY_C1 = "sk-ant-SECRET-c1-0123456789";
const KEY_C2 = "sk-openai-SECRET-c2-9876543210";

// The connection names equal their provider ids so "provider" reads the same either way.
const CONNECTIONS = [
  { id: "c1", provider: "anthropic", name: "anthropic" },
  { id: "c2", provider: "openai", name: "openai" },
];

function makeSettings(glossary: Record<string, unknown> = { mode: "demand", connectionId: "c1", model: "my-model" }): AiSettings {
  return { ...DEFAULT_AI_SETTINGS, connections: CONNECTIONS, glossary } as unknown as AiSettings;
}

function memoryStore(keys: Record<string, string>): AiCredentialStore {
  const map = new Map(Object.entries(keys));
  return {
    get: async (id) => map.get(id),
    set: async (id, key) => { map.set(id, key); },
    delete: async (id) => { map.delete(id); },
  };
}

interface Call { url: string; init: Parameters<AiFetch>[1] }
type Recorded = AiFetch & { calls: Call[] };

function fakeFetch(respond: (call: Call) => Response): Recorded {
  const calls: Call[] = [];
  const fn = (async (url, init) => { const call = { url, init }; calls.push(call); return respond(call); }) as Recorded;
  fn.calls = calls;
  return fn;
}

const anthropicReply = (text: string): Response => new Response(JSON.stringify({ content: [{ type: "text", text }] }));
const openaiReply = (content: string): Response => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }));
const replyFor = (call: Call, text: string): Response => (call.url.includes("/messages") ? anthropicReply(text) : openaiReply(text));

/** Every string of a request body, joined: the prompt wherever the provider format puts it. */
function promptOf(call: Call): string {
  const strings: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === "string") strings.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (typeof value === "object" && value !== null) Object.values(value).forEach(walk);
  };
  walk(JSON.parse(call.init.body ?? "{}"));
  return strings.join("\n");
}

const entryJson = (sentence: string, extra: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ term: "Step size", symbol: "\\eta", kind: "symbol", definition: "the optimizer step size", sentence, ...extra });
const entriesReply = (...entries: Record<string, unknown>[]): string => JSON.stringify({ entries });

const term = (fields: Partial<GlossaryTerm> & { id: string; term: string }): GlossaryTerm =>
  ({ definition: "d", extra: {}, ...fields }) as unknown as GlossaryTerm;
const glossaryOf = (terms: GlossaryTerm[], more: Record<string, unknown> = {}): Glossary =>
  ({ terms, invalidTerms: [], extra: {}, ...more }) as unknown as Glossary;

function setup(keys: Record<string, string>, respond: (call: Call) => Response, glossarySettings?: Record<string, unknown>) {
  const fetch = fakeFetch(respond);
  const deps: GlossaryAiDeps = { settings: async () => makeSettings(glossarySettings), credentials: memoryStore(keys), fetch };
  return { deps, fetch };
}

describe("numberSentences", () => {
  it("4.3a numbers sentences p<page>s<n> from 1 on each page", () => {
    const out = numberSentences([
      { page: 1, text: "First one here. Second one here." },
      { page: 4, text: "Third one here. Fourth one here." },
    ]);
    expect(out.map((s) => [s.id, s.page, s.text])).toEqual([
      ["p1s1", 1, "First one here."],
      ["p1s2", 1, "Second one here."],
      ["p4s1", 4, "Third one here."],
      ["p4s2", 4, "Fourth one here."],
    ]);
  });

  it("4.3a splits after period, question mark and exclamation mark followed by a capital", () => {
    const out = numberSentences([{ page: 1, text: "Does it work? Yes it does! Good result." }]);
    expect(out.map((s) => s.text)).toEqual(["Does it work?", "Yes it does!", "Good result."]);
  });

  it("4.3a keeps 'e.g.' and 'et al.' inside their sentence even before a capital", () => {
    const out = numberSentences([{ page: 1, text: "We use e.g. Adam here. Smith et al. Jones proposed it. Then we stop." }]);
    expect(out.map((s) => s.text)).toEqual(["We use e.g. Adam here.", "Smith et al. Jones proposed it.", "Then we stop."]);
    expect(out.map((s) => s.id)).toEqual(["p1s1", "p1s2", "p1s3"]);
  });

  it("4.3a keeps 'i.e.', 'Fig.' and 'Eq.' inside their sentence before a capital", () => {
    const out = numberSentences([{ page: 2, text: "The rate, i.e. Alpha, is small. See Fig. A and Eq. B for more. Done now." }]);
    expect(out.map((s) => s.text)).toEqual(["The rate, i.e. Alpha, is small.", "See Fig. A and Eq. B for more.", "Done now."]);
  });

  it("4.3a returns nothing for no pages", () => {
    expect(numberSentences([])).toEqual([]);
  });
});

describe("buildRefinePrompt", () => {
  const sentences = [
    { id: "p1s3", text: "The step size is defined as eta." },
    { id: "p2s7", text: "Momentum smooths the gradient." },
  ];

  it("4.3b contains each given sentence with its id", () => {
    const prompt = buildRefinePrompt(sentences, ["\\eta"]);
    for (const s of sentences) {
      expect(prompt).toContain(s.id);
      expect(prompt).toContain(s.text);
    }
  });

  it("4.3b contains the symbol list", () => {
    const prompt = buildRefinePrompt(sentences, ["\\eta", "\\sigma_t"]);
    expect(prompt).toContain("\\eta");
    expect(prompt).toContain("\\sigma_t");
  });

  it("4.3b asks for JSON only", () => {
    expect(buildRefinePrompt(sentences, [])).toMatch(/json/i);
  });

  it("4.3b copes with no symbols", () => {
    expect(() => buildRefinePrompt(sentences, [])).not.toThrow();
  });
});

describe("parseRefineReply", () => {
  const sentences = [
    { id: "p2s1", page: 2, text: "Let x be the input vector." },
    { id: "p3s4", page: 3, text: "SAM stands for Segment Anything Model." },
  ];
  const good = { term: "Input", symbol: "x", kind: "symbol", definition: "the input vector", sentence: "p2s1" };

  it("4.3c keeps an entry with a valid sentence id as origin ai with the sentence's page and quote", () => {
    const out = parseRefineReply(JSON.stringify({ entries: [good] }), "paper-1", sentences);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      term: "Input", symbol: "x", kind: "symbol", definition: "the input vector",
      origin: "ai", anchor: { page: 2, quote: "Let x be the input vector." },
    });
  });

  it("4.3c gives a kept entry confidence 0.7", () => {
    expect(parseRefineReply(JSON.stringify({ entries: [good] }), "paper-1", sentences)[0]?.confidence).toBe(0.7);
  });

  it("4.3c gives a kept entry the auto id of its kind and symbol with the ai- prefix", () => {
    const out = parseRefineReply(JSON.stringify({ entries: [good] }), "paper-1", sentences);
    expect(out[0]?.id).toMatch(/^ai-[0-9a-f]{12}$/);
    expect(out[0]?.id).toBe(autoEntryId("paper-1", "symbol", "x", 2).replace(/^auto-/, "ai-"));
  });

  it("4.3c keys an entry without a symbol by its term", () => {
    const entry = { term: "Segment Anything Model", kind: "abbreviation", definition: "a promptable segmenter", sentence: "p3s4" };
    const out = parseRefineReply(JSON.stringify({ entries: [entry] }), "paper-1", sentences);
    expect(out[0]?.id).toBe(autoEntryId("paper-1", "abbreviation", "Segment Anything Model", 3).replace(/^auto-/, "ai-"));
    expect(out[0]?.anchor).toMatchObject({ page: 3, quote: "SAM stands for Segment Anything Model." });
  });

  it("4.3c drops an entry whose sentence id is not in the list", () => {
    const out = parseRefineReply(JSON.stringify({ entries: [good, { ...good, term: "Ghost", sentence: "p9s9" }] }), "paper-1", sentences);
    expect(out.map((e) => e.term)).toEqual(["Input"]);
  });

  it("4.3c drops an entry without a sentence id", () => {
    const noSentence: Record<string, unknown> = { ...good };
    delete noSentence["sentence"];
    const out = parseRefineReply(JSON.stringify({ entries: [{ ...noSentence, term: "Lost" }, good] }), "paper-1", sentences);
    expect(out.map((e) => e.term)).toEqual(["Input"]);
  });

  it("4.3c drops an entry whose term is empty or not a string", () => {
    const out = parseRefineReply(JSON.stringify({ entries: [{ ...good, term: "" }, { ...good, term: 5 }, good] }), "paper-1", sentences);
    expect(out.map((e) => e.term)).toEqual(["Input"]);
  });

  it("4.3c drops an entry whose definition is empty or not a string", () => {
    const out = parseRefineReply(JSON.stringify({ entries: [{ ...good, definition: "" }, { ...good, definition: null }, good] }), "paper-1", sentences);
    expect(out.map((e) => e.definition)).toEqual(["the input vector"]);
  });

  it("4.3c parses a reply wrapped in a code fence", () => {
    const fenced = `\`\`\`json\n${JSON.stringify({ entries: [good] })}\n\`\`\``;
    expect(parseRefineReply(fenced, "paper-1", sentences).map((e) => e.term)).toEqual(["Input"]);
  });

  it("4.3c parses a reply wrapped in a plain code fence", () => {
    const fenced = `\`\`\`\n${JSON.stringify({ entries: [good] })}\n\`\`\``;
    expect(parseRefineReply(fenced, "paper-1", sentences)).toHaveLength(1);
  });

  it.each([
    ["prose", "I could not find any definitions, sorry."],
    ["an empty reply", ""],
    ["truncated JSON", "{\"entries\": [{\"term\": \"Inp"],
    ["entries that is not an array", JSON.stringify({ entries: 5 })],
    ["an object without entries", JSON.stringify({ other: [] })],
  ])("4.3c returns [] for %s", (_name, reply) => {
    expect(parseRefineReply(reply, "paper-1", sentences)).toEqual([]);
  });
});

describe("refineGlossary", () => {
  const pages = [{ page: 1, text: "The step size eta is defined as the update scale. Other words follow here." }];
  const SENTENCE_1 = "The step size eta is defined as the update scale.";
  const base = glossaryOf([]);

  describe("the connection", () => {
    it("4.3d returns ok false and sends no request when the picked connection has no key", async () => {
      const { deps, fetch } = setup({ c2: KEY_C2 }, (call) => replyFor(call, entriesReply(entryJson("p1s1"))));
      const result = await refineGlossary(deps, { paperId: "paper-1", pages, glossary: base });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toEqual(expect.any(String));
      expect(fetch.calls).toHaveLength(0);
    });

    it("4.3d never falls back to another connection that has a key", async () => {
      const { deps, fetch } = setup({ c2: KEY_C2 }, (call) => replyFor(call, entriesReply()));
      await refineGlossary(deps, { paperId: "paper-1", pages, glossary: base });
      expect(fetch.calls).toHaveLength(0);
    });

    it("4.3d uses the connection given in the input over the one in Settings", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1, c2: KEY_C2 }, (call) => replyFor(call, entriesReply()));
      const result = await refineGlossary(deps, { paperId: "paper-1", pages, glossary: base, connectionId: "c2" });
      expect(result.ok).toBe(true);
      expect(fetch.calls.map((c) => c.url)).toEqual(["https://api.openai.com/v1/chat/completions"]);
      for (const call of fetch.calls) expect(JSON.stringify(call.init)).not.toContain(KEY_C1);
    });

    it("4.3d refuses an input connection without a key even though Settings picks one with a key", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1 }, (call) => replyFor(call, entriesReply()));
      const result = await refineGlossary(deps, { paperId: "paper-1", pages, glossary: base, connectionId: "c2" });
      expect(result.ok).toBe(false);
      expect(fetch.calls).toHaveLength(0);
    });

    it("4.3d asks the model picked in Settings on the picked connection with its key", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1, c2: KEY_C2 }, (call) => replyFor(call, entriesReply()));
      await refineGlossary(deps, { paperId: "paper-1", pages, glossary: base });
      expect(fetch.calls).toHaveLength(1);
      expect(fetch.calls[0]?.url).toBe("https://api.anthropic.com/v1/messages");
      expect(JSON.parse(fetch.calls[0]!.init.body!).model).toBe("my-model");
      expect(JSON.stringify(fetch.calls[0]!.init.headers)).toContain(KEY_C1);
      expect(JSON.stringify(fetch.calls[0]!.init)).not.toContain(KEY_C2);
    });

    it("4.3d does not check the glossary mode: an off mode still refines when asked", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1 }, (call) => replyFor(call, entriesReply()), { mode: "off", connectionId: "c1", model: "my-model" });
      const result = await refineGlossary(deps, { paperId: "paper-1", pages, glossary: base });
      expect(result.ok).toBe(true);
      expect(fetch.calls).toHaveLength(1);
    });
  });

  describe("the request", () => {
    const filler = (from: number, to: number): string =>
      Array.from({ length: to - from + 1 }, (_, i) => `Plain filler zq${String(from + i).padStart(4, "0")} sentence.`).join(" ");
    const longPages = [
      { page: 1, text: `${filler(1, 100)} The symbol K is defined as value ck0001. Momentum smooths gradients mz0001. ${filler(101, 150)}` },
      { page: 2, text: "Let the loss be called L2 here. Trailing filler zq9999 sentence." },
    ];
    const withTerms = glossaryOf([
      term({ id: "u1", term: "Momentum", symbol: "\\eta", kind: "symbol" } as never),
      term({ id: "u2", term: "Sigma", symbol: "\\sigma" } as never),
    ]);

    it("4.3b sends cue sentences and sentences with a glossary term, with their ids", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1 }, (call) => replyFor(call, entriesReply()));
      await refineGlossary(deps, { paperId: "paper-1", pages: longPages, glossary: withTerms });
      const prompt = promptOf(fetch.calls[0]!);
      expect(prompt).toContain("The symbol K is defined as value ck0001.");
      expect(prompt).toContain("p1s101");
      expect(prompt).toContain("Momentum smooths gradients mz0001.");
      expect(prompt).toContain("p1s102");
      expect(prompt).toContain("Let the loss be called L2 here.");
      expect(prompt).toContain("p2s1");
    });

    it("4.3b leaves out sentences with no cue and no glossary term", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1 }, (call) => replyFor(call, entriesReply()));
      await refineGlossary(deps, { paperId: "paper-1", pages: longPages, glossary: withTerms });
      const prompt = promptOf(fetch.calls[0]!);
      expect(prompt).not.toContain("zq0001");
      expect(prompt).not.toContain("zq0100");
      expect(prompt).not.toContain("zq0150");
      expect(prompt).not.toContain("zq9999");
    });

    it("4.3b sends the current glossary's symbols", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1 }, (call) => replyFor(call, entriesReply()));
      await refineGlossary(deps, { paperId: "paper-1", pages: longPages, glossary: withTerms });
      const prompt = promptOf(fetch.calls[0]!);
      expect(prompt).toContain("\\eta");
      expect(prompt).toContain("\\sigma");
    });

    it("4.3b sends at most 200 sentences even when more have a cue", async () => {
      const many = Array.from({ length: 260 }, (_, i) => `The symbol K is defined as value ck${String(i).padStart(4, "0")}.`).join(" ");
      const { deps, fetch } = setup({ c1: KEY_C1 }, (call) => replyFor(call, entriesReply()));
      await refineGlossary(deps, { paperId: "paper-1", pages: [{ page: 1, text: many }], glossary: base });
      const sent = new Set(promptOf(fetch.calls[0]!).match(/ck\d{4}/g) ?? []);
      expect(sent.size).toBeGreaterThan(0);
      expect(sent.size).toBeLessThanOrEqual(200);
    });
  });

  describe("the result", () => {
    const user = term({ id: "user-1", term: "Epoch", definition: "one pass", origin: "user" } as never);
    const edited = term({ id: "ai-edited", term: "Batch", definition: "my wording", origin: "ai", edited: true } as never);
    const auto = term({ id: "auto-aaaaaaaaaaaa", term: "Loss", definition: "objective", origin: "auto" } as never);
    const oldAi = term({ id: "ai-old000000001", term: "Stale", definition: "old guess", origin: "ai" } as never);
    const existing = glossaryOf([user, edited, auto, oldAi], {
      generated: { heuristics: 4, contentHash: "abc123" },
      extra: { lang: "en" },
      invalidTerms: [{ broken: true }],
    });

    async function refine(reply: string, keys: Record<string, string> = { c1: KEY_C1 }) {
      const { deps, fetch } = setup(keys, (call) => replyFor(call, reply));
      const before = Date.now();
      const result = await refineGlossary(deps, { paperId: "paper-1", pages, glossary: existing });
      return { result, fetch, before, after: Date.now() };
    }

    it("4.3d returns ok true with the new ai entries anchored to their sentence", async () => {
      const { result } = await refine(entriesReply(entryJson("p1s1")));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const oldIds = new Set(existing.terms.map((t) => t.id));
      const added = result.glossary.terms.filter((t) => !oldIds.has(t.id));
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({ term: "Step size", origin: "ai", confidence: 0.7, anchor: { page: 1, quote: SENTENCE_1 } });
    });

    it("4.3d keeps user, edited and auto entries unchanged", async () => {
      const { result } = await refine(entriesReply(entryJson("p1s1")));
      if (!result.ok) throw new Error(result.reason);
      expect(result.glossary.terms).toContainEqual(user);
      expect(result.glossary.terms).toContainEqual(edited);
      expect(result.glossary.terms).toContainEqual(auto);
    });

    it("4.3d replaces previous ai entries that were not edited", async () => {
      const { result } = await refine(entriesReply(entryJson("p1s1")));
      if (!result.ok) throw new Error(result.reason);
      expect(result.glossary.terms.map((t) => t.id)).not.toContain("ai-old000000001");
      expect(result.glossary.terms).toHaveLength(4);
    });

    it("4.3d drops entries whose sentence id is unknown", async () => {
      const { result } = await refine(entriesReply(entryJson("p1s1"), entryJson("p9s9", { term: "Ghost", symbol: "g" })));
      if (!result.ok) throw new Error(result.reason);
      expect(result.glossary.terms.map((t) => t.term)).not.toContain("Ghost");
      expect(result.glossary.terms.map((t) => t.term)).toContain("Step size");
    });

    it("4.3d keeps the rest of the file: invalid terms, unknown keys and the heuristics part of generated", async () => {
      const { result } = await refine(entriesReply(entryJson("p1s1")));
      if (!result.ok) throw new Error(result.reason);
      expect(result.glossary.invalidTerms).toEqual([{ broken: true }]);
      expect(result.glossary.extra).toEqual({ lang: "en" });
      expect(result.glossary.generated).toMatchObject({ heuristics: 4, contentHash: "abc123" });
    });

    it("4.3d records generated.ai with the provider, the model and an ISO time", async () => {
      const { result, before, after } = await refine(entriesReply(entryJson("p1s1")));
      if (!result.ok) throw new Error(result.reason);
      const ai = result.glossary.generated?.ai;
      expect(ai).toMatchObject({ provider: "anthropic", model: "my-model" });
      expect(ai?.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
      const at = Date.parse(ai!.at);
      expect(at).toBeGreaterThanOrEqual(before - 1000);
      expect(at).toBeLessThanOrEqual(after + 1000);
    });

    it("4.3d reads a fenced reply", async () => {
      const { result } = await refine(`\`\`\`json\n${entriesReply(entryJson("p1s1"))}\n\`\`\``);
      if (!result.ok) throw new Error(result.reason);
      expect(result.glossary.terms.map((t) => t.term)).toContain("Step size");
    });
  });

  describe("a failed request", () => {
    it("4.3d returns ok false with a reason that does not contain the key", async () => {
      const { deps } = setup({ c1: KEY_C1 }, () => new Response(`invalid x-api-key ${KEY_C1}`, { status: 401 }));
      const result = await refineGlossary(deps, { paperId: "paper-1", pages, glossary: base });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.reason.length).toBeGreaterThan(0);
      expect(result.reason).not.toContain(KEY_C1);
    });

    it("4.3d returns ok false when the network fails, without the key", async () => {
      const failing = (async () => { throw new Error(`connect ECONNREFUSED while sending ${KEY_C1}`); }) as AiFetch;
      const deps: GlossaryAiDeps = { settings: async () => makeSettings(), credentials: memoryStore({ c1: KEY_C1 }), fetch: failing };
      const result = await refineGlossary(deps, { paperId: "paper-1", pages, glossary: base });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).not.toContain(KEY_C1);
    });
  });
});
