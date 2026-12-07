/** Pins the site server (helper.md#transport): Origin and Host checks, siteHello, pairing through the injected confirm, siteAuth, several live sockets and the port fallback. */
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fakeLogger } from "../../support/fakeLogger";
import { decodeConnectionMessage, encodeConnectionMessage } from "../../../src/helper/helperPaths";
import { HELPER_VERSION, PROTOCOL_VERSION } from "../../../src/helper/helperMessages";
import { createSitePairingStore } from "../../../src/helper/node/sitePairing";
import { startSiteServer, type SiteSocket } from "../../../src/helper/node/siteServer";

const ORIGIN = "https://labshelf.org";
type Envelope = Record<string, unknown>;

/** A raw RFC 6455 client that sets any Origin and Host and reports the close code. */
class SiteClient {
  readonly closeCode: Promise<number | undefined>;
  private buffer = Buffer.alloc(0);
  private readonly messages: Envelope[] = [];
  private readonly waiting: Array<(message: Envelope) => void> = [];
  private setClose!: (code: number | undefined) => void;
  private constructor(private readonly socket: net.Socket) {
    this.closeCode = new Promise((resolve) => { this.setClose = resolve; });
    socket.on("close", () => this.setClose(undefined));
    socket.on("error", () => undefined);
  }

  static open(port: number, headers: { origin?: string; host?: string }): Promise<{ status: number; client: SiteClient }> {
    return new Promise((resolve) => {
      const socket = net.connect(port, "127.0.0.1");
      const client = new SiteClient(socket);
      let head = Buffer.alloc(0);
      const onHead = (chunk: Buffer) => {
        head = Buffer.concat([head, chunk]);
        const end = head.indexOf("\r\n\r\n");
        if (end < 0) { return; }
        socket.off("data", onHead);
        socket.on("data", (more: Buffer) => client.push(more));
        resolve({ status: Number(/^HTTP\/1\.1 (\d{3})/.exec(head.toString("latin1"))?.[1] ?? 0), client });
        client.push(head.subarray(end + 4));
      };
      socket.on("data", onHead);
      socket.once("close", () => resolve({ status: 0, client }));
      const lines = ["GET / HTTP/1.1", `Host: ${headers.host ?? `127.0.0.1:${port}`}`, "Upgrade: websocket", "Connection: Upgrade",
        `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`, "Sec-WebSocket-Version: 13", ...(headers.origin === undefined ? [] : [`Origin: ${headers.origin}`])];
      socket.once("connect", () => socket.write(`${lines.join("\r\n")}\r\n\r\n`));
    });
  }

  send(envelope: Envelope): void {
    const data = Buffer.from(encodeConnectionMessage({ v: PROTOCOL_VERSION, ...envelope }));
    const mask = randomBytes(4);
    for (let i = 0; i < data.length; i += 1) { data[i] = data[i]! ^ mask[i % 4]!; }
    const header = data.length < 126 ? Buffer.from([0x82, 0x80 | data.length]) : Buffer.from([0x82, 0x80 | 126, data.length >> 8, data.length & 255]);
    this.socket.write(Buffer.concat([header, mask, data]));
  }

  next(): Promise<Envelope> {
    const ready = this.messages.shift();
    return ready ? Promise.resolve(ready) : new Promise((resolve) => this.waiting.push(resolve));
  }

  destroy(): void { this.socket.destroy(); }

  private push(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length < 2) { return; }
      let length = this.buffer[1]! & 0x7f;
      let offset = 2;
      if (length === 126) { if (this.buffer.length < 4) { return; } length = this.buffer.readUInt16BE(2); offset = 4; }
      if (this.buffer.length < offset + length) { return; }
      const opcode = this.buffer[0]! & 0x0f;
      const data = this.buffer.subarray(offset, offset + length);
      this.buffer = this.buffer.subarray(offset + length);
      if (opcode === 0x8) { this.setClose(data.length >= 2 ? data.readUInt16BE(0) : undefined); continue; }
      if (opcode !== 0x2) { continue; }
      const message = decodeConnectionMessage(data).envelope;
      const waiter = this.waiting.shift();
      if (waiter) { waiter(message); } else { this.messages.push(message); }
    }
  }
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function occupy(port: number): Promise<net.Server> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return server;
}

let dir: string;
let file: string;
let confirm: jest.Mock<Promise<boolean>, [{ origin: string; label: string }]>;
let handled: Array<{ socket: SiteSocket; envelope: Envelope }>;
let servers: Array<{ close(): Promise<void> }>;
let blockers: net.Server[];
let clients: SiteClient[];
let closed: SiteSocket[];

async function start(options: { ports?: number[] } = {}) {
  const server = await startSiteServer({
    ports: options.ports ?? [await freePort()], allowedOrigins: [ORIGIN], pairing: createSitePairingStore(file), logger: fakeLogger(),
    confirmPairing: (request) => confirm(request),
    answerer: (socket) => ({
      handle: (envelope, _payload, send) => { handled.push({ socket, envelope }); send({ v: PROTOCOL_VERSION, id: envelope.id, type: "authed" }); },
      drain: async () => undefined,
      close: () => { closed.push(socket); },
    }),
  });
  servers.push(server);
  return server;
}

