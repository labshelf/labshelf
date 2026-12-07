import { HelperClosedError } from "../../src/helper/helperClientConnection";
import { PROTOCOL_VERSION } from "../../src/helper/helperMessages";
import { createSiteHelperClient, type HelperSocket, type SiteHelperClient } from "../../src/helper/siteHelperClient";
import { createFakeSiteHelper, type FakeSiteHelper } from "../support/fakeSiteHelper";
import { fakeLogger } from "../support/fakeLogger";

const PORTS = [27183, 27184, 27185];

function memorySecrets(initial?: string) {
  const store = { value: initial, writes: [] as string[], clears: 0 };
  return {
    store,
    secrets: {
      read: async () => store.value,
      write: async (secret: string) => { store.value = secret; store.writes.push(secret); },
      clear: async () => { store.value = undefined; store.clears++; },
    },
  };
}

function setup(port: number | undefined, initial?: string): { helper: FakeSiteHelper; client: SiteHelperClient; store: ReturnType<typeof memorySecrets>["store"] } {
  const helper = createFakeSiteHelper(port === undefined ? {} : { port });
  const { store, secrets } = memorySecrets(initial);
  const client = createSiteHelperClient({ openSocket: helper.openSocket, ports: PORTS, secrets, label: "Firefox on Mac", logger: fakeLogger() });
  return { helper, client, store };
}

const until = async (check: () => boolean, ms = 8000): Promise<void> => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
  if (!check()) throw new Error("condition not met in time");
};

let client: SiteHelperClient | undefined;
afterEach(() => { client?.close(); client = undefined; });

describe("3.2a ports, pairing and auth", () => {
  it("tries the ports in order and reports absent when none answers", async () => {
    const t = setup(undefined);
    client = t.client;
    expect(await t.client.connect()).toBe("absent");
    expect(t.client.status).toBe("absent");
    expect(t.helper.urls).toEqual(PORTS.map((port) => `ws://127.0.0.1:${port}/`));
  });

  it("finds the Helper on a later port and stops there", async () => {
    const t = setup(27184);
    client = t.client;
    expect(await t.client.connect()).toBe("unpaired");
    expect(t.helper.urls).toEqual(["ws://127.0.0.1:27183/", "ws://127.0.0.1:27184/"]);
  });

  it("pairs when no secret is stored, stores the returned secret and becomes ready with the siteReady capabilities", async () => {
    const t = setup(27183);
    client = t.client;
    const seen: string[] = [];
    t.client.onStatus((status) => seen.push(status));
    expect(await t.client.connect()).toBe("unpaired");
    expect(await t.client.pair()).toBe("ready");
    expect(seen).toContain("pairing");
    expect(t.store.writes).toHaveLength(1);
    const pair = t.helper.received.find((m) => m.type === "pairRequest");
    expect(pair).toMatchObject({ label: "Firefox on Mac" });
    expect(t.helper.received.map((m) => m.type)).toEqual(expect.arrayContaining(["siteHello", "pairRequest", "siteAuth", "siteReady"]));
    expect(t.client.capabilities).toContain("fileSystem");
  });

  it("authenticates with a stored secret without pairing", async () => {
    const first = setup(27183);
    await first.client.pair();
    first.client.close();
    const { store, secrets } = memorySecrets(first.store.value);
    client = createSiteHelperClient({ openSocket: first.helper.openSocket, ports: PORTS, secrets, label: "x", logger: fakeLogger() });
    const before = first.helper.received.filter((m) => m.type === "pairRequest").length;
    expect(await client.connect()).toBe("ready");
    expect(first.helper.received.filter((m) => m.type === "pairRequest").length).toBe(before);
    expect(store.clears).toBe(0);
  });

  it("clears a refused secret and returns to unpaired", async () => {
    const t = setup(27183, "p9.".concat("x".repeat(43)));
    client = t.client;
    expect(await t.client.connect()).toBe("unpaired");
    expect(t.store.clears).toBe(1);
    expect(t.store.value).toBeUndefined();
  });

  it("reports refused when the user denies the pairing", async () => {
    const t = setup(27183);
    client = t.client;
    t.helper.pairAnswer = "refused";
    expect(await t.client.pair()).toBe("refused");
    expect(t.store.writes).toEqual([]);
  });

  it("reports outdated when the Helper speaks another protocol", async () => {
    const t = setup(27183);
    client = t.client;
    t.helper.protocol = PROTOCOL_VERSION - 1;
    expect(await t.client.pair()).toBe("outdated");
  });
});

