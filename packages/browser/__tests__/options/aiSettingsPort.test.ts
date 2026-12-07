/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Tests how the browser's AI settings ask for a provider's origin: requestProviderAccess maps a base URL to one origin pattern and asks the
// browser before anything else, and a provider test whose origin is refused makes no fetch and says what is missing.
const store: Record<string, unknown> = {};
const request = jest.fn<Promise<boolean>, [unknown]>();
const FIXED_HOSTS = ["https://api.crossref.org/*", "https://api.unpaywall.org/*", "https://api.openalex.org/*", "https://openlibrary.org/*"];
jest.mock("webextension-polyfill", () => ({
  storage: {
    local: {
      get: async (key: string) => ({ [key]: store[key] }),
      set: async (items: Record<string, unknown>) => { Object.assign(store, JSON.parse(JSON.stringify(items))); },
      remove: async (key: string) => { delete store[key]; },
    },
    onChanged: { addListener: () => undefined, removeListener: () => undefined },
  },
  permissions: {
    contains: async () => false,
    request: (query: unknown) => request(query),
    onAdded: { addListener: () => undefined, removeListener: () => undefined },
    onRemoved: { addListener: () => undefined, removeListener: () => undefined },
  },
  runtime: { getManifest: () => ({ host_permissions: FIXED_HOSTS }) },
}));

// Whether the page runs on the website (runsOnSite); a test turns it on for the site cases.
const mockSite = { on: false };
jest.mock("../../src/platform/extensionPort", () => ({
  ...jest.requireActual("../../src/platform/extensionPort"),
  runsOnSite: () => mockSite.on,
}));

import { createBrowserAiSettings, requestProviderAccess } from "../../src/options/aiSettingsPort";

const logger = { log: async () => undefined, error: async () => undefined };
const fetchMock = jest.fn();

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
  mockSite.on = false;
  request.mockReset();
  request.mockResolvedValue(true);
  fetchMock.mockReset();
  fetchMock.mockRejectedValue(new Error("offline"));
  (globalThis as { fetch?: unknown }).fetch = fetchMock;
});

/** A browser with one custom connection and its key, so a test of it needs nothing else. */
function openWithConnection(baseUrl: string) {
  store["labshelf.aiSettings"] = { connections: [{ id: "custom", provider: "custom", name: "Mine", baseUrl }] };
  store["labshelf.aiKeys"] = { custom: "sk-test" };
  return createBrowserAiSettings({ logger, changed: () => undefined });
}

describe("requestProviderAccess", () => {
  it("set.b asks for the provider's origin before the returned promise is awaited", async () => {
    const pending = requestProviderAccess("https://api.example.com/v1");
    // Synchronous: the call is recorded before anything awaits.
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ origins: ["https://api.example.com/*"] });
    await pending;
  });

  it("set.b resolves true when the browser grants the origin", async () => {
    await expect(requestProviderAccess("https://api.example.com/v1")).resolves.toBe(true);
  });

  it("set.b resolves false when the browser refuses the origin", async () => {
    request.mockResolvedValue(false);
    await expect(requestProviderAccess("https://api.example.com/v1")).resolves.toBe(false);
  });

  it("set.b resolves false when the request rejects", async () => {
    request.mockRejectedValue(new Error("not from a user gesture"));
    await expect(requestProviderAccess("https://api.example.com/v1")).resolves.toBe(false);
  });

  it("set.b requests http://localhost:11434/* for Ollama", async () => {
    await expect(requestProviderAccess("http://localhost:11434")).resolves.toBe(true);
    expect(request).toHaveBeenCalledWith({ origins: ["http://localhost:11434/*"] });
  });

  it("set.b requests the origin of a base URL that has a path and keeps its port", async () => {
    await requestProviderAccess("http://localhost:11434/v1/chat");
    expect(request).toHaveBeenCalledWith({ origins: ["http://localhost:11434/*"] });
  });

  it("set.b resolves true without a request for a host the manifest already grants", async () => {
    await expect(requestProviderAccess("https://api.crossref.org/works")).resolves.toBe(true);
    expect(request).not.toHaveBeenCalled();
  });
});

