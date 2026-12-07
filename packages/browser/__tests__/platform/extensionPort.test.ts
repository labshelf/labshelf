/**
 * @jest-environment jsdom
 *
 * The site is detected by an explicit flag: bx.web's bx says `site: true`, the extension's bx says `site: false`, and
 * runsOnSite reads that flag instead of guessing from a missing API. On the site the port is never available and rejects
 * every request with ExtensionUnavailable; in the extension it forwards to the background.
 */
import "fake-indexeddb/auto";

let mockBx: Record<string, unknown> = {};
const mockSendRuntime = jest.fn();
jest.mock("../../src/platform/bx", () => ({
  get bx() { return mockBx; },
  sendRuntime: (m: unknown) => mockSendRuntime(m),
}));

import { ExtensionUnavailable, createBridgePort, getExtensionPort, runsOnSite } from "../../src/platform/extensionPort";

describe("runsOnSite", () => {
  it("6.4b is true when bx says site: true, even with a permissions API", () => {
    mockBx = { site: true, permissions: {} };
    expect(runsOnSite()).toBe(true);
  });

  it("6.4b is false when bx says site: false, even without a permissions API", () => {
    mockBx = { site: false };
    expect(runsOnSite()).toBe(false);
  });
});

describe("getExtensionPort", () => {
  it("6.4b 8.2b on the site, before any handshake, is unavailable and rejects with ExtensionUnavailable", async () => {
    mockBx = { site: true };
    const port = getExtensionPort();
    expect(port.available()).toBe(false);
    const error = await port.request({ type: "tabs.list" }).then(() => undefined, (e: unknown) => e);
    expect(error).toBeInstanceOf(ExtensionUnavailable);
    expect(mockSendRuntime).not.toHaveBeenCalled();
  });

  it("6.4b in the extension forwards to the background", async () => {
    mockBx = { site: false };
    mockSendRuntime.mockResolvedValueOnce(["tab"]);
    const port = getExtensionPort();
    expect(port.available()).toBe(true);
    await expect(port.request({ type: "tabs.list" })).resolves.toEqual(["tab"]);
  });
});

describe("the bx markers", () => {
  it("6.4b the extension's bx says site: false", () => {
    jest.isolateModules(() => {
      const { bx } = jest.requireActual<typeof import("../../src/platform/bx")>("../../src/platform/bx");
      expect(bx.site).toBe(false);
    });
  });

  it("6.4b the site's bx says site: true and refuses with the shared ExtensionUnavailable", async () => {
    await jest.isolateModulesAsync(async () => {
      const web = jest.requireActual<typeof import("../../src/platform/bx.web")>("../../src/platform/bx.web");
      const port = jest.requireActual<typeof import("../../src/platform/extensionPort")>("../../src/platform/extensionPort");
      expect(web.bx.site).toBe(true);
      const error = await web.sendRuntime({ type: "tabs.list" }).then(() => undefined, (e: unknown) => e);
      expect(error).toBeInstanceOf(port.ExtensionUnavailable);
    });
  });
});

describe("createBridgePort", () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));
  function setup() {
    const posted: Array<Record<string, unknown>> = [];
    const win = { addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window),
      location: window.location, postMessage: (m: Record<string, unknown>) => posted.push(m) } as unknown as Window;
    const port = createBridgePort(win, "n1");
    const fromExt = (data: object, source: unknown = win) =>
      window.dispatchEvent(new MessageEvent("message", { data: { source: "labshelf-ext", ...data }, origin: window.location.origin, source: source as MessageEventSource }));
    return { port, posted, fromExt };
  }
  let current: ReturnType<typeof setup> | undefined;
  afterEach(() => { current?.port.close(); current = undefined; });

  it("8.2b says hello with its nonce and is available only after a ready with that nonce", () => {
    current = setup();
    expect(current.posted[0]).toEqual({ source: "labshelf-app", nonce: "n1", type: "hello" });
    current.fromExt({ nonce: "other", type: "ready" });
    current.fromExt({ nonce: "n1", type: "ready" }, {});
    expect(current.port.available()).toBe(false);
    current.fromExt({ nonce: "n1", type: "ready" });
    expect(current.port.available()).toBe(true);
  });

  it("8.2b says hello again when the content script announces itself", () => {
    current = setup();
    current.fromExt({ type: "present" });
    expect(current.posted.filter((m) => m.type === "hello")).toHaveLength(2);
  });

  it("8.2a hands captures to the subscriber, once per id, including those that came before it subscribed", () => {
    current = setup();
    current.fromExt({ nonce: "n1", type: "ready" });
    current.fromExt({ nonce: "n1", type: "capture", item: { id: "c1" } });
    const got: string[] = [];
    current.port.onCapture((item) => got.push(item.id));
    current.fromExt({ nonce: "n1", type: "capture", item: { id: "c1" } });
    current.fromExt({ nonce: "n1", type: "capture", item: { id: "c2" } });
    current.fromExt({ nonce: "bad", type: "capture", item: { id: "c3" } });
    expect(got).toEqual(["c1", "c2"]);
  });

  it("8.2a acks with the nonce, and acks again a capture redelivered after its ack", () => {
    current = setup();
    current.fromExt({ nonce: "n1", type: "ready" });
    const got: string[] = [];
    current.port.onCapture((item) => got.push(item.id));
    current.fromExt({ nonce: "n1", type: "capture", item: { id: "c1" } });
    current.port.ack(["c1"]);
    current.fromExt({ nonce: "n1", type: "capture", item: { id: "c1" } });
    expect(got).toEqual(["c1"]);
    expect(current.posted.filter((m) => m.type === "ack")).toEqual([
      { source: "labshelf-app", nonce: "n1", type: "ack", ids: ["c1"] },
      { source: "labshelf-app", nonce: "n1", type: "ack", ids: ["c1"] },
    ]);
  });

  it("8.2a sends a request through the bridge and resolves with the reply of its seq", async () => {
    current = setup();
    current.fromExt({ nonce: "n1", type: "ready" });
    const pending = current.port.request({ type: "paper.findPdf", id: "p1" });
    const sent = current.posted.find((m) => m.type === "request")!;
    expect(sent).toMatchObject({ nonce: "n1", message: { type: "paper.findPdf", id: "p1" } });
    current.fromExt({ nonce: "n1", type: "reply", seq: sent.seq, ok: true, data: { attached: true } });
    await expect(pending).resolves.toEqual({ attached: true });
    const failing = current.port.request({ type: "paper.askAuthor", id: "p1" });
    const second = current.posted.filter((m) => m.type === "request")[1]!;
    current.fromExt({ nonce: "n1", type: "reply", seq: second.seq, ok: false, error: "nope" });
    await expect(failing).rejects.toThrow("nope");
    await flush();
  });

  it("8.2c pushes the index with the nonce", () => {
    current = setup();
    current.fromExt({ nonce: "n1", type: "ready" });
    current.port.pushIndex({ v: 1, version: 1, papers: [] });
    expect(current.posted).toContainEqual({ source: "labshelf-app", nonce: "n1", type: "index", index: { v: 1, version: 1, papers: [] } });
  });
});
