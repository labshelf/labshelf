// The site's secret store: values are AES-GCM encrypted under a non-extractable key kept in IndexedDB, read back after a reload, and read
// as missing (logged once) when the key is gone; AI keys and collab share keys go through it on the site build, plain storage in the extension.
import "fake-indexeddb/auto";
import { IDBFactory as FakeIDBFactory } from "fake-indexeddb";

type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;

/** An in-memory storage area with storage.onChanged-like events, standing in for the site's IndexedDB area. */
function memoryArea() {
  const items: Record<string, unknown> = {};
  const listeners = new Set<(changes: Changes, area: string) => void>();
  const emit = (changes: Changes): void => { for (const listener of listeners) listener(changes, "local"); };
  const names = (keys?: string | string[] | null): string[] => (keys == null ? Object.keys(items) : typeof keys === "string" ? [keys] : keys);
  return {
    items,
    listeners,
    async get(keys?: string | string[] | null) {
      const out: Record<string, unknown> = {};
      for (const key of names(keys)) if (key in items) out[key] = JSON.parse(JSON.stringify(items[key]));
      return out;
    },
    async set(next: Record<string, unknown>) {
      const changes: Changes = {};
      for (const [key, value] of Object.entries(next)) {
        changes[key] = { oldValue: items[key], newValue: JSON.parse(JSON.stringify(value)) };
        items[key] = JSON.parse(JSON.stringify(value));
      }
      emit(changes);
    },
    async remove(keys: string | string[]) {
      const changes: Changes = {};
      for (const key of typeof keys === "string" ? [keys] : keys) { changes[key] = { oldValue: items[key] }; delete items[key]; }
      emit(changes);
    },
  };
}

const mockArea = memoryArea();
jest.mock("../../src/platform/bx", () => {
  const { createSecretStore } = jest.requireActual("../../src/platform/secretStore");
  return {
    bx: {
      storage: {
        local: mockArea,
        onChanged: {
          addListener: (listener: (changes: Changes, area: string) => void) => { mockArea.listeners.add(listener); },
          removeListener: (listener: (changes: Changes, area: string) => void) => { mockArea.listeners.delete(listener); },
        },
      },
      secrets: createSecretStore({ area: mockArea, logger: { warn: () => undefined } }),
      runtime: {},
    },
  };
});

import { createPlainSecretStore, createSecretStore } from "../../src/platform/secretStore";
import { createAiCredentialStore, readAiKeys } from "../../src/platform/settings";
import { createShareKeyStore, followMemberName, readMemberName, writeMemberName } from "../../src/collab/keys";

function openKeyDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open("labshelf-secrets", 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("keys")) request.result.createObjectStore("keys"); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function keyRecord(factory: IDBFactory, action: "get" | "delete"): Promise<unknown> {
  const db = await openKeyDb(factory);
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("keys", "readwrite");
      const request = action === "get" ? tx.objectStore("keys").get("wrap") : tx.objectStore("keys").delete("wrap");
      let result: unknown;
      request.onsuccess = () => { result = request.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const SECRET = { anthropic: "sk-ant-very-secret-value", nested: [1, "two"] };

describe("secretStore", () => {
  it("5.2a stores the value encrypted under the same key, reads it back and after a reload", async () => {
    const area = memoryArea();
    const keyDb = new FakeIDBFactory();
    const store = createSecretStore({ area, keyDb, crypto: globalThis.crypto.subtle });
    await store.write("labshelf.aiKeys", SECRET);

    const raw = area.items["labshelf.aiKeys"] as Record<string, unknown>;
    expect(raw).toEqual({ v: 1, iv: expect.any(String), data: expect.any(String) });
    expect(JSON.stringify(area.items)).not.toContain("sk-ant-very-secret-value");
    expect(Buffer.from(raw["iv"] as string, "base64")).toHaveLength(12);
    expect(await store.read("labshelf.aiKeys")).toEqual(SECRET);

    const reloaded = createSecretStore({ area, keyDb });
    expect(await reloaded.read("labshelf.aiKeys")).toEqual(SECRET);
  });

  it("5.2a uses a fresh iv per write", async () => {
    const area = memoryArea();
    const store = createSecretStore({ area, keyDb: new FakeIDBFactory() });
    await store.write("a", "same");
    const first = (area.items["a"] as { iv: string }).iv;
    await store.write("a", "same");
    expect((area.items["a"] as { iv: string }).iv).not.toBe(first);
    expect(await store.read("a")).toBe("same");
  });

  it("5.2a keeps a non-extractable AES-GCM key in IndexedDB", async () => {
    const keyDb = new FakeIDBFactory();
    await createSecretStore({ area: memoryArea(), keyDb }).write("a", "x");
    const key = (await keyRecord(keyDb, "get")) as CryptoKey;
    expect(key.extractable).toBe(false);
    expect(key.algorithm.name).toBe("AES-GCM");
    await expect(globalThis.crypto.subtle.exportKey("raw", key)).rejects.toThrow();
  });

  it("5.2a reads undefined for an absent key and removes a value", async () => {
    const area = memoryArea();
    const store = createSecretStore({ area, keyDb: new FakeIDBFactory() });
    expect(await store.read("missing")).toBeUndefined();
    await store.write("a", 1);
    await store.remove("a");
    expect("a" in area.items).toBe(false);
    expect(await store.read("a")).toBeUndefined();
  });

  it("5.2c reads a value whose key is gone as missing, warns once per key, and writes under a new key", async () => {
    const area = memoryArea();
    const keyDb = new FakeIDBFactory();
    await createSecretStore({ area, keyDb }).write("a", "old");
    await keyRecord(keyDb, "delete");

    const warn = jest.fn();
    const store = createSecretStore({ area, keyDb, logger: { warn } });
    await expect(store.read("a")).resolves.toBeUndefined();
    await expect(store.read("a")).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);

    await store.write("b", "new");
    expect(await store.read("b")).toBe("new");
    expect(await store.read("a")).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("5.2c reads a malformed or plain value as missing without throwing", async () => {
    const area = memoryArea();
    const warn = jest.fn();
    const store = createSecretStore({ area, keyDb: new FakeIDBFactory(), logger: { warn } });
    await area.set({ plain: { anthropic: "sk" }, broken: { v: 1, iv: "!!", data: "??" } });
    await expect(store.read("plain")).resolves.toBeUndefined();
    await expect(store.read("broken")).resolves.toBeUndefined();
  });

  it("5.2b the plain store reads and writes values as they are", async () => {
    const area = memoryArea();
    const store = createPlainSecretStore(area);
    await store.write("a", SECRET);
    expect(area.items["a"]).toEqual(SECRET);
    expect(await store.read("a")).toEqual(SECRET);
    await store.remove("a");
    expect(await store.read("a")).toBeUndefined();
  });
});

describe("site build", () => {
  beforeEach(() => { for (const key of Object.keys(mockArea.items)) delete mockArea.items[key]; });

  it("5.2b AI keys round-trip encrypted", async () => {
    const credentials = createAiCredentialStore();
    await credentials.set("anthropic", "sk-ant-site-key");
    await credentials.set("openai", "sk-openai");
    await credentials.delete("openai");
    expect(await credentials.get("anthropic")).toBe("sk-ant-site-key");
    expect(await readAiKeys()).toEqual({ anthropic: "sk-ant-site-key" });
    expect(mockArea.items["labshelf.aiKeys"]).toEqual({ v: 1, iv: expect.any(String), data: expect.any(String) });
    expect(JSON.stringify(mockArea.items)).not.toContain("sk-ant-site-key");
  });

  it("5.2b collab share keys and the display name round-trip encrypted", async () => {
    const keys = createShareKeyStore(async () => "library");
    const shareId = "a".repeat(32);
    const shareKey = new Uint8Array(16).map((_, i) => i * 3 + 1);
    await keys.remember({ shareId, shareKey, relays: [{ url: "https://relay.test" }] });
    await writeMemberName("Ada");
    expect(await keys.invite(shareId)).toEqual({ shareId, shareKey, relays: [{ url: "https://relay.test" }] });
    expect(await readMemberName()).toBe("Ada");
    expect(mockArea.items["collabShares"]).toEqual({ v: 1, iv: expect.any(String), data: expect.any(String) });
    expect(JSON.stringify(mockArea.items)).not.toContain("relay.test");
  });

  it("5.2b followMemberName re-reads the encrypted record on change", async () => {
    const names: Array<string | undefined> = [];
    const stop = followMemberName((name) => names.push(name), { error: jest.fn() } as never);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await writeMemberName("Grace");
    for (let i = 0; i < 50 && names[names.length - 1] !== "Grace"; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    stop();
    expect(names[0]).toBeUndefined();
    expect(names[names.length - 1]).toBe("Grace");
  });
});
