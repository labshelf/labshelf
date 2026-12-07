/**
 * @jest-environment node
 *
 * The browser-side stand-in for chrome.storage: one IndexedDB object store per area, structured-cloned values, an onChanged
 * event for local writes and for writes made by another context of the same origin (same channel name), and values that
 * survive a reload (a new area over the same database).
 */
import { IDBFactory } from "fake-indexeddb";
import { createWebStorageArea } from "../../src/platform/webStorageArea";

type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;

let factory: IDBFactory;
let counter = 0;
let dbName: string;
let channelName: string;

beforeEach(() => {
  factory = new IDBFactory();
  counter += 1;
  dbName = `labshelf-test-db-${counter}`;
  channelName = `labshelf-test-channel-${counter}`;
});

const open = (overrides: Partial<{ dbName: string; channelName: string; indexedDB: IDBFactory }> = {}) =>
  createWebStorageArea({ dbName, channelName, indexedDB: factory, ...overrides });

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until the condition holds, polling, so cross-context delivery may take as many ticks as it needs. */
async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for the condition");
    await sleep(10);
  }
}

/** Registers a listener on the area and returns the list of change sets it received. */
function record(area: ReturnType<typeof open>): Changes[] {
  const seen: Changes[] = [];
  area.onChanged.addListener((changes: Changes) => { seen.push(changes); });
  return seen;
}

describe("reading and writing", () => {
  it("5.1b get of a missing key resolves to an empty object", async () => {
    const area = open();
    expect(await area.get("nothing")).toEqual({});
  });

  it("5.1b set then get by one key returns that key only", async () => {
    const area = open();
    await area.set({ a: 1, b: "two" });
    expect(await area.get("a")).toEqual({ a: 1 });
  });

  it("5.1b get with an array of keys returns the keys that exist", async () => {
    const area = open();
    await area.set({ a: 1, b: 2, c: 3 });
    expect(await area.get(["a", "c", "missing"])).toEqual({ a: 1, c: 3 });
  });

  it("5.1b get without keys returns every stored item", async () => {
    const area = open();
    await area.set({ a: 1, b: { nested: true } });
    expect(await area.get()).toEqual({ a: 1, b: { nested: true } });
  });

  it("5.1b set overwrites the value of an existing key and leaves the other keys", async () => {
    const area = open();
    await area.set({ a: 1, b: 2 });
    await area.set({ a: 10 });
    expect(await area.get()).toEqual({ a: 10, b: 2 });
  });

  it("5.1b remove with one key deletes just that key", async () => {
    const area = open();
    await area.set({ a: 1, b: 2 });
    await area.remove("a");
    expect(await area.get()).toEqual({ b: 2 });
  });

  it("5.1b remove with an array deletes every listed key", async () => {
    const area = open();
    await area.set({ a: 1, b: 2, c: 3 });
    await area.remove(["a", "c"]);
    expect(await area.get()).toEqual({ b: 2 });
  });

  it("5.1b clear deletes every key", async () => {
    const area = open();
    await area.set({ a: 1, b: 2 });
    await area.clear();
    expect(await area.get()).toEqual({});
  });
});

describe("values are structured-cloned", () => {
  it("5.1b keeps types JSON would lose: Date and Uint8Array", async () => {
    const area = open();
    const when = new Date("2024-05-06T07:08:09.000Z");
    await area.set({ when, bytes: Uint8Array.from([1, 2, 255]) });
    const got = await area.get();
    expect((got["when"] as Date).getTime()).toBe(when.getTime());
    expect(Array.from(got["bytes"] as Uint8Array)).toEqual([1, 2, 255]);
  });

  it("5.1b a value mutated after set does not change what is stored", async () => {
    const area = open();
    const value = { list: [1, 2] };
    await area.set({ value });
    value.list.push(3);
    expect(await area.get("value")).toEqual({ value: { list: [1, 2] } });
  });

  it("5.1b a value mutated after get does not change what is stored", async () => {
    const area = open();
    await area.set({ value: { list: [1, 2] } });
    const first = (await area.get("value"))["value"] as { list: number[] };
    first.list.push(99);
    expect(await area.get("value")).toEqual({ value: { list: [1, 2] } });
  });
});

describe("persistence", () => {
  it("5.1b a value set is read back by a new area over the same database, as after a reload", async () => {
    await open().set({ settings: { theme: "dark" } });
    const reloaded = open();
    expect(await reloaded.get("settings")).toEqual({ settings: { theme: "dark" } });
  });

  it("5.1b a removal is also seen after a reload", async () => {
    const first = open();
    await first.set({ a: 1, b: 2 });
    await first.remove("a");
    expect(await open().get()).toEqual({ b: 2 });
  });

  it("5.1b areas with different database names do not share items", async () => {
    await open({ dbName: `${dbName}-local` }).set({ k: "local" });
    const session = open({ dbName: `${dbName}-session` });
    expect(await session.get("k")).toEqual({});
  });

  it("5.1b areas over different IndexedDB factories do not share items", async () => {
    await open().set({ k: "here" });
    const other = open({ indexedDB: new IDBFactory() });
    expect(await other.get("k")).toEqual({});
  });

  it("5.1b uses the global indexedDB when no factory is given", async () => {
    const holder = globalThis as { indexedDB?: IDBFactory };
    const had = holder.indexedDB;
    holder.indexedDB = new IDBFactory();
    try {
      const area = createWebStorageArea({ dbName, channelName });
      await area.set({ k: "global" });
      expect(await createWebStorageArea({ dbName, channelName }).get("k")).toEqual({ k: "global" });
    } finally {
      if (had === undefined) delete holder.indexedDB; else holder.indexedDB = had;
    }
  });
});

