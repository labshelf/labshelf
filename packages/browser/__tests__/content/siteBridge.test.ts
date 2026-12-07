/**
 * @jest-environment jsdom
 *
 * Spec 8.2 (website-app): the site content script relays between the app page and the background. It takes only messages
 * from its own window on https://labshelf.org, and after the handshake only those carrying the page's nonce.
 */
jest.mock("webextension-polyfill", () => ({}));
jest.mock("@labshelf/core/helper", () => ({ SITE_ORIGIN: "https://labshelf.org" }));

import { startSiteBridge } from "../../src/content/siteBridge";

const ORIGIN = "https://labshelf.org";
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(inbox: unknown[] = []) {
  const sendMessage = jest.fn(async (msg: { type: string }) => {
    if (msg.type === "site.hello") return { ok: true, data: { items: inbox } };
    if (msg.type === "fetch") return { ok: true, data: { status: 200 } };
    return { ok: true };
  });
  let onRuntime: (msg: unknown) => void = () => undefined;
  const posted: Array<Record<string, unknown>> = [];
  const win = { addEventListener: window.addEventListener.bind(window), postMessage: (m: Record<string, unknown>) => posted.push(m) } as unknown as Window;
  const stop = startSiteBridge({ win, origin: ORIGIN, runtime: { sendMessage, onMessage: { addListener: (fn) => { onRuntime = fn; } } } });
  const fromPage = (data: unknown, over: { origin?: string; source?: unknown } = {}) =>
    window.dispatchEvent(new MessageEvent("message", { data, origin: over.origin ?? ORIGIN, source: (over.source ?? win) as MessageEventSource }));
  return { sendMessage, posted, fromPage, runtime: (m: unknown) => onRuntime(m), stop, win };
}

let current: ReturnType<typeof setup> | undefined;
afterEach(() => { current?.stop(); current = undefined; });

const app = (type: string, nonce: string, extra: object = {}) => ({ source: "labshelf-app", nonce, type, ...extra });

describe("startSiteBridge", () => {
  it("8.2a announces itself without a nonce, so a page that said hello first says it again", () => {
    current = setup();
    expect(current.posted).toEqual([{ source: "labshelf-ext", type: "present" }]);
  });

  it("8.2a answers the handshake and hands the inbox to the page", async () => {
    current = setup([{ id: "c1" }]);
    current.fromPage(app("hello", "n1"));
    await flush();
    expect(current.sendMessage).toHaveBeenCalledWith({ type: "site.hello" });
    expect(current.posted.filter((m) => m.type !== "present")).toEqual([
      { source: "labshelf-ext", nonce: "n1", type: "ready" },
      { source: "labshelf-ext", nonce: "n1", type: "capture", item: { id: "c1" } },
    ]);
  });

  it("8.2a passes a live capture to the page and its ack to the background", async () => {
    current = setup();
    current.fromPage(app("hello", "n1"));
    await flush();
    current.runtime({ type: "site.capture", item: { id: "c2" } });
    expect(current.posted).toContainEqual({ source: "labshelf-ext", nonce: "n1", type: "capture", item: { id: "c2" } });
    current.fromPage(app("ack", "n1", { ids: ["c2"] }));
    await flush();
    expect(current.sendMessage).toHaveBeenCalledWith({ type: "site.ack", ids: ["c2"] });
  });

  it("8.2a relays a request and posts the background's reply", async () => {
    current = setup();
    current.fromPage(app("hello", "n1"));
    current.fromPage(app("request", "n1", { seq: 4, message: { type: "fetch", url: "https://dblp.org/x" } }));
    await flush();
    expect(current.posted).toContainEqual({ source: "labshelf-ext", nonce: "n1", type: "reply", seq: 4, ok: true, data: { status: 200 } });
  });

  it("8.2b ignores a page message from another origin or another window", async () => {
    current = setup();
    current.fromPage(app("hello", "n1"), { origin: "https://evil.example" });
    current.fromPage(app("hello", "n1"), { source: {} });
    await flush();
    expect(current.sendMessage).not.toHaveBeenCalled();
    expect(current.posted).toEqual([{ source: "labshelf-ext", type: "present" }]);
  });

  it("8.2b ignores messages without the handshake nonce, and a second handshake", async () => {
    current = setup();
    current.fromPage(app("ack", "n1", { ids: ["x"] }));
    current.fromPage(app("hello", "n1"));
    await flush();
    current.fromPage(app("ack", "other", { ids: ["x"] }));
    current.fromPage(app("index", "other", { index: { v: 1, version: 1, papers: [] } }));
    current.fromPage(app("hello", "n2"));
    await flush();
    expect(current.sendMessage.mock.calls.map(([m]) => m.type)).toEqual(["site.hello"]);
  });

  it("8.2b keeps a capture from the background until the page has said hello", async () => {
    current = setup();
    current.runtime({ type: "site.capture", item: { id: "c1" } });
    expect(current.posted.filter((m) => m.type === "capture")).toEqual([]);
  });
});
