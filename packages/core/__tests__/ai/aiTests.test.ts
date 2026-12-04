// The AI settings' Test buttons: their statuses in words for a working, failing or unusable connection.
import type { AiFetch } from "../../src/ai/aiClient";
import { sampleEquationPng, testAiConnection, testEmbedding, testPix2texReply, testReadImagesAi } from "../../src/ai/aiTests";
import { DEFAULT_AI_SETTINGS, type AiConnection, type AiSettings } from "../../src/ai/aiSettings";

const KEY = "sk-SECRET-0123456789";
const openai: AiConnection = { id: "openai", provider: "openai", name: "OpenAI" };
const reply = (body: unknown, status = 200): AiFetch => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const chat = (content: string): AiFetch => reply({ choices: [{ message: { content } }] });
const keys = (map: Record<string, string>) => ({ get: async (id: string) => map[id], set: async () => {}, delete: async () => {} });
const withOpenai: AiSettings = { ...DEFAULT_AI_SETTINGS, connections: [openai] };

describe("testAiConnection", () => {
  it("counts the models, or names the HTTP status without the key", async () => {
    expect(await testAiConnection(openai, KEY, reply({ data: [{ id: "a" }, { id: "b" }] }))).toEqual({ status: { text: "Works · 2 models", tone: "ok" }, models: ["a", "b"] });
    const failed = await testAiConnection(openai, KEY, reply(`invalid key ${KEY}`, 401));
    expect(failed.status.tone).toBe("error");
    expect(failed.status.text).toContain("HTTP 401");
    expect(failed.status.text).not.toContain(KEY);
    expect((await testAiConnection(openai, undefined, reply({}))).status.text).toBe("This connection has no key");
  });
});

describe("testReadImagesAi", () => {
  it("accepts the sample's LaTeX and shows a wrong answer", async () => {
    expect(await testReadImagesAi(withOpenai, keys({ openai: KEY }), chat("$$E = m c^{2}$$"))).toEqual({ text: "Read the sample: E = m c^{2}", tone: "ok" });
    const wrong = await testReadImagesAi(withOpenai, keys({ openai: KEY }), chat("I see a cat"));
    expect(wrong).toEqual({ text: "The model answered, but not with the sample's LaTeX: I see a cat", tone: "error" });
  });

  it("says why the method cannot run", async () => {
    expect((await testReadImagesAi(DEFAULT_AI_SETTINGS, keys({}), chat("x"))).text).toBe("Add a connection first");
    expect((await testReadImagesAi(withOpenai, keys({}), chat("x"))).text).toBe("This connection has no key");
    expect((await testReadImagesAi({ ...withOpenai, localOnly: true }, keys({ openai: KEY }), chat("x"))).text)
      .toBe("Local only is on and this connection is not on this machine");
    const custom: AiConnection = { id: "c", provider: "custom", name: "Box", baseUrl: "http://localhost:1234/v1" };
    expect((await testReadImagesAi({ ...DEFAULT_AI_SETTINGS, connections: [custom] }, keys({}), chat("x"))).text).toBe("Pick a model");
  });
});

describe("testPix2texReply", () => {
  it("reads the sample PNG and judges the reply", async () => {
    let given: Uint8Array | undefined;
    expect(await testPix2texReply(async (png) => { given = png; return "E=mc^2"; })).toEqual({ text: "Read the sample", tone: "ok" });
    expect(given).toEqual(sampleEquationPng());
    expect((await testPix2texReply(async () => undefined)).tone).toBe("error");
    expect((await testPix2texReply(async () => { throw new Error("no python"); })).text).toContain("no python");
  });
});

describe("testEmbedding", () => {
  it("counts the dimensions, and refuses Anthropic", async () => {
    const vectors = reply({ data: [{ index: 0, embedding: [1, 0, 0, 0] }, { index: 1, embedding: [0, 1, 0, 0] }] });
    expect(await testEmbedding(withOpenai, keys({ openai: KEY }), vectors)).toEqual({ text: "Works · 4 dimensions", tone: "ok" });
    const anthropic: AiConnection = { id: "anthropic", provider: "anthropic", name: "Anthropic" };
    const settings = { ...DEFAULT_AI_SETTINGS, connections: [anthropic], similar: { ...DEFAULT_AI_SETTINGS.similar, model: "m" } };
    expect((await testEmbedding(settings, keys({ anthropic: KEY }), vectors)).text).toContain("Anthropic has no embedding API");
  });
});
