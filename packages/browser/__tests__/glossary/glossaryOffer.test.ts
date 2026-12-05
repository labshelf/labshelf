/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// The capture popup's AI glossary offer: asks in On demand mode, records the choice as a pending intent the reader reads on first open,
// runs without asking in Automatic, and Don't ask again turns the mode off.
jest.mock("../../src/platform", () => ({ bx: { storage: { local: { get: async () => ({}), set: async () => undefined } } } }));

import { DEFAULT_AI_SETTINGS, type AiConnection, type AiSettings } from "@labshelf/core";
import {
  GLOSSARY_AI_NOTICE_KEY, createGlossaryIntentStore, offerGlossaryAiInPopup, type GlossaryOfferDeps, type GlossaryStorage,
} from "../../src/glossary/glossaryOffer";

const anthropic: AiConnection = { id: "anthropic", provider: "anthropic", name: "Anthropic" };
const openai: AiConnection = { id: "openai", provider: "openai", name: "OpenAI at work" };

function memoryStorage(): GlossaryStorage & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  return {
    data,
    get: async (key: string) => (key in data ? { [key]: JSON.parse(JSON.stringify(data[key])) } : {}),
    set: async (items: Record<string, unknown>) => { Object.assign(data, JSON.parse(JSON.stringify(items))); },
  };
}

function setup(mode: AiSettings["glossary"]["mode"], connections: AiConnection[], keyed = connections.map((c) => c.id)) {
  let settings: AiSettings = { ...DEFAULT_AI_SETTINGS, connections, glossary: { mode } };
  const written: AiSettings[] = [];
  const storage = memoryStorage();
  const deps: GlossaryOfferDeps = {
    ai: {
      read: async () => settings,
      write: async (next) => { settings = next; written.push(next); },
      credentials: { get: async (id) => (keyed.includes(id) ? "key" : undefined), set: async () => undefined, delete: async () => undefined } as GlossaryOfferDeps["ai"]["credentials"],
    },
    storage,
    now: () => 1000,
  };
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  return { deps, storage, written, container, intents: createGlossaryIntentStore(storage) };
}

const button = (container: HTMLElement, label: string): HTMLButtonElement => {
  const found = [...container.querySelectorAll("button")].find((b) => b.textContent === label);
  if (!found) throw new Error(`no ${label} button`);
  return found;
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test("On demand with one keyed connection asks; Use AI records the intent with that connection", async () => {
  const { deps, container, intents } = setup("demand", [anthropic]);
  const done = offerGlossaryAiInPopup(deps, container, "p1");
  await flush();
  expect(container.textContent).toContain("Generate this paper's glossary with AI?");
  expect(container.querySelector("select")).toBeNull();
  button(container, "Use AI").click();
  await expect(done).resolves.toBe("use");
  expect(await intents.read("p1")).toEqual({ connectionId: "anthropic", at: 1000 });
});

test("Don't ask again sets the glossary mode off and records nothing", async () => {
  const { deps, container, intents, written } = setup("demand", [anthropic]);
  const done = offerGlossaryAiInPopup(deps, container, "p1");
  await flush();
  button(container, "Don't ask again").click();
  await expect(done).resolves.toBe("off");
  expect(written.at(-1)?.glossary.mode).toBe("off");
  expect(await intents.read("p1")).toBeUndefined();
  expect(container.textContent).not.toContain("Generate this paper's glossary");
});

test("Not now records nothing and removes the offer", async () => {
  const { deps, container, intents, written } = setup("demand", [anthropic]);
  const done = offerGlossaryAiInPopup(deps, container, "p1");
  await flush();
  button(container, "Not now").click();
  await expect(done).resolves.toBe("notNow");
  expect(written).toEqual([]);
  expect(await intents.read("p1")).toBeUndefined();
  expect(container.textContent).toBe("");
});

test("with two keyed connections the offer lists both by name and Use AI takes the picked one", async () => {
  const { deps, container, intents } = setup("demand", [anthropic, openai]);
  const done = offerGlossaryAiInPopup(deps, container, "p1");
  await flush();
  const select = container.querySelector("select")!;
  expect([...select.options].map((o) => o.textContent)).toEqual(["Anthropic", "OpenAI at work"]);
  select.value = "openai";
  button(container, "Use AI").click();
  await expect(done).resolves.toBe("use");
  expect((await intents.read("p1"))?.connectionId).toBe("openai");
});

test("Automatic records the intent without an offer", async () => {
  const { deps, container, intents } = setup("auto", [anthropic, openai], ["openai"]);
  await expect(offerGlossaryAiInPopup(deps, container, "p1")).resolves.toBe("auto");
  expect(container.querySelector("button")).toBeNull();
  expect((await intents.read("p1"))?.connectionId).toBe("openai");
});

test("mode off or no keyed connection offers nothing", async () => {
  const off = setup("off", [anthropic]);
  await expect(offerGlossaryAiInPopup(off.deps, off.container, "p1")).resolves.toBe("none");
  const unkeyed = setup("demand", [anthropic], []);
  await expect(offerGlossaryAiInPopup(unkeyed.deps, unkeyed.container, "p1")).resolves.toBe("none");
  expect(off.container.textContent).toBe("");
  expect(unkeyed.container.textContent).toBe("");
});

test("the first request tells once what is sent and to which connection", async () => {
  const { deps, container, storage } = setup("auto", [anthropic]);
  await offerGlossaryAiInPopup(deps, container, "p1");
  expect(container.textContent).toContain("sentences and symbols");
  expect(container.textContent).toContain("Anthropic");
  expect(storage.data[GLOSSARY_AI_NOTICE_KEY]).toBe(true);
  container.replaceChildren();
  await offerGlossaryAiInPopup(deps, container, "p2");
  expect(container.textContent).toBe("");
});

test("the intent store keeps one intent per paper and clears it", async () => {
  const intents = createGlossaryIntentStore(memoryStorage());
  await intents.record("a", "anthropic", 1);
  await intents.record("b", "openai", 2);
  await intents.clear("a");
  expect(await intents.read("a")).toBeUndefined();
  expect(await intents.read("b")).toEqual({ connectionId: "openai", at: 2 });
});