async function connect(port: number, headers: { origin?: string; host?: string } = { origin: ORIGIN }) {
  const opened = await SiteClient.open(port, headers);
  clients.push(opened.client);
  return opened;
}

async function pair(port: number, label = "Firefox"): Promise<{ client: SiteClient; reply: Envelope }> {
  const { client } = await connect(port);
  client.send({ id: "p", type: "pairRequest", label });
  return { client, reply: await client.next() };
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "site-server-"));
  file = path.join(dir, "site-pairings.json");
  confirm = jest.fn(async () => true);
  handled = [];
  closed = [];
  servers = [];
  blockers = [];
  clients = [];
});
afterEach(async () => {
  clients.forEach((client) => client.destroy());
  await Promise.all(servers.map((server) => server.close()));
  await Promise.all(blockers.map((blocker) => new Promise((resolve) => blocker.close(resolve))));
  await fs.rm(dir, { recursive: true, force: true });
});

describe("startSiteServer upgrade checks", () => {
  it("2.1a refuses a wrong or missing Origin with 403", async () => {
    const { port } = await start();
    for (const origin of ["http://labshelf.org", "https://evil.labshelf.org", "chrome-extension://abcdefghijklmnop", "https://labshelf.org:443", undefined]) {
      expect((await connect(port, origin === undefined ? {} : { origin })).status).toBe(403);
    }
  });

  it("2.1a refuses a foreign Host or another port with 403", async () => {
    const { port } = await start();
    for (const host of ["evil.example:27183", `evil.example:${port}`, `127.0.0.1:${port + 1}`, "127.0.0.1", `[::1]:${port}`]) {
      expect((await connect(port, { origin: ORIGIN, host })).status).toBe(403);
    }
  });

  it("2.1a accepts https://labshelf.org on 127.0.0.1 and localhost", async () => {
    const { port } = await start();
    expect((await connect(port, { origin: ORIGIN, host: `127.0.0.1:${port}` })).status).toBe(101);
    expect((await connect(port, { origin: ORIGIN, host: `localhost:${port}` })).status).toBe(101);
  });

  it("2.1a answers siteHello unauthenticated with the helper id and version", async () => {
    const { port } = await start();
    const { client } = await connect(port);
    client.send({ id: "h", type: "siteHello" });
    const reply = await client.next();
    expect(reply).toEqual({ v: PROTOCOL_VERSION, id: "h", type: "siteHelloReply", helperId: await createSitePairingStore(file).helperId(), version: HELPER_VERSION });
  });
});

