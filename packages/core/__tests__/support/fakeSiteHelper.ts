/** A fake labshelf.org Helper site server behind `openSocket`: siteHello, pairRequest, siteAuth and unpair as helper.md#site-path says, siteReady, and any extra handlers for authenticated sockets. */
import { decodeConnectionMessage, encodeConnectionMessage } from "../../src/helper/helperPaths";
import { PROTOCOL_VERSION, type ToHelperMessage, type ToPageMessage } from "../../src/helper/helperMessages";
import type { HelperHandlers } from "../../src/helper/node/helperHandlers";
import { parseHelperMessage } from "../../src/helper/parseHelperMessage";
import type { HelperSocket } from "../../src/helper/siteHelperClient";

export interface FakeSocket extends HelperSocket {
  readonly url: string;
  authed: boolean;
  /** Closes from the Helper side, as a dropped connection or a refusal. */
  drop(code?: number, reason?: string): void;
}

export interface FakeSiteHelper {
  openSocket(url: string): HelperSocket;
  /** Every url the client opened, in order. */
  readonly urls: string[];
  readonly sockets: FakeSocket[];
  /** Every message the Helper received, by type. */
  readonly received: ToHelperMessage[];
  /** pairingId to secret. */
  readonly pairings: Map<string, string>;
  /** The port the Helper listens on, or undefined when none answers. */
  port: number | undefined;
  pairAnswer: "accept" | "refused";
  /** The protocol the siteReady reply carries. */
  protocol: number;
  /** Request types the Helper never answers, to leave requests in flight. */
  readonly hold: Set<string>;
  /** Pushes a message to every authenticated socket. */
  push(message: ToPageMessage): void;
  dropAll(): void;
}

const later = (run: () => void): void => { setTimeout(run, 0); };
let secretCount = 0;
const newSecret = (): string => `s${String(++secretCount).padStart(42, "0")}`;

export function createFakeSiteHelper(options: { port?: number; handlers?: HelperHandlers } = {}): FakeSiteHelper {
  const helper: FakeSiteHelper = {
    urls: [], sockets: [], received: [], pairings: new Map(), port: options.port, pairAnswer: "accept", protocol: PROTOCOL_VERSION, hold: new Set(),
    openSocket: (url) => open(url),
    push: (message) => { for (const socket of helper.sockets) if (socket.authed) send(socket, message); },
    dropAll: () => { for (const socket of [...helper.sockets]) socket.drop(1006, "dropped"); },
  };
  const closedSockets = new WeakSet<FakeSocket>();

  function send(socket: FakeSocket, message: object, payload?: Uint8Array): void {
    if (closedSockets.has(socket)) return;
    const bytes = encodeConnectionMessage(message, payload);
    later(() => { if (!closedSockets.has(socket)) socket.onmessage?.({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }); });
  }

  function open(url: string): HelperSocket {
    helper.urls.push(url);
    const port = Number(new URL(url).port);
    const socket: FakeSocket = {
      url, authed: false, binaryType: "blob",
      onopen: null, onmessage: null, onclose: null, onerror: null,
      send: (data) => { void receive(socket, data); },
      close: (code = 1000, reason = "") => socket.drop(code, reason),
      drop: (code = 1006, reason = "") => {
        if (closedSockets.has(socket)) return;
        closedSockets.add(socket);
        helper.sockets.splice(helper.sockets.indexOf(socket), 1);
        later(() => socket.onclose?.({ code, reason }));
      },
    };
    if (port !== helper.port) {
      closedSockets.add(socket);
      later(() => { socket.onerror?.({}); socket.onclose?.({ code: 1006, reason: "" }); });
      return socket;
    }
    helper.sockets.push(socket);
    later(() => socket.onopen?.({}));
    return socket;
  }

  async function receive(socket: FakeSocket, data: Uint8Array): Promise<void> {
    const { envelope, payload } = decodeConnectionMessage(data);
    const parsed = parseHelperMessage(envelope, "toHelper");
    if (!parsed.ok) { socket.drop(1008, "invalid"); return; }
    const message = parsed.message;
    helper.received.push(message);
    if (helper.hold.has(message.type)) return;
    const { id } = message;
    switch (message.type) {
      case "siteHello": send(socket, { v: PROTOCOL_VERSION, id, type: "siteHelloReply", helperId: "fake-helper", version: "1.0.0" }); return;
      case "pairRequest": {
        if (helper.pairAnswer === "refused") { send(socket, { v: PROTOCOL_VERSION, id, type: "pairResult", ok: false, reason: "refused" }); return; }
        const pairingId = `p${helper.pairings.size + 1}`;
        const secret = newSecret();
        helper.pairings.set(pairingId, secret);
        send(socket, { v: PROTOCOL_VERSION, id, type: "pairResult", ok: true, pairingId, secret });
        return;
      }
      case "siteAuth":
        if (socket.authed || helper.pairings.get(message.pairingId) !== message.secret) { socket.drop(4401, "unknown pairing"); return; }
        socket.authed = true;
        send(socket, { v: PROTOCOL_VERSION, id, type: "siteAuthResult", ok: true });
        return;
      default:
    }
    if (!socket.authed) { socket.drop(1008, "before siteAuth"); return; }
    if (message.type === "unpair") {
      for (const [pairingId] of helper.pairings) helper.pairings.delete(pairingId);
      for (const other of [...helper.sockets]) other.drop(1000, "pairing removed");
      return;
    }
    if (message.type === "siteReady") {
      send(socket, { v: PROTOCOL_VERSION, id, type: "ready", protocol: helper.protocol, helperVersion: "1.0.0", host: "helper", tex: { source: "none", complete: false }, capabilities: ["printPdf", "fileSystem"] });
      return;
    }
    const handler = options.handlers?.[message.type];
    if (!handler) { send(socket, { v: PROTOCOL_VERSION, id, type: "error", code: "unknown-type", message: message.type }); return; }
    await handler(message, (reply, bytes) => send(socket, reply, bytes), payload.length > 0 ? payload : undefined);
  }

  return helper;
}