describe("3.2c drop and reconnect", () => {
  it("fails in-flight requests with a retryable error, then reconnects and re-authenticates", async () => {
    const t = setup(27183);
    client = t.client;
    expect(await t.client.pair()).toBe("ready");
    t.helper.hold.add("libraryFolders");
    const pending = t.client.request({ type: "libraryFolders" }, (m) => (m.type === "libraryFolderList" ? { done: m.folders } : undefined));
    await until(() => t.helper.received.some((m) => m.type === "libraryFolders"));
    const auths = t.helper.received.filter((m) => m.type === "siteAuth").length;
    t.helper.dropAll();
    const error = await pending.then(() => undefined, (e: unknown) => e);
    expect(error).toBeInstanceOf(HelperClosedError);
    expect((error as HelperClosedError).retryable).toBe(true);
    await until(() => t.client.status === "ready" && t.helper.received.filter((m) => m.type === "siteAuth").length > auths);
    expect(t.helper.received.filter((m) => m.type === "pairRequest")).toHaveLength(1);
  });

  it("does not reconnect while the page is hidden", async () => {
    const t = setup(27183);
    client = t.client;
    await t.client.pair();
    t.client.setVisible(false);
    const opened = t.helper.urls.length;
    t.helper.dropAll();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(t.helper.urls.length).toBe(opened);
    t.client.setVisible(true);
    await until(() => t.client.status === "ready");
  });
});

describe("7.3 pending sockets and helper sessions", () => {
  it("never times out a socket still pending, and moves on once it is refused", async () => {
    const helper = createFakeSiteHelper({ port: 27184 });
    const urls: string[] = [];
    let stalled: HelperSocket | undefined;
    const openSocket = (url: string): HelperSocket => {
      urls.push(url);
      if (url.includes("27183")) {
        stalled = { binaryType: "", onopen: null, onmessage: null, onclose: null, onerror: null, send: () => undefined, close: () => undefined };
        return stalled;
      }
      return helper.openSocket(url);
    };
    client = createSiteHelperClient({ openSocket, ports: PORTS, secrets: memorySecrets().secrets, label: "x", logger: fakeLogger() });
    jest.useFakeTimers();
    let status: string | undefined;
    const connecting = client.connect().then((s) => { status = s; });
    try {
      await jest.advanceTimersByTimeAsync(10_000);
      expect(urls).toEqual(["ws://127.0.0.1:27183/"]);
      expect(status).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
    stalled!.onclose!({ code: 1006, reason: "" });
    await connecting;
    expect(status).toBe("unpaired");
    expect(urls).toEqual(["ws://127.0.0.1:27183/", "ws://127.0.0.1:27184/"]);
  });

  it("opens a separate authenticated helper session on the stored pairing", async () => {
    const first = setup(27183);
    await first.client.pair();
    first.client.close();
    client = createSiteHelperClient({ openSocket: first.helper.openSocket, ports: PORTS, secrets: memorySecrets(first.store.value).secrets, label: "x", logger: fakeLogger() });
    const session = await client.openSession({ onClose: jest.fn() });
    expect(session.status.state).toBe("ready");
    expect(session.socket).toBeDefined();
    expect(client.status).toBe("absent");
    session.socket!.disconnect();
  });

  it("reports a helper session as not installed when no pairing is stored", async () => {
    const t = setup(27183);
    client = t.client;
    const session = await t.client.openSession({ onClose: () => undefined });
    expect(session).toEqual({ status: { state: "not-installed" } });
  });
});
