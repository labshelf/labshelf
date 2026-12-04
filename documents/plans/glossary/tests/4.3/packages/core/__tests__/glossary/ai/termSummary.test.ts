/** Verifies the term summary: extractive without a usable connection, an AI text citing the found sentences with one, and the fallback on failure. */
import { DEFAULT_AI_SETTINGS, type AiSettings } from "../../../src/ai/aiSettings";
import type { AiCredentialStore } from "../../../src/ai/credentials";
import type { AiFetch } from "../../../src/ai/aiClient";
import type { GlossaryAiDeps } from "../../../src/glossary/ai/refine";
import { summarizeTerm } from "../../../src/glossary/ai/termSummary";

const KEY_C1 = "sk-ant-SECRET-c1-0123456789";
const KEY_C2 = "sk-openai-SECRET-c2-9876543210";

const CONNECTIONS = [
  { id: "c1", provider: "anthropic", name: "anthropic" },
  { id: "c2", provider: "openai", name: "openai" },
];

const makeSettings = (): AiSettings =>
  ({ ...DEFAULT_AI_SETTINGS, connections: CONNECTIONS, glossary: { mode: "demand", connectionId: "c1", model: "my-model" } }) as unknown as AiSettings;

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

const FOUND = [
  { paperId: "paper-1", page: 4, text: "Dropout is a regularizer that zeroes units at random." },
  { paperId: "paper-2", page: 9, text: "We apply dropout after every dense layer." },
  { paperId: "paper-3", text: "Dropout rates above 0.5 hurt accuracy." },
];

function setup(keys: Record<string, string>, respond: (call: Call) => Response, found: typeof FOUND = FOUND) {
  const fetch = fakeFetch(respond);
  const searches: Array<[string, number]> = [];
  const deps: GlossaryAiDeps & { search(text: string, limit: number): Promise<typeof FOUND> } = {
    settings: async () => makeSettings(),
    credentials: memoryStore(keys),
    fetch,
    search: async (text, limit) => { searches.push([text, limit]); return found; },
  };
  return { deps, fetch, searches };
}

describe("summarizeTerm", () => {
  describe("without an AI summary", () => {
    it("4.3e searches the index for the term with a limit of 5", async () => {
      const { deps, searches } = setup({}, (call) => replyFor(call, "x"));
      await summarizeTerm(deps, "dropout");
      expect(searches).toEqual([["dropout", 5]]);
    });

    it("4.3e returns the best indexed sentence as the definition by extract when there is no key", async () => {
      const { deps, fetch } = setup({}, (call) => replyFor(call, "x"));
      const result = await summarizeTerm(deps, "dropout", { useAi: true });
      expect(result.by).toBe("extract");
      expect(result.definition).toBe(FOUND[0]!.text);
      expect(fetch.calls).toHaveLength(0);
    });

    it("4.3e returns the found sentences with their paper and page", async () => {
      const { deps } = setup({}, (call) => replyFor(call, "x"));
      const result = await summarizeTerm(deps, "dropout");
      expect(result.sentences).toEqual(FOUND);
    });

    it("4.3e stays extractive when useAi is not asked for, even with a key", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1 }, (call) => replyFor(call, "An AI text."));
      const result = await summarizeTerm(deps, "dropout");
      expect(result.by).toBe("extract");
      expect(result.definition).toBe(FOUND[0]!.text);
      expect(fetch.calls).toHaveLength(0);
    });

    it("4.3e stays extractive when useAi is false, even with a key", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1 }, (call) => replyFor(call, "An AI text."));
      const result = await summarizeTerm(deps, "dropout", { useAi: false });
      expect(result.by).toBe("extract");
      expect(fetch.calls).toHaveLength(0);
    });

    it("4.3e sends no request when the picked connection has no key, even if another connection has one", async () => {
      const { deps, fetch } = setup({ c2: KEY_C2 }, (call) => replyFor(call, "An AI text."));
      const result = await summarizeTerm(deps, "dropout", { useAi: true });
      expect(result.by).toBe("extract");
      expect(fetch.calls).toHaveLength(0);
    });
  });

  describe("with an AI summary", () => {
    it("4.3e returns the AI text by ai with the found sentences as citations", async () => {
      const { deps } = setup({ c1: KEY_C1 }, (call) => replyFor(call, "Dropout zeroes random units to regularize training [1][2]."));
      const result = await summarizeTerm(deps, "dropout", { useAi: true });
      expect(result.by).toBe("ai");
      expect(result.definition).toBe("Dropout zeroes random units to regularize training [1][2].");
      expect(result.sentences).toEqual(FOUND);
    });

    it("4.3e sends the term and the found sentences to the picked connection with its key", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1, c2: KEY_C2 }, (call) => replyFor(call, "Some text."));
      await summarizeTerm(deps, "dropout", { useAi: true });
      expect(fetch.calls).toHaveLength(1);
      expect(fetch.calls[0]?.url).toBe("https://api.anthropic.com/v1/messages");
      expect(JSON.stringify(fetch.calls[0]!.init.headers)).toContain(KEY_C1);
      expect(JSON.stringify(fetch.calls[0]!.init)).not.toContain(KEY_C2);
      const prompt = promptOf(fetch.calls[0]!);
      expect(prompt).toContain("dropout");
      for (const sentence of FOUND) expect(prompt).toContain(sentence.text);
    });

    it("4.3e asks for at most 40 words", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1 }, (call) => replyFor(call, "Some text."));
      await summarizeTerm(deps, "dropout", { useAi: true });
      expect(promptOf(fetch.calls[0]!)).toMatch(/\b40\b/);
    });

    it("4.3e uses the connection given in the options over the one in Settings", async () => {
      const { deps, fetch } = setup({ c1: KEY_C1, c2: KEY_C2 }, (call) => replyFor(call, "From the other connection."));
      const result = await summarizeTerm(deps, "dropout", { useAi: true, connectionId: "c2" });
      expect(result.by).toBe("ai");
      expect(result.definition).toBe("From the other connection.");
      expect(fetch.calls.map((c) => c.url)).toEqual(["https://api.openai.com/v1/chat/completions"]);
    });
  });

  describe("when the AI fails", () => {
    it("4.3e falls back to the best sentence by extract on an HTTP error", async () => {
      const { deps } = setup({ c1: KEY_C1 }, () => new Response("overloaded", { status: 529 }));
      const result = await summarizeTerm(deps, "dropout", { useAi: true });
      expect(result.by).toBe("extract");
      expect(result.definition).toBe(FOUND[0]!.text);
      expect(result.sentences).toEqual(FOUND);
    });

    it("4.3e falls back to extract when the network fails", async () => {
      const failing = (async () => { throw new Error("offline"); }) as AiFetch;
      const { deps } = setup({ c1: KEY_C1 }, (call) => replyFor(call, "x"));
      const result = await summarizeTerm({ ...deps, fetch: failing }, "dropout", { useAi: true });
      expect(result.by).toBe("extract");
      expect(result.definition).toBe(FOUND[0]!.text);
    });
  });
});
