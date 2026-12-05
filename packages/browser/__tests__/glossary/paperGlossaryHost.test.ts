// The browser reader's glossary port: the glossary built from the PDF text on first open, then refined with AI when the capture
// popup left a pending intent for the paper or the glossary mode is Automatic.
jest.mock("../../src/platform", () => ({ bx: { storage: { local: { get: async () => ({}), set: async () => undefined } } } }));

import { DEFAULT_AI_SETTINGS, type AiConnection, type AiSettings, type PaperRecord, type PdfOpener } from "@labshelf/core";
import { createGlossaryIntentStore, type GlossaryStorage } from "../../src/glossary/glossaryOffer";
import { createBrowserPaperGlossaryPort, type BrowserPaperGlossaryDeps } from "../../src/glossary/paperGlossaryHost";

const anthropic: AiConnection = { id: "anthropic", provider: "anthropic", name: "Anthropic" };
const openai: AiConnection = { id: "openai", provider: "openai", name: "OpenAI" };
const PAGE_TEXT = "We call a graph planar if it can be drawn without crossings. Let n denote the number of vertices.";

function memoryStorage(): GlossaryStorage {
  const data: Record<string, unknown> = {};
  return {
    get: async (key: string) => (key in data ? { [key]: JSON.parse(JSON.stringify(data[key])) } : {}),
    set: async (items: Record<string, unknown>) => { Object.assign(data, JSON.parse(JSON.stringify(items))); },
  };
}

const opener: PdfOpener = {
  open: async () => ({
    numPages: 1,
    getPage: async () => ({ getTextContent: async () => ({ items: [{ str: PAGE_TEXT, transform: [1, 0, 0, 1, 0, 700] }] }) }),
    destroy: async () => undefined,
  }) as unknown as Awaited<ReturnType<PdfOpener["open"]>>,
};

function setup(mode: AiSettings["glossary"]["mode"], opts: { fetchFails?: boolean } = {}) {
  const files = new Map<string, string | Uint8Array>([["Papers/a/paper.pdf", new Uint8Array([1, 2, 3])]]);
  const record = { id: "a", path: "Papers/a", title: "A", citeKey: "a2024" } as PaperRecord;
  const settings: AiSettings = { ...DEFAULT_AI_SETTINGS, connections: [anthropic, openai], glossary: { mode } };
  const fetch = jest.fn(async (url: string) => {
    if (opts.fetchFails) throw new Error("network down");
    return new Response(JSON.stringify(url.includes("anthropic")
      ? { content: [{ type: "text", text: "{\"entries\":[]}" }] }
      : { choices: [{ message: { content: "{\"entries\":[]}" } }] }), { status: 200, headers: { "content-type": "application/json" } });
  });
  const notify = jest.fn();
  const intents = createGlossaryIntentStore(memoryStorage());
  const deps: BrowserPaperGlossaryDeps = {
    fs: {
      exists: async (path: string) => files.has(path),
      readText: async (path: string) => String(files.get(path)),
      writeText: async (path: string, text: string) => { files.set(path, text); },
      readFile: async (path: string) => files.get(path) as Uint8Array,
    },
    recordOf: async (id) => (id === "a" ? record : undefined),
    pdfOpener: opener,
    ai: { settings: async () => settings, credentials: { get: async () => "sk-test", set: async () => undefined, delete: async () => undefined } as BrowserPaperGlossaryDeps["ai"]["credentials"], fetch },
    intents,
    notify,
    logger: { log: async () => undefined, error: async () => undefined } as unknown as BrowserPaperGlossaryDeps["logger"],
  };
  return { port: createBrowserPaperGlossaryPort(deps), files, fetch, notify, intents };
}

test("opening a paper without a glossary generates it from the PDF text", async () => {
  const { port, files, fetch } = setup("demand");
  expect((await port.read("a")).glossary.generated).toBeUndefined();
  await expect(port.generate("a", false)).resolves.toBe("written");
  expect(files.has("Papers/a/glossary.json")).toBe(true);
  expect((await port.read("a")).glossary.generated).toBeDefined();
  expect(fetch).not.toHaveBeenCalled();
});

test("a pending intent refines the new glossary with its connection and is cleared", async () => {
  const { port, fetch, intents } = setup("demand");
  await intents.record("a", "openai", 1);
  await port.generate("a", false);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]![0]).toContain("openai");
  expect((await port.read("a")).glossary.generated?.ai?.provider).toBe("openai");
  expect(await intents.read("a")).toBeUndefined();
});

test("Automatic refines on first open without an intent", async () => {
  const { port, fetch } = setup("auto");
  await port.generate("a", false);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]![0]).toContain("anthropic");
});

test("Regenerate never refines and mode Off drops the intent", async () => {
  const auto = setup("auto");
  await auto.port.generate("a", true);
  expect(auto.fetch).not.toHaveBeenCalled();
  const off = setup("off");
  await off.intents.record("a", "anthropic", 1);
  await off.port.generate("a", false);
  expect(off.fetch).not.toHaveBeenCalled();
  expect(await off.intents.read("a")).toBeUndefined();
});

test("a failed refinement is shown once through the reader notice and the glossary stays", async () => {
  const { port, notify, intents } = setup("demand", { fetchFails: true });
  await intents.record("a", "anthropic", 1);
  await expect(port.generate("a", false)).resolves.toBe("written");
  expect(notify).toHaveBeenCalledTimes(1);
  expect(String(notify.mock.calls[0]![0])).toContain("network down");
  expect((await port.read("a")).glossary.generated?.ai).toBeUndefined();
  expect(await intents.read("a")).toBeUndefined();
});

test("refine is offered only while a keyed connection exists and the mode is not off", async () => {
  const demand = setup("demand");
  await demand.port.read("a");
  expect(demand.port.refine).toBeDefined();
  const off = setup("off");
  await off.port.read("a");
  expect(off.port.refine).toBeUndefined();
});
