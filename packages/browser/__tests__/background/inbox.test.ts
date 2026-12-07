// Spec 8.2 (website-app): the capture inbox keeps every capture until the site acks it, delivers to the app tabs registered at the
// handshake, and answers library.lookup from the index the site pushed.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import type { InboxItem, SiteIndex } from "../../src/platform/messages";

jest.mock("webextension-polyfill", () => ({}));

import { createCaptureInbox, createSiteBridgeHost } from "../../src/background/inbox";
import { deriveIndexKeys } from "../../src/platform/siteIndex";

const item = (id: string): InboxItem => ({ id, at: 1, folder: "papers", metadata: { title: `Paper ${id}`, doi: `10.1/${id}` } });

function memoryArea() {
  const data: Record<string, unknown> = {};
  return {
    data,
    get: async (key: string) => (key in data ? { [key]: data[key] } : {}),
    set: async (values: Record<string, unknown>) => { Object.assign(data, values); },
  };
}

function setup() {
  const inbox = createCaptureInbox(new IDBFactory());
  const sent: Array<{ tabId: number; msg: unknown }> = [];
  const dead = new Set<number>();
  const host = createSiteBridgeHost({
    inbox, session: memoryArea(), local: memoryArea(),
    sendToTab: async (tabId, msg) => { if (dead.has(tabId)) throw new Error("no receiver"); sent.push({ tabId, msg }); },
  });
  return { inbox, host, sent, dead };
}

describe("createCaptureInbox", () => {
  it("8.2a keeps drained items until they are acked", async () => {
    const inbox = createCaptureInbox(new IDBFactory());
    await inbox.put(item("a"));
    await inbox.put(item("b"));
    expect((await inbox.drain()).map((i) => i.id).sort()).toEqual(["a", "b"]);
    expect(await inbox.drain()).toHaveLength(2);
    await inbox.ack(["a"]);
    expect((await inbox.drain()).map((i) => i.id)).toEqual(["b"]);
  });
});

describe("createSiteBridgeHost", () => {
  it("8.2a with no app tab the capture stays in the inbox and comes with the next handshake", async () => {
    const { host, sent } = setup();
    await expect(host.queue(item("a"))).resolves.toEqual({ delivered: 0 });
    expect(sent).toEqual([]);
    const reply = await host.hello(5);
    expect(reply.items.map((i) => i.id)).toEqual(["a"]);
  });

  it("8.2a with an app tab connected the capture goes to it and leaves the inbox only on ack", async () => {
    const { host, sent, inbox } = setup();
    await host.hello(5);
    await expect(host.queue(item("a"))).resolves.toEqual({ delivered: 1 });
    expect(sent).toEqual([{ tabId: 5, msg: { type: "site.capture", item: item("a") } }]);
    expect(await inbox.drain()).toHaveLength(1);
    await host.ack(["a"]);
    expect(await inbox.drain()).toEqual([]);
  });

  it("8.2a forgets an app tab that no longer answers", async () => {
    const { host, sent, dead } = setup();
    await host.hello(5);
    dead.add(5);
    await expect(host.queue(item("a"))).resolves.toEqual({ delivered: 0 });
    dead.delete(5);
    await host.queue(item("b"));
    expect(sent).toEqual([]);
  });

  it("8.2c after the site pushes its index, library.lookup finds a known DOI", async () => {
    const { host } = setup();
    const index: SiteIndex = { v: 1, version: 2, papers: [{ id: "p1", path: "papers/ml/p1", pdf: true, keys: await deriveIndexKeys({ doi: "10.1000/ABC" }) }] };
    await expect(host.storeIndex(index)).resolves.toEqual({ stored: true });
    const reply = await host.lookup([{ key: "k1", doi: "10.1000/abc" }, { key: "k2", doi: "10.1000/other" }]);
    expect(reply).toEqual({ k1: { id: "p1", path: "papers/ml/p1", folder: "papers/ml", hasPdf: true } });
  });

  it("8.2c ignores an older index than the one stored", async () => {
    const { host } = setup();
    const keys = await deriveIndexKeys({ doi: "10.1000/abc" });
    await host.storeIndex({ v: 1, version: 3, papers: [{ id: "new", path: "papers/new", pdf: false, keys }] });
    await expect(host.storeIndex({ v: 1, version: 2, papers: [] })).resolves.toEqual({ stored: false });
    expect(await host.lookup([{ key: "k", doi: "10.1000/abc" }])).toMatchObject({ k: { id: "new" } });
  });
});

describe("deriveIndexKeys", () => {
  it("8.2c hashes to 64-bit keys, with no identifier in clear", async () => {
    const keys = await deriveIndexKeys({ doi: "10.1000/abc", arxivId: "2101.00001", title: "A long enough title for matching papers" });
    expect(keys).toHaveLength(3);
    for (const k of keys) expect(k).toMatch(/^[A-Za-z0-9+/]{11}$/);
  });
});
