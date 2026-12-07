// `labshelf-helper --serve`: the Helper without stdin, as the one site-server instance of this machine. A second launch (or a labshelf:// link) that finds a
// Helper on the port exits 0. Pairing asks through a native dialog the Helper words itself; the page's label is the only page text in it.
// CONTRACT: documents/contracts/helper.md#transport
import { randomBytes } from "node:crypto";
import * as net from "node:net";

import { PROTOCOL_VERSION, SITE_ORIGIN, decodeConnectionMessage, encodeConnectionMessage } from "@labshelf/core/helper";
import type { HelperAnswerer, SiteServerOptions, SitePairingStore, SiteSocket, ConfirmText } from "@labshelf/core/helper/node";

type ILogger = SiteServerOptions["logger"];

const LOG_MODULE = "helper-serve";
const LABEL_SHOWN_LENGTH = 60;
const PROBE_TIMEOUT_MS = 1500;
const DEV_ORIGIN_FLAG = "--dev-origin";
const URL_SCHEME = "labshelf://";

export interface ServeHelperDeps {
  /** The process's arguments after the program: `--serve` or a labshelf:// URL, and optionally `--dev-origin <origin>`. */
  argv: readonly string[];
  /** The site server's ports, fixed port first. */
  ports: readonly number[];
  pairing: SitePairingStore;
  startSiteServer(options: SiteServerOptions): Promise<{ port: number; close(): Promise<void> }>;
  /** The port a LabShelf Helper already answers siteHello on, if any. */
  findRunningHelper(ports: readonly number[]): Promise<number | undefined>;
  /** The native yes/no dialog; false on refusal, give-up or no dialog tool. */
  confirm(text: ConfirmText): Promise<boolean>;
  /** The handlers of one authenticated site socket: the same ones a stdio session uses. */
  answerer(socket: SiteSocket): HelperAnswerer;
  logger: ILogger;
  /** Where SIGTERM and SIGINT come from; the process when absent. */
  signals?: Pick<NodeJS.Process, "once" | "off">;
  /** Runs after the server closed, to release what the answerer holds. */
  onClose?(): Promise<void>;
}

