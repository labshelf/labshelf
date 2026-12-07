// Pins the site Helper wiring: the port order, the pairing secret in the secret store, the folder add and the poll after a labshelf:// launch.
import type { HelperSocket, SiteHelperClient, SiteHelperClientDeps } from "@labshelf/core/helper";
import { createSiteHelper } from "../../src/helper/siteHelper";

const silentLogger = { log: async () => undefined, error: async () => undefined };

function memoryArea() {
  const items = new Map<string, unknown>();
  return {
    items,
    get: async (key?: string | string[] | null) => (typeof key === "string" && items.has(key) ? { [key]: items.get(key) } : {}),
    set: async (values: Record<string, unknown>) => { for (const [k, v] of Object.entries(values)) items.set(k, v); },
    remove: async (key: string | string[]) => { for (const k of [key].flat()) items.delete(k); },
  };
}

function fakeClient(answers: Record<string, unknown> = {}) {
  const requests: Array<{ type: string }> = [];
  const client = {
    status: "ready",
    connect: jest.fn(async () => "ready"),
    request: jest.fn(async (body: { type: string }, step: (m: unknown, p: Uint8Array) => { done: unknown } | undefined) => {
      requests.push(body);
      return step(answers[body.type], new Uint8Array())?.done;
    }),
  } as unknown as SiteHelperClient;
  return { client, requests };
}

function setup(options: { answers?: Record<string, unknown>; socket?: (socket: FakeSocket) => void; wait?: (clock: { now: number }) => void } = {}) {
  const { client, requests } = fakeClient(options.answers);
  const secrets = memoryArea();
  const store = memoryArea();
  let clientDeps: SiteHelperClientDeps | undefined;
  const sockets: FakeSocket[] = [];
  const launched: string[] = [];
  const clock = { now: 0 };
  const helper = createSiteHelper({
    createClient: (deps) => { clientDeps = deps; return client; },
    secrets: { read: async (key) => (await secrets.get(key))[key], write: (key, value) => secrets.set({ [key]: value }), remove: (key) => secrets.remove(key) },
    store,
    logger: silentLogger,
    label: "Chrome",
    openSocket: (url) => { const socket = new FakeSocket(url); sockets.push(socket); options.socket?.(socket); return socket; },
    launch: (url) => { launched.push(url); },
    now: () => clock.now,
    wait: async () => { clock.now += 1000; options.wait?.(clock); },
  });
  return { helper, client, requests, secrets, store, deps: () => clientDeps!, sockets, launched, clock };
}

class FakeSocket implements HelperSocket {
  binaryType = "blob";
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  closed = false;
  constructor(readonly url: string) {}
  send(): void { /* not used by the launch probe */ }
  close(): void { this.closed = true; }
}

describe("site Helper", () => {
  it("probes 27183 first, then 27184 to 27190", () => {
    const { helper, deps } = setup();
    expect(helper.client).toBeDefined();
    expect(deps().ports).toEqual([27183, 27184, 27185, 27186, 27187, 27188, 27189, 27190]);
  });

  it("keeps the pairing in the secret store", async () => {
    const { deps, secrets } = setup();
    await deps().secrets.write("pair.secret");
    expect([...secrets.items.values()]).toEqual(["pair.secret"]);
    await expect(deps().secrets.read()).resolves.toBe("pair.secret");
    await deps().secrets.clear();
    await expect(deps().secrets.read()).resolves.toBeUndefined();
  });

  it("adds a folder through the Helper dialog and remembers it", async () => {
    const folder = { id: "AAAAAAAAAAAAAAAAAAAAAA", name: "Library" };
    const { helper, requests } = setup({ answers: { libraryFolderAdd: { type: "libraryFolderAdded", folder } } });
    await expect(helper.rememberedFolder()).resolves.toBeUndefined();
    await expect(helper.addFolder()).resolves.toEqual(folder);
    expect(requests).toEqual([{ type: "libraryFolderAdd" }]);
    await expect(helper.rememberedFolder()).resolves.toEqual(folder);
  });

  it("keeps the remembered folder when the dialog is cancelled", async () => {
    const { helper, store } = setup({ answers: { libraryFolderAdd: { type: "libraryFolderAdded" } } });
    await store.set({ "labshelf.helperFolder": { id: "BBBBBBBBBBBBBBBBBBBBBB", name: "Old" } });
    await expect(helper.addFolder()).resolves.toBeUndefined();
    await expect(helper.rememberedFolder()).resolves.toEqual({ id: "BBBBBBBBBBBBBBBBBBBBBB", name: "Old" });
  });

  it("after a launch polls only 27183 about every second for 30 s", async () => {
    const { helper, sockets, launched, client } = setup({ socket: (socket) => queueMicrotask(() => socket.onclose?.({ code: 1006, reason: "" })) });
    await expect(helper.launch()).resolves.toBe("absent");
    expect(launched).toHaveLength(1);
    expect(launched[0]).toMatch(/^labshelf:\/\//);
    expect(new Set(sockets.map((s) => s.url))).toEqual(new Set(["ws://127.0.0.1:27183/"]));
    expect(sockets.length).toBeGreaterThanOrEqual(25);
    expect(sockets.length).toBeLessThanOrEqual(31);
    expect(client.connect).not.toHaveBeenCalled();
  });

  it("never times out a pending socket and connects once it opens", async () => {
    const pending: { socket?: FakeSocket } = {};
    const { helper, sockets, client } = setup({
      socket: (socket) => { pending.socket = socket; },
      wait: (clock) => { if (clock.now === 45_000) pending.socket?.onopen?.({}); },
    });
    await expect(helper.launch()).resolves.toBe("ready");
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.closed).toBe(true);
    expect(client.connect).toHaveBeenCalledTimes(1);
  });
});
