// The AI category's host: its snapshot, the key record written with a key, the notices, the pix2tex test and install, the index switch and rebuild, and the embedder fallback.
import * as vscode from "vscode";
import { DEFAULT_AI_SETTINGS, type AiKeyRecords, type AiSettings } from "@labshelf/core";
import { createAiSettingsHost, type AiSettingsHostDeps } from "../../src/ai/aiSettingsHost.js";
import { chooseEmbedder, embedderSignature, type AiServiceHolder } from "../../src/ai/aiServiceHolder.js";
import type { AiSettingsStore } from "../../src/ai/aiSettingsStore.js";

function fakeStore(initial: AiSettings = DEFAULT_AI_SETTINGS) {
  let settings = initial;
  const keys = new Map<string, string>();
  const changed = new vscode.EventEmitter<void>();
  const view = async () => ({ settings, keys: settings.connections.filter((c) => keys.has(c.id)).map((c) => c.id) });
  const store: AiSettingsStore = {
    credentials: { get: async (id) => keys.get(id), set: async (id, key) => { keys.set(id, key); }, delete: async (id) => { keys.delete(id); } },
    read: async () => settings,
    write: async (next) => { settings = next; changed.fire(); },
    view,
    cached: () => ({ settings, keys: [...keys.keys()] }),
    onDidChange: changed.event,
    dispose: () => undefined,
  };
  return { store, keys };
}

function fakeService(): AiServiceHolder {
  const changed = new vscode.EventEmitter<void>();
  return {
    current: () => ({ stats: async () => ({ papers: 3, model: "labshelf/hash-bow-384" }) }) as never,
    rebuilding: () => false, fallback: () => undefined, restart: jest.fn(async () => undefined), rebuild: jest.fn(async () => undefined),
    onDidChange: changed.event, dispose: () => undefined,
  };
}

function setup(overrides: Partial<AiSettingsHostDeps> = {}) {
  const { store, keys } = fakeStore();
  let records: AiKeyRecords = { records: [{ provider: "openai", app: "browser", addedOn: "2026-12-01" }] };
  const pix2tex = { status: jest.fn(async () => "installed" as const), read: jest.fn(async () => "E = mc^2"), install: jest.fn(async () => true) };
  const service = fakeService();
  const deps: AiSettingsHostDeps = {
    store, service,
    desktop: () => ({ records: { read: async () => records, write: async (next) => { records = next; } }, pix2tex: () => pix2tex }),
    indexEnabled: () => true, setIndexEnabled: jest.fn(async () => undefined), indexBytes: async () => 1024,
    fetch: jest.fn(), today: () => "2026-12-04", showError: jest.fn(),
    ...overrides,
  };
  const host = createAiSettingsHost(deps);
  return { host, deps, keys, pix2tex, service, records: () => records };
}