describe("startSiteServer pairing", () => {
  it("2.1b runs pairRequest through confirmPairing once and returns a secret whose hash only is stored", async () => {
    const { port } = await start();
    const { reply } = await pair(port, "Firefox");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith({ origin: ORIGIN, label: "Firefox" });
    expect(reply).toMatchObject({ id: "p", type: "pairResult", ok: true });
    const secret = reply.secret as string;
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await fs.readFile(file, "utf8")).not.toContain(secret);
    if (process.platform !== "win32") { expect((await fs.stat(file)).mode & 0o777).toBe(0o600); }
    expect(await createSitePairingStore(file).list()).toHaveLength(1);
  });

  it("2.1b answers a refusal with pairResult refused and stores nothing", async () => {
    confirm.mockResolvedValue(false);
    const { port } = await start();
    const { reply } = await pair(port);
    expect(reply).toEqual({ v: PROTOCOL_VERSION, id: "p", type: "pairResult", ok: false, reason: "refused" });
    expect(await createSitePairingStore(file).list()).toEqual([]);
  });

  it("2.1b refuses a sixth attempt within a minute without calling confirmPairing", async () => {
    confirm.mockResolvedValue(false);
    const { port } = await start();
    const { client } = await connect(port);
    for (let i = 0; i < 5; i += 1) {
      client.send({ id: `p${i}`, type: "pairRequest", label: "Chrome" });
      expect(await client.next()).toMatchObject({ type: "pairResult", ok: false, reason: "refused" });
    }
    client.send({ id: "p5", type: "pairRequest", label: "Chrome" });
    expect(await client.next()).toEqual({ v: PROTOCOL_VERSION, id: "p5", type: "pairResult", ok: false, reason: "rate_limited" });
    expect(confirm).toHaveBeenCalledTimes(5);
  });

  it("2.1b keeps one dialog open at a time: a second request meanwhile is busy", async () => {
    let approve!: (value: boolean) => void;
    confirm.mockImplementation(() => new Promise((resolve) => { approve = resolve; }));
    const { port } = await start();
    const first = await connect(port);
    first.client.send({ id: "a", type: "pairRequest", label: "Chrome" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await pair(port, "Firefox");
    expect(second.reply).toMatchObject({ id: "p", type: "pairResult", ok: false, reason: "busy" });
    approve(true);
    expect(await first.client.next()).toMatchObject({ id: "a", ok: true });
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

describe("startSiteServer authentication", () => {
  it("2.1c accepts the stored secret after a restart and closes 4401 on any other", async () => {
    const before = await start();
    const { reply } = await pair(before.port);
    await before.close();
    const { port } = await start();
    const good = await connect(port);
    good.client.send({ id: "a", type: "siteAuth", pairingId: reply.pairingId, secret: reply.secret });
    expect(await good.client.next()).toEqual({ v: PROTOCOL_VERSION, id: "a", type: "siteAuthResult", ok: true });
    const bad = await connect(port);
    bad.client.send({ id: "a", type: "siteAuth", pairingId: reply.pairingId, secret: "C".repeat(43) });
    expect(await bad.client.closeCode).toBe(4401);
  });

  it("2.1c closes a socket that sends anything but siteHello or pairRequest before siteAuth", async () => {
    const { port } = await start();
    for (const envelope of [{ id: "x", type: "save", projectId: "p", path: "a.tex" }, { id: "x", type: "unpair" }, { id: "x", type: "auth", token: "t" }, { id: "x", type: "nonsense" }]) {
      const { client } = await connect(port);
      client.send(envelope);
      expect(await client.closeCode).toBeDefined();
    }
    expect(handled).toEqual([]);
  });

  it("2.1c keeps two authenticated sockets live and dispatches each to its answerer", async () => {
    const { port } = await start();
    const { reply } = await pair(port);
    const sockets = [await connect(port), await connect(port)];
    for (const { client } of sockets) {
      client.send({ id: "a", type: "siteAuth", pairingId: reply.pairingId, secret: reply.secret });
      expect(await client.next()).toMatchObject({ type: "siteAuthResult", ok: true });
    }
    sockets[0]!.client.send({ id: "m1", type: "save", projectId: "p", path: "a.tex" });
    sockets[1]!.client.send({ id: "m2", type: "save", projectId: "p", path: "b.tex" });
    expect(await sockets[0]!.client.next()).toMatchObject({ id: "m1" });
    expect(await sockets[1]!.client.next()).toMatchObject({ id: "m2" });
    expect(handled.map((entry) => entry.envelope.id)).toEqual(["m1", "m2"]);
    expect(handled[0]!.socket.pairingId).toBe(reply.pairingId);
    expect(handled[0]!.socket).not.toBe(handled[1]!.socket);
  });

  it("2.3a calls the close hook once when an authenticated socket closes and leaves the other socket live", async () => {
    const { port } = await start();
    const { reply } = await pair(port);
    const sockets = [await connect(port), await connect(port)];
    for (const { client } of sockets) {
      client.send({ id: "a", type: "siteAuth", pairingId: reply.pairingId, secret: reply.secret });
      await client.next();
    }
    expect(closed).toEqual([]);
    sockets[0]!.client.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(closed).toHaveLength(1);
    expect(closed[0]!.pairingId).toBe(reply.pairingId);
    sockets[1]!.client.send({ id: "m2", type: "save", projectId: "p", path: "b.tex" });
    expect(await sockets[1]!.client.next()).toMatchObject({ id: "m2" });
    expect(closed).toHaveLength(1);
  });

  it("2.3a does not call a close hook for a socket that never authenticated", async () => {
    const { port } = await start();
    const { client } = await connect(port);
    client.send({ id: "h", type: "siteHello" });
    await client.next();
    client.destroy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(closed).toEqual([]);
  });

  it("A2 unpair removes the socket's own pairing and closes its sockets", async () => {
    const { port } = await start();
    const { reply } = await pair(port);
    const other = await pair(port, "Chrome");
    const { client } = await connect(port);
    client.send({ id: "a", type: "siteAuth", pairingId: reply.pairingId, secret: reply.secret });
    await client.next();
    client.send({ id: "u", type: "unpair" });
    expect(await client.closeCode).toBeDefined();
    const labels = (await createSitePairingStore(file).list()).map((entry) => entry.label);
    expect(labels).toEqual(["Chrome"]);
    expect(other.reply.ok).toBe(true);
    const again = await connect(port);
    again.client.send({ id: "a", type: "siteAuth", pairingId: reply.pairingId, secret: reply.secret });
    expect(await again.client.closeCode).toBe(4401);
  });
});

describe("startSiteServer ports", () => {
  it("2.1d binds the next port when the first is in use and reports it", async () => {
    const [first, second] = [await freePort(), await freePort()];
    blockers.push(await occupy(first));
    const server = await start({ ports: [first, second] });
    expect(server.port).toBe(second);
  });

  it("2.1d rejects with a clear error when every port is in use", async () => {
    const [first, second] = [await freePort(), await freePort()];
    blockers.push(await occupy(first), await occupy(second));
    await expect(start({ ports: [first, second] })).rejects.toThrow(new RegExp(`${first}.*${second}.*in use|in use.*${first}`));
  });
});