/** The origin of a `--dev-origin` flag. Everything a labshelf:// URL carries is skipped: the link only launches. */
function devOrigins(argv: readonly string[]): string[] {
  const own = argv.filter((arg) => !arg.startsWith(URL_SCHEME));
  const origins: string[] = [];
  for (let index = 0; index < own.length; index += 1) {
    const arg = own[index]!;
    const value = arg === DEV_ORIGIN_FLAG ? own[index + 1] : arg.startsWith(`${DEV_ORIGIN_FLAG}=`) ? arg.slice(DEV_ORIGIN_FLAG.length + 1) : undefined;
    if (value === undefined && arg !== DEV_ORIGIN_FLAG) { continue; }
    if (value === undefined || !/^https?:\/\/[^/?#\s]+$/.test(value)) { throw new Error(`${DEV_ORIGIN_FLAG} needs an http or https origin without a path`); }
    origins.push(value);
  }
  return origins;
}

const printable = (text: string): string => [...text].filter((char) => char.charCodeAt(0) >= 0x20 && char.charCodeAt(0) !== 0x7f).join("");

/** The dialog the Helper shows for a pairRequest; the label is stripped of control characters and cut to LABEL_SHOWN_LENGTH. */
function pairingText(origin: string, label: string): ConfirmText {
  const shown = printable(label).slice(0, LABEL_SHOWN_LENGTH);
  return {
    title: "LabShelf Helper",
    message: `Allow ${origin} in the browser "${shown}" to use LabShelf Helper on this computer?\n\nIt will be able to build your projects and read and write the folders you open in LabShelf.`,
    accept: "Allow",
    refuse: "Don't allow",
  };
}

export async function serveHelper(deps: ServeHelperDeps): Promise<number> {
  const { logger, ports } = deps;
  const allowedOrigins = [SITE_ORIGIN, ...devOrigins(deps.argv)];
  const running = await deps.findRunningHelper(ports);
  if (running !== undefined) {
    void logger.log("INFO", LOG_MODULE, "A LabShelf Helper already serves the site", { port: running });
    return 0;
  }
  const server = await deps.startSiteServer({
    ports, allowedOrigins, pairing: deps.pairing, logger, answerer: deps.answerer,
    confirmPairing: ({ origin, label }) => deps.confirm(pairingText(origin, label)),
  });
  void logger.log("INFO", LOG_MODULE, "Serving the site", { port: server.port });
  const signals = deps.signals ?? process;
  await new Promise<void>((resolve) => {
    const stop = (): void => { signals.off("SIGTERM", stop); signals.off("SIGINT", stop); resolve(); };
    signals.once("SIGTERM", stop);
    signals.once("SIGINT", stop);
  });
  await server.close();
  await deps.onClose?.();
  return 0;
}

// --- The probe ---

/** One masked client frame (RFC 6455) carrying `data` as a binary message. */
function clientFrame(data: Uint8Array): Buffer {
  const mask = randomBytes(4);
  const body = Buffer.from(data);
  for (let index = 0; index < body.length; index += 1) { body[index] = body[index]! ^ mask[index % 4]!; }
  const header = body.length < 126 ? Buffer.from([0x82, 0x80 | body.length]) : Buffer.from([0x82, 0x80 | 126, body.length >> 8, body.length & 255]);
  return Buffer.concat([header, mask, body]);
}

/** The payload of the first complete server frame in `buffer` (server frames are unmasked, small here), or undefined while incomplete. */
function firstServerFrame(buffer: Buffer): Buffer | undefined | null {
  if (buffer.length < 2) { return undefined; }
  const small = buffer[1]! & 0x7f;
  if (small === 127) { return null; }
  const offset = small === 126 ? 4 : 2;
  if (buffer.length < offset) { return undefined; }
  const length = small === 126 ? buffer.readUInt16BE(2) : small;
  return buffer.length < offset + length ? undefined : buffer.subarray(offset, offset + length);
}

function isHelperReply(frame: Buffer): boolean {
  try {
    const { envelope } = decodeConnectionMessage(frame);
    return (envelope as { type?: unknown }).type === "siteHelloReply" && typeof (envelope as { helperId?: unknown }).helperId === "string";
  } catch {
    return false;
  }
}

/** Whether a LabShelf Helper answers a siteHello on `port`; any other listener, silence or an error is false. */
function probePort(port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    let buffer = Buffer.alloc(0);
    let upgraded = false;
    const finish = (found: boolean): void => { clearTimeout(timer); socket.destroy(); resolve(found); };
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.on("error", () => finish(false));
    socket.on("close", () => finish(false));
    socket.once("connect", () => {
      socket.write([
        "GET / HTTP/1.1", `Host: 127.0.0.1:${port}`, "Upgrade: websocket", "Connection: Upgrade",
        `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`, "Sec-WebSocket-Version: 13", `Origin: ${SITE_ORIGIN}`, "", "",
      ].join("\r\n"));
    });
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const end = buffer.indexOf("\r\n\r\n");
        if (end < 0) { return; }
        if (!/^HTTP\/1\.1 101/.test(buffer.subarray(0, end).toString("latin1"))) { finish(false); return; }
        upgraded = true;
        buffer = buffer.subarray(end + 4);
        socket.write(clientFrame(encodeConnectionMessage({ v: PROTOCOL_VERSION, id: "probe", type: "siteHello" })));
      }
      const frame = firstServerFrame(buffer);
      if (frame === null) { finish(false); } else if (frame) { finish(isHelperReply(frame)); }
    });
  });
}

/** The first of `ports` where a LabShelf Helper answers siteHello, or undefined. */
export async function probeSiteHelper(ports: readonly number[], timeoutMs: number = PROBE_TIMEOUT_MS): Promise<number | undefined> {
  for (const port of ports) {
    if (await probePort(port, timeoutMs)) { return port; }
  }
  return undefined;
}