describe("onChanged in the writing context", () => {
  it("5.1b a first write reports an undefined oldValue and the new value", async () => {
    const area = open();
    const seen = record(area);
    await area.set({ k: "v1" });
    await waitFor(() => seen.length >= 1);
    expect(seen[0]).toEqual({ k: { oldValue: undefined, newValue: "v1" } });
  });

  it("5.1b an overwrite reports both the old and the new value", async () => {
    const area = open();
    await area.set({ k: "v1" });
    const seen = record(area);
    await area.set({ k: "v2" });
    await waitFor(() => seen.length >= 1);
    expect(seen[0]).toEqual({ k: { oldValue: "v1", newValue: "v2" } });
  });

  it("5.1b one set of several keys reports every key", async () => {
    const area = open();
    const seen = record(area);
    await area.set({ a: 1, b: 2 });
    await waitFor(() => seen.length >= 1);
    const merged = Object.assign({}, ...seen) as Changes;
    expect(merged).toEqual({ a: { oldValue: undefined, newValue: 1 }, b: { oldValue: undefined, newValue: 2 } });
  });

  it("5.1b a removal reports the old value and an undefined newValue", async () => {
    const area = open();
    await area.set({ k: "v1" });
    const seen = record(area);
    await area.remove("k");
    await waitFor(() => seen.length >= 1);
    expect(seen[0]).toEqual({ k: { oldValue: "v1", newValue: undefined } });
  });

  it("5.1b clear reports a removal for every key it deleted", async () => {
    const area = open();
    await area.set({ a: 1, b: 2 });
    const seen = record(area);
    await area.clear();
    await waitFor(() => seen.length >= 1);
    const merged = Object.assign({}, ...seen) as Changes;
    expect(merged).toEqual({ a: { oldValue: 1, newValue: undefined }, b: { oldValue: 2, newValue: undefined } });
  });

  it("5.1b a write is announced once to the writer, not again when the channel echoes it", async () => {
    const area = open();
    const seen = record(area);
    await area.set({ k: 1 });
    await sleep(150);
    expect(seen).toHaveLength(1);
  });
});

describe("onChanged across contexts of the same origin", () => {
  it("5.1b a write in one context fires onChanged in another context sharing the channel", async () => {
    const writer = open();
    const reader = open();
    const seen = record(reader);
    await writer.set({ theme: "dark" });
    await waitFor(() => seen.length >= 1);
    expect(seen[0]).toEqual({ theme: { oldValue: undefined, newValue: "dark" } });
  });

  it("5.1b the other context reads the value back after the event", async () => {
    const writer = open();
    const reader = open();
    const seen = record(reader);
    await writer.set({ theme: "dark" });
    await waitFor(() => seen.length >= 1);
    expect(await reader.get("theme")).toEqual({ theme: "dark" });
  });

  it("5.1b a second write in the writer reaches the other context with the first value as oldValue", async () => {
    const writer = open();
    const reader = open();
    const seen = record(reader);
    await writer.set({ n: 1 });
    await writer.set({ n: 2 });
    await waitFor(() => seen.length >= 2);
    expect(seen[seen.length - 1]).toEqual({ n: { oldValue: 1, newValue: 2 } });
  });

  it("5.1b a removal in one context reaches the other context", async () => {
    const writer = open();
    const reader = open();
    await writer.set({ n: 1 });
    await sleep(150); // let the first write's event reach the reader before listening
    const seen = record(reader);
    await writer.remove("n");
    await waitFor(() => seen.length >= 1);
    expect(seen[seen.length - 1]).toEqual({ n: { oldValue: 1, newValue: undefined } });
  });

  it("5.1b a context on another channel name is not notified", async () => {
    const writer = open();
    const stranger = open({ channelName: `${channelName}-other` });
    const seen = record(stranger);
    await writer.set({ k: 1 });
    await sleep(150);
    expect(seen).toEqual([]);
  });

  it("5.1b every listener of a context hears the write", async () => {
    const writer = open();
    const reader = open();
    const first = record(reader);
    const second = record(reader);
    await writer.set({ k: 1 });
    await waitFor(() => first.length >= 1 && second.length >= 1);
    expect(first[0]).toEqual(second[0]);
  });
});
