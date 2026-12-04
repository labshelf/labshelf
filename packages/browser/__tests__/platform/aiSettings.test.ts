// Tests the browser's AI settings store: settings under their own key with the legacy keys' connections, keys by any connection id, and the
// reader's inline key going into the provider's connection with a record through the Helper.
const store: Record<string, unknown> = {};
jest.mock("webextension-polyfill", () => ({
  storage: {
    local: {
      get: async (key: string) => ({ [key]: store[key] }),
      set: async (items: Record<string, unknown>) => { Object.assign(store, JSON.parse(JSON.stringify(items))); },
    },
  },
}));

import type { AiKeyRecords } from "@labshelf/core";
import type { ILatexHelper } from "@labshelf/core/helper";
import { readAiSettings, saveProviderKey, todayIso, writeAiSettings } from "../../src/platform/aiSettings";
import { createAiCredentialStore } from "../../src/platform/settings";

beforeEach(() => { for (const key of Object.keys(store)) delete store[key]; });

function fakeHelper(capabilities: string[]) {
  let records: AiKeyRecords = { records: [] };
  const status = { state: "ready" as const, helperVersion: "1", host: "helper" as const, tex: { source: "none" as const, complete: false }, capabilities };
  const raw = { status: () => status, aiKeyRecordsRead: jest.fn(async () => records), aiKeyRecordsWrite: jest.fn(async (next: AiKeyRecords) => { records = next; return next; }) };
  return { helper: raw as unknown as ILatexHelper, raw, records: () => records };
}

describe("browser AI settings store", () => {
  it("reads defaults, and a connection for each legacy key", async () => {
    expect((await readAiSettings()).connections).toEqual([]);
    store["labshelf.aiKeys"] = { anthropic: "sk-ant-x", openai: "" };
    expect((await readAiSettings()).connections).toEqual([{ id: "anthropic", provider: "anthropic", name: "Anthropic" }]);
  });

  it("writes the settings normalized under labshelf.aiSettings", async () => {
    const settings = await readAiSettings();
    await writeAiSettings({ ...settings, localOnly: true, connections: [{ id: "g", provider: "gemini", name: "Gemini" }] });
    expect(store["labshelf.aiSettings"]).toMatchObject({ localOnly: true, connections: [{ id: "g", provider: "gemini", name: "Gemini" }] });
    expect((await readAiSettings()).localOnly).toBe(true);
  });

  it("keeps keys by any connection id and the legacy ids", async () => {
    store["labshelf.aiKeys"] = { openai: "sk-old" };
    const credentials = createAiCredentialStore();
    await credentials.set("custom-2", "sk-or-1");
    expect(await credentials.get("openai")).toBe("sk-old");
    expect(await credentials.get("custom-2")).toBe("sk-or-1");
    await credentials.delete("openai");
    expect(store["labshelf.aiKeys"]).toEqual({ "custom-2": "sk-or-1" });
  });

  it("stores the reader's key in a new connection of its provider and records it through the Helper", async () => {
    const fake = fakeHelper(["aiKeyRecords"]);
    const connection = await saveProviderKey("anthropic", "sk-ant-new", fake.helper);
    expect(connection).toEqual({ id: "anthropic", provider: "anthropic", name: "Anthropic" });
    expect((await readAiSettings()).connections).toEqual([connection]);
    expect(store["labshelf.aiKeys"]).toEqual({ anthropic: "sk-ant-new" });
    expect(fake.records()).toEqual({ records: [{ provider: "anthropic", app: "browser", addedOn: todayIso() }] });
  });

  it("reuses the provider's connection and writes no record without the Helper's capability", async () => {
    await writeAiSettings({ ...(await readAiSettings()), connections: [{ id: "openai-2", provider: "openai", name: "Work" }] });
    const fake = fakeHelper(["ocr"]);
    expect((await saveProviderKey("openai", "sk-1", fake.helper)).id).toBe("openai-2");
    expect(store["labshelf.aiKeys"]).toEqual({ "openai-2": "sk-1" });
    expect(fake.raw.aiKeyRecordsWrite).not.toHaveBeenCalled();
  });
});
