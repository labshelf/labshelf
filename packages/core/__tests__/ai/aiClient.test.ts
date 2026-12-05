// The AI client: model lists per provider, the vision request formats, embeddings and the connection embedding provider, the key kept out of errors.
import { askAiText, askAiVision, createConnectionEmbeddingProvider, embedAiTexts, listAiModels, listKeyedConnections, resolveAiUseWithKeys, type AiFetch } from "../../src/ai/aiClient";
import { DEFAULT_AI_SETTINGS, type AiConnection } from "../../src/ai/aiSettings";

const KEY = "sk-SECRET-0123456789";
const anthropic: AiConnection = { id: "anthropic", provider: "anthropic", name: "Anthropic" };
const openai: AiConnection = { id: "openai", provider: "openai", name: "OpenAI" };
const gemini: AiConnection = { id: "gemini", provider: "gemini", name: "Gemini" };
const local: AiConnection = { id: "ollama", provider: "custom", name: "Ollama", baseUrl: "http://localhost:11434/v1" };

type Call = { url: string; init: Parameters<AiFetch>[1] };
function fakeFetch(respond: (call: Call) => Response): AiFetch & { calls: Call[] } {
  const calls: Call[] = [];
  return Object.assign(async (url: string, init: Call["init"]) => { calls.push({ url, init }); return respond({ url, init }); }, { calls });
}
const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status });

