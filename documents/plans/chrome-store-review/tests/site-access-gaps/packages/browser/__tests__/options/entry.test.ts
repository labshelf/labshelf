/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Spec site-access-gaps, gaps.f: the Settings port asks for the provider's origin inside the click that saves a connection with a key or
// tests one, even when an earlier write still holds the write queue, and asks once per op.
const store: Record<string, unknown> = {};
const request = jest.fn<Promise<boolean>, [unknown]>();
const FIXED_HOSTS = ["https://api.crossref.org/*", "https://api.unpaywall.org/*", "https://api.openalex.org/*", "https://openlibrary.org/*"];
let gate: Promise<void> = Promise.resolve();
let storageSets = 0;
jest.mock("webextension-polyfill", () => ({
  storage: {
    local: {
      get: async (key: string) => ({ [key]: store[key] }),
      set: async (items: Record<string, unknown>) => {
        storageSets += 1;
        await gate;
        Object.assign(store, JSON.parse(JSON.stringify(items)));
      },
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

import type { AiConnection, SettingsTabState } from "@labshelf/core";
import { createBrowserSettingsPort } from "../../src/options/settingsPort";

const logger = { log: async () => undefined, error: async () => undefined };
const fetchMock = jest.fn();
const ORIGIN_PATTERN = "https://api.example.com/*";
const connection: AiConnection = { id: "custom", provider: "custom", name: "Mine", baseUrl: "https://api.example.com/v1" };

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
async function ticks(count = 5): Promise<void> { for (let i = 0; i < count; i++) await tick(); }

let release: () => void = () => undefined;

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
  localStorage.clear();
  storageSets = 0;
  gate = Promise.resolve();
  request.mockReset();
  request.mockResolvedValue(true);
  fetchMock.mockReset();
  fetchMock.mockRejectedValue(new Error("offline"));
  (globalThis as { fetch?: unknown }).fetch = fetchMock;
});

/** Opens a port whose last shown state already names the stored connection, then stalls its next storage write until `release()`. */
async function openWithPendingWrite() {
  store["labshelf.aiSettings"] = { connections: [connection] };
  store["labshelf.aiKeys"] = { custom: "sk-stored" };
  const port = createBrowserSettingsPort({ logger, panels: ["log"] });
  let latest: SettingsTabState | undefined;
  const stop = port.watch((state) => { latest = state; });
  await ticks();
  expect(latest?.ai?.keys).toEqual(["custom"]);

  gate = new Promise<void>((resolve) => { release = resolve; });
  const earlier = port.saveSettings({ contactEmail: "me@uni.edu" });
  await ticks();
  // The earlier write has reached storage and waits there, so it holds the queue.
  expect(storageSets).toBe(1);
  request.mockClear();
  return { port, earlier, stop };
}

describe("the Settings port's AI operations behind a pending write", () => {
  it("gaps.f saveConnection with a key asks for the provider origin inside the ai() call", async () => {
    const { port, earlier, stop } = await openWithPendingWrite();
    const pending = port.ai({ op: "saveConnection", connection, key: "sk-new" });
    // Synchronous: no await between the call and the check, as the browser grants an origin only from the click's gesture.
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ origins: [ORIGIN_PATTERN] });
    release();
    await Promise.all([earlier, pending]);
    stop();
  });

  it("gaps.f a test of a connection asks for the provider origin inside the ai() call", async () => {
    const { port, earlier, stop } = await openWithPendingWrite();
    const pending = port.ai({ op: "test", target: "connection:custom" });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ origins: [ORIGIN_PATTERN] });
    release();
    await Promise.all([earlier, pending]);
    stop();
  });

  it("gaps.f a saveConnection makes exactly one permissions.request once the queue has drained", async () => {
    const { port, earlier, stop } = await openWithPendingWrite();
    const pending = port.ai({ op: "saveConnection", connection, key: "sk-new" });
    release();
    await Promise.all([earlier, pending]);
    expect(request).toHaveBeenCalledTimes(1);
    stop();
  });

  it("gaps.f a test makes exactly one permissions.request once the queue has drained", async () => {
    const { port, earlier, stop } = await openWithPendingWrite();
    const pending = port.ai({ op: "test", target: "connection:custom" });
    release();
    await Promise.all([earlier, pending]);
    expect(request).toHaveBeenCalledTimes(1);
    stop();
  });

  it("gaps.f a refused origin makes no provider fetch and still only one request", async () => {
    const { port, earlier, stop } = await openWithPendingWrite();
    request.mockResolvedValue(false);
    const pending = port.ai({ op: "test", target: "connection:custom" });
    release();
    await Promise.all([earlier, pending]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
    stop();
  });

  it("gaps.f removing a key reaches no provider, so it asks for no origin", async () => {
    const { port, earlier, stop } = await openWithPendingWrite();
    const pending = port.ai({ op: "saveConnection", connection, key: "" });
    release();
    await Promise.all([earlier, pending]);
    expect(request).not.toHaveBeenCalled();
    stop();
  });
});