describe("a provider test in the browser's AI settings", () => {
  it("set.c makes no fetch and reports the needs-access message when the origin request is refused", async () => {
    request.mockResolvedValue(false);
    // The refusal the test path meets is the one requestProviderAccess maps to false.
    await expect(requestProviderAccess("https://openrouter.ai/api/v1")).resolves.toBe(false);
    request.mockClear();
    const ai = openWithConnection("https://openrouter.ai/api/v1");
    await ai.run({ op: "test", target: "connection:custom" });
    expect(request).toHaveBeenCalledWith({ origins: ["https://openrouter.ai/*"] });
    expect(fetchMock).not.toHaveBeenCalled();
    const status = (await ai.snapshot()).tests["connection:custom"];
    expect(status).toEqual({ text: "LabShelf needs access to https://openrouter.ai to reach this provider.", tone: "error" });
  });

  it("set.c reports the needs-access message when the origin request rejects", async () => {
    request.mockRejectedValue(new Error("denied"));
    await expect(requestProviderAccess("https://openrouter.ai/api/v1")).resolves.toBe(false);
    request.mockClear();
    const ai = openWithConnection("https://openrouter.ai/api/v1");
    await ai.run({ op: "test", target: "connection:custom" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await ai.snapshot()).tests["connection:custom"]?.text).toBe("LabShelf needs access to https://openrouter.ai to reach this provider.");
  });

  it("set.c fetches the provider once the origin is granted, for Ollama on localhost too", async () => {
    await expect(requestProviderAccess("http://localhost:11434/v1")).resolves.toBe(true);
    request.mockClear();
    const ai = openWithConnection("http://localhost:11434/v1");
    await ai.run({ op: "test", target: "connection:custom" });
    expect(request).toHaveBeenCalledWith({ origins: ["http://localhost:11434/*"] });
    expect(fetchMock).toHaveBeenCalled();
    expect(String(fetchMock.mock.calls[0]![0])).toContain("http://localhost:11434/");
    expect((await ai.snapshot()).tests["connection:custom"]?.text).not.toContain("needs access");
  });
});

describe("a custom connection on the website", () => {
  const CUSTOM_STATUS = { text: "Custom endpoints need the LabShelf extension or the Helper on labshelf.org.", tone: "error" };

  it("10.5 a test of a custom endpoint makes no fetch and says custom endpoints need the extension or the Helper", async () => {
    mockSite.on = true;
    const ai = openWithConnection("https://openrouter.ai/api/v1");
    await ai.run({ op: "test", target: "connection:custom" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await ai.snapshot()).tests["connection:custom"]).toEqual(CUSTOM_STATUS);
  });

  it("10.5 the snapshot shows the status for a saved custom connection before any test, Ollama included", async () => {
    mockSite.on = true;
    const ai = openWithConnection("http://localhost:11434/v1");
    expect((await ai.snapshot()).tests["connection:custom"]).toEqual(CUSTOM_STATUS);
  });

  it("10.5 a custom base URL on a preset origin is reachable under the CSP, so it gets no status and is fetched", async () => {
    mockSite.on = true;
    const ai = openWithConnection("https://api.openai.com/v1");
    expect((await ai.snapshot()).tests["connection:custom"]).toBeUndefined();
    await ai.run({ op: "test", target: "connection:custom" });
    expect(fetchMock).toHaveBeenCalled();
  });

  it("10.5 the extension still asks for the origin and fetches, with no custom-endpoint status", async () => {
    const ai = openWithConnection("https://openrouter.ai/api/v1");
    await ai.run({ op: "test", target: "connection:custom" });
    expect(request).toHaveBeenCalledWith({ origins: ["https://openrouter.ai/*"] });
    expect((await ai.snapshot()).tests["connection:custom"]?.text).not.toContain("Custom endpoints");
  });
});