describe("listAiModels", () => {
  it("asks Anthropic with x-api-key and its version header", async () => {
    const fetch = fakeFetch(() => json({ data: [{ id: "claude-a" }, { id: "claude-b" }] }));
    expect(await listAiModels(anthropic, KEY, fetch)).toEqual(["claude-a", "claude-b"]);
    expect(fetch.calls[0]!.url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/models/);
    expect(fetch.calls[0]!.init).toMatchObject({ method: "GET", headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01" } });
  });

  it("asks others with a bearer header only when a key is given, and drops Gemini's models/ prefix", async () => {
    const fetch = fakeFetch(() => json({ data: [{ id: "models/gemini-x" }, { nope: 1 }] }));
    expect(await listAiModels(gemini, KEY, fetch)).toEqual(["gemini-x"]);
    expect(fetch.calls[0]!.url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/models");
    expect(fetch.calls[0]!.init.headers["authorization"]).toBe(`Bearer ${KEY}`);
    await listAiModels(local, undefined, fetch);
    expect(fetch.calls[1]!.url).toBe("http://localhost:11434/v1/models");
    expect(fetch.calls[1]!.init.headers).toEqual({});
  });

  it("throws with the HTTP status and a redacted body", async () => {
    const error = await listAiModels(openai, KEY, fakeFetch(() => new Response(`bad key ${KEY}`, { status: 401 }))).catch((e: Error & { status?: number }) => e);
    expect(error.status).toBe(401);
    expect(error.message).toContain("HTTP 401");
    expect(error.message).not.toContain(KEY);
  });
});

describe("askAiVision", () => {
  const PNG = new Uint8Array([1, 2, 3]);
  const ask = { prompt: "read it", maxTokens: 10 };

  it("uses the Anthropic Messages API with the picked model", async () => {
    const fetch = fakeFetch(() => json({ content: [{ type: "text", text: "x" }, { type: "text", text: "^2" }] }));
    expect(await askAiVision(anthropic, KEY, "claude-z", PNG, ask, fetch)).toBe("x^2");
    expect(fetch.calls[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    expect(JSON.parse(fetch.calls[0]!.init.body!)).toMatchObject({ model: "claude-z", max_tokens: 10 });
  });

  it("uses Chat Completions at the connection's base for Gemini and custom connections", async () => {
    const fetch = fakeFetch(() => json({ choices: [{ message: { content: "y" } }] }));
    expect(await askAiVision(local, undefined, "llava", PNG, ask, fetch)).toBe("y");
    expect(await askAiVision(gemini, KEY, "gemini-x", PNG, ask, fetch)).toBe("y");
    expect(fetch.calls.map((c) => c.url)).toEqual(["http://localhost:11434/v1/chat/completions", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"]);
    expect(JSON.parse(fetch.calls[1]!.init.body!).messages[0].content[1].image_url.url).toBe("data:image/png;base64,AQID");
  });

  it("times out without retrying", async () => {
    const fetch: AiFetch & { calls: number } = Object.assign(
      (_url: string, init: Call["init"]) => { fetch.calls++; return new Promise<Response>((_r, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))); },
      { calls: 0 });
    await expect(askAiVision(openai, KEY, "m", PNG, ask, fetch, undefined, 20)).rejects.toThrow(/timed out/);
    expect(fetch.calls).toBe(1);
  });
});

describe("askAiText", () => {
  const ask = { prompt: "define it", system: "be brief", maxTokens: 20 };

  it("posts the Anthropic text body with the system field and joins the text blocks", async () => {
    const fetch = fakeFetch(() => json({ content: [{ type: "text", text: "a " }, { type: "tool_use" }, { type: "text", text: "b" }] }));
    expect(await askAiText(anthropic, KEY, "claude-z", ask, fetch)).toBe("a b");
    const call = fetch.calls[0]!;
    expect(call.url).toBe("https://api.anthropic.com/v1/messages");
    expect(call.init).toMatchObject({ method: "POST", headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01" } });
    expect(JSON.parse(call.init.body!)).toEqual({ model: "claude-z", max_tokens: 20, system: "be brief", messages: [{ role: "user", content: "define it" }] });
  });

  it("omits the Anthropic system field when there is none", async () => {
    const fetch = fakeFetch(() => json({ content: [] }));
    expect(await askAiText(anthropic, KEY, "m", { prompt: "p", maxTokens: 5 }, fetch)).toBe("");
    expect(JSON.parse(fetch.calls[0]!.init.body!)).toEqual({ model: "m", max_tokens: 5, messages: [{ role: "user", content: "p" }] });
  });

  it("posts Chat Completions with a system and a user message and returns the first choice", async () => {
    const fetch = fakeFetch(() => json({ choices: [{ message: { content: "hello" } }] }));
    expect(await askAiText(openai, KEY, "gpt-z", ask, fetch)).toBe("hello");
    const call = fetch.calls[0]!;
    expect(call.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(call.init.headers["authorization"]).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(call.init.body!)).toEqual({ model: "gpt-z", max_tokens: 20, messages: [{ role: "system", content: "be brief" }, { role: "user", content: "define it" }] });
    await askAiText(local, undefined, "m", { prompt: "p", maxTokens: 5 }, fetch);
    expect(fetch.calls[1]!.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(fetch.calls[1]!.init.headers["authorization"]).toBeUndefined();
    expect(JSON.parse(fetch.calls[1]!.init.body!).messages).toEqual([{ role: "user", content: "p" }]);
  });

  it("rejects an HTTP error with the key redacted", async () => {
    const error = await askAiText(openai, KEY, "m", ask, fakeFetch(() => new Response(`bad key ${KEY}`, { status: 401 }))).catch((e: Error & { status?: number }) => e);
    expect(error.name).toBe("AiRequestError");
    expect(error.status).toBe(401);
    expect(error.message).toContain("HTTP 401");
    expect(error.message).not.toContain(KEY);
  });
});

describe("embeddings", () => {
  const vectors = (texts: string[]) => json({ data: texts.map((_t, index) => ({ index, embedding: [index, 1, 0] })).reverse() });

  it("posts to {base}/embeddings and returns vectors in input order", async () => {
    const fetch = fakeFetch((call) => vectors(JSON.parse(call.init.body!).input));
    const out = await embedAiTexts(local, undefined, "nomic", ["a", "b"], fetch);
    expect(fetch.calls[0]!.url).toBe("http://localhost:11434/v1/embeddings");
    expect(out.map((v) => Array.from(v))).toEqual([[0, 1, 0], [1, 1, 0]]);
  });

  it("refuses Anthropic clearly", async () => {
    await expect(embedAiTexts(anthropic, KEY, "m", ["a"], fakeFetch(() => json({})))).rejects.toThrow("Anthropic has no embedding API");
  });

  it("the provider batches by 64, learns its dimensions from the first reply and has a stable model id", async () => {
    const fetch = fakeFetch((call) => vectors(JSON.parse(call.init.body!).input));
    const provider = createConnectionEmbeddingProvider({ connection: openai, key: KEY, model: "text-embedding-3-small", fetch });
    expect(provider.dimensions).toBe(0);
    expect(provider.modelId).toBe("openai:https://api.openai.com/v1/text-embedding-3-small");
    expect(await provider.embed(Array.from({ length: 130 }, (_v, i) => `t${i}`))).toHaveLength(130);
    expect(fetch.calls.map((c) => JSON.parse(c.init.body!).input.length)).toEqual([64, 64, 2]);
    expect(provider.dimensions).toBe(3);
  });
});

describe("resolveAiUseWithKeys", () => {
  it("returns the picked connection with its key, or the reason it is unusable", async () => {
    const settings = { ...DEFAULT_AI_SETTINGS, connections: [anthropic, openai] };
    const credentials = { get: async (id: string) => (id === "openai" ? KEY : undefined), set: async () => {}, delete: async () => {} };
    expect(await resolveAiUseWithKeys(settings, {}, credentials, { openai: "gpt" })).toEqual({ connection: openai, model: "gpt", key: KEY });
    expect(await resolveAiUseWithKeys(settings, { connectionId: "anthropic" }, credentials, {})).toBe("noKey");
  });
});

describe("listKeyedConnections", () => {
  const credentials = { get: async (id: string) => (id === "openai" || id === "anthropic" || id === "ollama" ? KEY : id === "gemini" ? "  " : undefined), set: async () => {}, delete: async () => {} };

  it("lists only the connections with a key, in settings order", async () => {
    const settings = { ...DEFAULT_AI_SETTINGS, connections: [openai, gemini, anthropic, { ...local, id: "nokey" }] };
    expect(await listKeyedConnections(settings, credentials)).toEqual([openai, anthropic]);
  });

  it("keeps only local connections when local only is on", async () => {
    const settings = { ...DEFAULT_AI_SETTINGS, localOnly: true, connections: [openai, local] };
    expect(await listKeyedConnections(settings, credentials)).toEqual([local]);
    expect(await listKeyedConnections({ ...settings, connections: [openai] }, credentials)).toEqual([]);
  });
});
