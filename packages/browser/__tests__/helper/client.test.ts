// Pins the WebSocket transport to LabShelf Helper: binary frames, the session url, text frames and a socket that closes before opening.
import { decodeConnectionMessage, encodeConnectionMessage, PROTOCOL_VERSION } from "@labshelf/core/helper";
import { openHelperSocket, type HelperConnectionConstructor } from "../../src/helper/client";

class FakeSocket {
  static last: FakeSocket | undefined;
  binaryType = "blob";
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly sent: Uint8Array[] = [];
  closed = false;
  constructor(readonly url: string) { FakeSocket.last = this; }
  send(bytes: Uint8Array): void { this.sent.push(bytes); }
  close(): void { this.closed = true; }
}
const Socket = FakeSocket as unknown as HelperConnectionConstructor;

async function opened() {
  const pending = openHelperSocket("ws://127.0.0.1:4321/", Socket);
  const socket = FakeSocket.last!;
  socket.onopen?.();
  return { socket, transport: await pending };
}

it("opens the url in arraybuffer mode and frames messages with their payload", async () => {
  const { socket, transport } = await opened();
  expect(socket.url).toBe("ws://127.0.0.1:4321/");
  expect(socket.binaryType).toBe("arraybuffer");
  transport.post({ type: "templateThumbnail", requestId: "3" }, Uint8Array.of(1, 2));
  expect(decodeConnectionMessage(socket.sent[0]!)).toEqual({ envelope: { type: "templateThumbnail", requestId: "3" }, payload: Uint8Array.of(1, 2) });
  transport.close();
  expect(socket.closed).toBe(true);
});

it("decodes binary frames and reports a text frame as an unreadable message", async () => {
  const { socket, transport } = await opened();
  const received: Array<[unknown, Uint8Array]> = [];
  transport.onMessage((message, payload) => received.push([message, payload]));
  const bytes = encodeConnectionMessage({ v: PROTOCOL_VERSION, id: "1", type: "authed" }, Uint8Array.of(7));
  socket.onmessage?.({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  socket.onmessage?.({ data: "hello" });
  expect(received).toEqual([[{ v: PROTOCOL_VERSION, id: "1", type: "authed" }, Uint8Array.of(7)], ["a text frame", new Uint8Array(0)]]);
});

it("reports the close reason, or the code when there is none, after opening", async () => {
  const { socket, transport } = await opened();
  const reasons: Array<string | undefined> = [];
  transport.onClose((reason) => reasons.push(reason));
  socket.onclose?.({ code: 1006, reason: "" });
  expect(reasons).toEqual(["WebSocket closed with code 1006"]);
});

it("rejects with did not open when the socket closes before opening", async () => {
  const pending = openHelperSocket("ws://127.0.0.1:4321/", Socket);
  FakeSocket.last!.onclose?.({ code: 1006, reason: "refused" });
  await expect(pending).rejects.toThrow("LabShelf Helper socket did not open: refused");
});

describe("createBrowserLatexHelper on the site", () => {
  afterEach(() => { jest.resetModules(); jest.dontMock("../../src/platform/extensionPort"); jest.dontMock("../../src/platform"); jest.dontMock("../../src/helper/siteHelper"); });

  it("opens its session over the paired Helper's site socket and never calls native messaging", async () => {
    const logger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };
    const connectBrowserNative = jest.fn();
    const openSession = jest.fn(async () => ({ status: { state: "not-installed" } }));
    jest.resetModules();
    jest.doMock("../../src/platform/extensionPort", () => ({ runsOnSite: () => true }));
    jest.doMock("../../src/platform", () => ({
      bx: { runtime: { getManifest: () => ({ version: "1.0.0" }) } }, connectBrowserNative, createBrowserLogger: () => logger,
    }));
    jest.doMock("../../src/helper/siteHelper", () => ({ createSiteHelper: () => ({ client: { openSession } }) }));
    const { createBrowserLatexHelper } = require("../../src/helper/client") as typeof import("../../src/helper/client");
    const helper = createBrowserLatexHelper(logger);
    await expect(helper.connect()).resolves.toEqual({ state: "not-installed" });
    expect(openSession).toHaveBeenCalledTimes(1);
    expect(connectBrowserNative).not.toHaveBeenCalled();
  });
});

describe("createBrowserLatexHelper in the extension", () => {
  afterEach(() => { jest.resetModules(); jest.dontMock("../../src/platform/extensionPort"); jest.dontMock("../../src/platform"); jest.dontMock("../../src/helper/siteHelper"); });

  it("8.4 has no native messaging: it connects through the site Helper whatever the page, and the platform exports no connectBrowserNative", async () => {
    const logger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) };
    const openSession = jest.fn(async () => ({ status: { state: "not-installed" } }));
    jest.resetModules();
    jest.doMock("../../src/platform/extensionPort", () => ({ runsOnSite: () => false }));
    jest.doMock("../../src/platform", () => ({ bx: {}, createBrowserLogger: () => logger }));
    jest.doMock("../../src/helper/siteHelper", () => ({ createSiteHelper: () => ({ client: { openSession } }) }));
    const { createBrowserLatexHelper } = require("../../src/helper/client") as typeof import("../../src/helper/client");
    await expect(createBrowserLatexHelper(logger).connect()).resolves.toEqual({ state: "not-installed" });
    expect(openSession).toHaveBeenCalledTimes(1);
    jest.dontMock("../../src/platform");
    expect(Object.keys(jest.requireActual("../../src/platform"))).not.toContain("connectBrowserNative");
  });
});
