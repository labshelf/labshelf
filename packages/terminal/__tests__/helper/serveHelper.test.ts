// Pins `labshelf-helper --serve`: one instance per machine, the pairing dialog's wording, a labshelf:// argument that only launches, and the probe that finds a running Helper.
import * as net from "node:net";
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { createSitePairingStore, startSiteServer } from "@labshelf/core/helper/node";
import { SITE_ORIGIN } from "@labshelf/core/helper";
import { probeSiteHelper, serveHelper, type ServeHelperDeps } from "../../src/helper/serveHelper";

const logger = { log: async () => undefined, error: async () => undefined };
const answerer = () => ({ handle: () => undefined, drain: async () => undefined });

function harness(overrides: Partial<ServeHelperDeps> = {}) {
  const signals = new EventEmitter();
  const close = jest.fn(async () => undefined);
  const start = jest.fn(async (_options: Parameters<ServeHelperDeps["startSiteServer"]>[0]) => ({ port: 27183, close }));
  const deps: ServeHelperDeps = {
    argv: ["--serve"], ports: [27183, 27184], pairing: {} as ServeHelperDeps["pairing"], startSiteServer: start,
    findRunningHelper: async () => undefined, confirm: async () => true, answerer, logger, signals,
    ...overrides,
  };
  return { deps, signals, start, close };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("serveHelper", () => {
  it("2.2b starts the site server once and resolves 0 after SIGTERM, closing the server", async () => {
    const { deps, signals, start, close } = harness();
    const done = serveHelper(deps);
    await settle();
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]![0]).toMatchObject({ ports: [27183, 27184], allowedOrigins: [SITE_ORIGIN] });
    expect(close).not.toHaveBeenCalled();
    signals.emit("SIGTERM");
    await expect(done).resolves.toBe(0);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("2.2b stops on SIGINT too, and runs onClose after the server closed", async () => {
    const order: string[] = [];
    const { deps, signals, close } = harness({ onClose: async () => { order.push("onClose"); } });
    close.mockImplementation(async () => { order.push("close"); });
    const done = serveHelper(deps);
    await settle();
    signals.emit("SIGINT");
    await expect(done).resolves.toBe(0);
    expect(order).toEqual(["close", "onClose"]);
  });

  it("2.2b returns 0 without binding when a LabShelf Helper already answers on a port", async () => {
    const findRunningHelper = jest.fn(async () => 27184);
    const { deps, start } = harness({ findRunningHelper });
    await expect(serveHelper(deps)).resolves.toBe(0);
    expect(findRunningHelper).toHaveBeenCalledWith([27183, 27184]);
    expect(start).not.toHaveBeenCalled();
  });

  it("2.2b treats a labshelf:// argument exactly like --serve and reads nothing from it", async () => {
    const url = "labshelf://pair?origin=http://evil.example&--dev-origin=http://evil.example&label=x";
    const { deps, signals, start } = harness({ argv: [url] });
    const done = serveHelper(deps);
    await settle();
    expect(start.mock.calls[0]![0].allowedOrigins).toEqual([SITE_ORIGIN]);
    signals.emit("SIGTERM");
    await expect(done).resolves.toBe(0);
    const running = harness({ argv: [url], findRunningHelper: async () => 27183 });
    await expect(serveHelper(running.deps)).resolves.toBe(0);
    expect(running.start).not.toHaveBeenCalled();
  });

  it("2.2b adds the origin of --dev-origin, and only a plain http or https origin", async () => {
    const accepted = harness({ argv: ["--serve", "--dev-origin", "http://localhost:5173"] });
    const done = serveHelper(accepted.deps);
    await settle();
    expect(accepted.start.mock.calls[0]![0].allowedOrigins).toEqual([SITE_ORIGIN, "http://localhost:5173"]);
    accepted.signals.emit("SIGTERM");
    await done;
    await expect(serveHelper(harness({ argv: ["--serve", "--dev-origin", "file:///etc"] }).deps)).rejects.toThrow(/dev-origin/);
  });

  it("2.2b words the pairing dialog itself, with the label stripped of control characters and cut to 60", async () => {
    const confirm = jest.fn(async () => true);
    const { deps, signals, start } = harness({ confirm });
    const done = serveHelper(deps);
    await settle();
    const { confirmPairing } = start.mock.calls[0]![0];
    await expect(confirmPairing({ origin: SITE_ORIGIN, label: `Chrom\u0007e\n${"x".repeat(100)}` })).resolves.toBe(true);
    const text = confirm.mock.calls[0]![0] as { title: string; message: string; accept: string; refuse: string };
    expect(text.message).toContain(SITE_ORIGIN);
    expect(text.message).toContain(`Chrome${"x".repeat(54)}`);
    expect(text.message).not.toContain("x".repeat(55));
    expect(/[\u0000-\u001f\u007f]/.test(text.title + text.accept + text.refuse + text.message.replace(/\n/g, ""))).toBe(false);
    signals.emit("SIGTERM");
    await done;
  });

  it("2.2b hands the site sockets the injected answerer", async () => {
    const make = jest.fn(answerer);
    const { deps, signals, start } = harness({ answerer: make });
    const done = serveHelper(deps);
    await settle();
    const socket = { pairingId: "p", origin: SITE_ORIGIN, close: () => undefined };
    expect(start.mock.calls[0]![0].answerer(socket)).toBeDefined();
    expect(make).toHaveBeenCalledWith(socket);
    signals.emit("SIGTERM");
    await done;
  });
});

describe("probeSiteHelper", () => {
  const freePort = async (): Promise<number> => new Promise((resolve) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => { const { port } = server.address() as net.AddressInfo; server.close(() => resolve(port)); });
  });

  it("2.2b finds the port of a running site server, skipping ports nobody listens on", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "serve-helper-"));
    const port = await freePort();
    const server = await startSiteServer({
      ports: [port], allowedOrigins: [SITE_ORIGIN], pairing: createSitePairingStore(path.join(dir, "pairings.json")),
      confirmPairing: async () => false, answerer, logger,
    });
    try {
      await expect(probeSiteHelper([await freePort(), port], 2000)).resolves.toBe(port);
    } finally {
      await server.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("2.2b ignores a listener that is not a LabShelf Helper", async () => {
    const silent = net.createServer((socket) => { socket.on("error", () => undefined); socket.write("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n"); });
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const { port } = silent.address() as net.AddressInfo;
    try {
      await expect(probeSiteHelper([port], 300)).resolves.toBeUndefined();
    } finally {
      silent.close();
    }
  });
});