describe("createAiSettingsHost", () => {
  it("reports the snapshot of this app: functions, notices from the records file, pix2tex and the index", async () => {
    const { host } = setup();
    await host.refresh();
    const snapshot = host.snapshot()!;
    expect(snapshot.available).toBe(true);
    expect(snapshot.functions).toEqual({ readImages: true, similar: true, glossary: true });
    expect(snapshot.notices).toEqual([{ provider: "openai", app: "browser", addedOn: "2026-12-01" }]);
    expect(snapshot.pix2tex).toEqual({ state: "installed" });
    expect(snapshot.index).toEqual({ enabled: true, info: { papers: 3, model: "labshelf/hash-bow-384", bytes: 1024 }, rebuilding: false });
  });

  it("saves a connection with its key and records the provider, app and date, never the key", async () => {
    const { host, keys, records } = setup();
    await host.run({ op: "saveConnection", connection: { id: "openai", provider: "openai", name: "OpenAI" }, key: " sk-secret " });
    expect(keys.get("openai")).toBe("sk-secret");
    expect(records().records).toContainEqual({ provider: "openai", app: "vscode", addedOn: "2026-12-04" });
    expect(JSON.stringify(records())).not.toContain("sk-secret");
    expect(host.snapshot()!.keys).toEqual(["openai"]);
    // The browser's key for OpenAI is no notice once this app has one.
    expect(host.snapshot()!.notices).toEqual([]);
  });

  it("removes a connection, its key and the picks that named it", async () => {
    const { host, deps, keys } = setup();
    await host.run({ op: "saveConnection", connection: { id: "openai", provider: "openai", name: "OpenAI" }, key: "k" });
    await host.run({ op: "setSettings", settings: { ...(await deps.store.read()), readImages: { ...DEFAULT_AI_SETTINGS.readImages, connectionId: "openai", model: "m" } } });
    await host.run({ op: "removeConnection", id: "openai" });
    const settings = await deps.store.read();
    expect(settings.connections).toEqual([]);
    expect(settings.readImages.connectionId).toBeUndefined();
    expect(keys.has("openai")).toBe(false);
  });

  it("hides a notice for this app", async () => {
    const { host, records } = setup();
    await host.run({ op: "dismissNotice", provider: "openai" });
    expect(records().hidden).toEqual({ vscode: ["openai"] });
    expect(host.snapshot()!.notices).toEqual([]);
  });

  it("shows working after a pix2tex test that reads the sample, failed after one that does not", async () => {
    const { host, pix2tex } = setup();
    pix2tex.read.mockResolvedValueOnce("\\frac{a}{b}");
    await host.run({ op: "test", target: "readImages.pix2tex" });
    expect(host.snapshot()!.pix2tex?.state).toBe("failed");
    expect(pix2tex.read).toHaveBeenCalled();
  });

  it("shows Testing… while a test runs", async () => {
    const { host, pix2tex } = setup();
    let release: (value: string) => void = () => undefined;
    pix2tex.read.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const run = host.run({ op: "test", target: "readImages.pix2tex" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.snapshot()!.tests["readImages.pix2tex"]).toEqual({ text: "Testing…", tone: "idle" });
    release("x");
    await run;
    expect(host.snapshot()!.tests["readImages.pix2tex"]?.tone).toBe("error");
  });

  it("installs pix2tex, writes the index switch and rebuilds through the service", async () => {
    const { host, deps, pix2tex, service } = setup();
    await host.run({ op: "installPix2tex" });
    expect(pix2tex.install).toHaveBeenCalled();
    await host.run({ op: "setIndexEnabled", enabled: false });
    expect(deps.setIndexEnabled).toHaveBeenCalledWith(false);
    await host.run({ op: "rebuildIndex" });
    expect(service.rebuild).toHaveBeenCalled();
  });
});

describe("chooseEmbedder", () => {
  const credentials = { get: async () => "key", set: async () => undefined, delete: async () => undefined };

  it("uses word matching for the words method", async () => {
    expect(await chooseEmbedder(DEFAULT_AI_SETTINGS, credentials, jest.fn())).toEqual({});
  });

  it("falls back to word matching and says why when local only blocks the connection", async () => {
    const settings: AiSettings = {
      ...DEFAULT_AI_SETTINGS, localOnly: true, connections: [{ id: "openai", provider: "openai", name: "OpenAI" }],
      similar: { method: "connection", connectionId: "openai", count: 8 },
    };
    const choice = await chooseEmbedder(settings, credentials, jest.fn());
    expect(choice.embedder).toBeUndefined();
    expect(choice.fallback?.text).toContain("word matching");
  });

  it("embeds through the picked connection", async () => {
    const settings: AiSettings = { ...DEFAULT_AI_SETTINGS, connections: [{ id: "openai", provider: "openai", name: "OpenAI" }], similar: { method: "connection", connectionId: "openai", count: 8 } };
    const choice = await chooseEmbedder(settings, credentials, jest.fn());
    expect(choice.embedder?.modelId).toContain("text-embedding-3-small");
  });

  it("restarts only for embedding changes, not the count", () => {
    const base: AiSettings = { ...DEFAULT_AI_SETTINGS, similar: { method: "connection", connectionId: "a", count: 8 } };
    expect(embedderSignature({ ...base, similar: { ...base.similar, count: 20 } }, [])).toBe(embedderSignature(base, []));
    expect(embedderSignature({ ...base, similar: { ...base.similar, model: "x" } }, [])).not.toBe(embedderSignature(base, []));
    expect(embedderSignature(DEFAULT_AI_SETTINGS, ["a"])).toBe("words");
  });
});
