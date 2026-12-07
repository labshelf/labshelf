// Runs the site server: a loopback WebSocket on the fixed port (or the first free fallback) that https://labshelf.org reaches. A socket may
// send siteHello and pairRequest unauthenticated; siteAuth with a pairing's secret opens it to the Helper's handlers. Several sockets may be live.
// CONTRACT: documents/contracts/helper.md#transport
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";

import type { ILogger } from "../../ports/index.js";
import { formatError } from "../../errors/index.js";
import { HELPER_VERSION, PROTOCOL_VERSION, type ToPageMessage } from "../helperMessages.js";
import { parseHelperMessage } from "../parseHelperMessage.js";
import { MAX_PAIR_ATTEMPTS, PAIR_WINDOW_MS, SITE_AUTH_FAILED_CLOSE, isSiteRequest, type PairResult, type SiteRequest } from "../siteMessages.js";
import { AUTH_TIMEOUT_MS, LoopbackSocket, checkSiteUpgrade, closeOnce, type ConnectionEnvelope } from "./helperConnection.js";
import type { HelperAnswerer } from "./helperHandlers.js";
import type { SitePairingStore } from "./sitePairing.js";

const LOG_MODULE = "helper-site";

/** An authenticated site socket, as the answerer sees it. */
export interface SiteSocket {
  readonly pairingId: string;
  readonly origin: string;
  close(code: number, reason: string): void;
}

export type SiteServerOptions = Parameters<typeof startSiteServer>[0];

/** The server-wide pairing gate: one dialog at a time, at most MAX_PAIR_ATTEMPTS per PAIR_WINDOW_MS. */
function createPairingGate(options: SiteServerOptions) {
  const attempts: number[] = [];
  let dialogOpen = false;
  return async (origin: string, label: string, stillOpen: () => boolean): Promise<PairResult> => {
    const now = Date.now();
    while (attempts.length > 0 && attempts[0]! <= now - PAIR_WINDOW_MS) { attempts.shift(); }
    if (attempts.length >= MAX_PAIR_ATTEMPTS) { return { ok: false, reason: "rate_limited" }; }
    attempts.push(now);
    if (dialogOpen) { return { ok: false, reason: "busy" }; }
    dialogOpen = true;
    let approved: boolean;
    try {
      approved = await options.confirmPairing({ origin, label });
    } catch (error) {
      await options.logger.error(LOG_MODULE, error, { phase: "confirmPairing" });
      approved = false;
    } finally {
      dialogOpen = false;
    }
    // A socket that closed while the dialog was open cannot receive the secret, so nothing is stored.
    if (!approved || !stillOpen()) { return { ok: false, reason: "refused" }; }
    const { pairingId, secret } = await options.pairing.add(origin, label);
    void options.logger.log("INFO", LOG_MODULE, "Site paired", { origin, label, pairingId });
    return { ok: true, pairingId, secret };
  };
}

type PairingGate = ReturnType<typeof createPairingGate>;

interface SiteHooks {
  options: SiteServerOptions;
  gate: PairingGate;
  authed: Map<SiteConnection, string>;
  release(connection: SiteConnection): void;
}

class SiteConnection {
  private readonly wire: LoopbackSocket;
  private readonly firstFrameTimer: NodeJS.Timeout;
  private answerer: HelperAnswerer | undefined;
  private authenticating = false;

  constructor(socket: Duplex, private readonly origin: string, private readonly hooks: SiteHooks) {
    // The HTTP server keeps a socket half-open after the peer's FIN; a page that vanishes without a close frame must still end its session.
    socket.on("end", () => socket.end());
    this.wire = new LoopbackSocket(socket, hooks.options.logger, {
      message: (envelope, payload) => { clearTimeout(this.firstFrameTimer); this.onMessage(envelope, payload); },
      closed: () => { clearTimeout(this.firstFrameTimer); hooks.release(this); this.endAnswerer(); },
    });
    this.firstFrameTimer = setTimeout(() => this.close(1008, `no frame within ${AUTH_TIMEOUT_MS} ms`), AUTH_TIMEOUT_MS);
    this.firstFrameTimer.unref();
  }

  close(code: number, reason: string): void { clearTimeout(this.firstFrameTimer); this.wire.close(code, reason); }

  destroy(): void { clearTimeout(this.firstFrameTimer); this.wire.destroy(); }

  /** Runs the answerer's close hook once; its failure is logged, never thrown into the socket's close path. */
  private endAnswerer(): void {
    const answerer = this.answerer;
    this.answerer = undefined;
    if (!answerer?.close) { return; }
    void Promise.resolve().then(() => answerer.close?.()).catch((error: unknown) => this.hooks.options.logger.error(LOG_MODULE, error, { phase: "answerer close" }));
  }

  private reply(message: ToPageMessage): void { this.wire.send(message as unknown as ConnectionEnvelope); }

  private onMessage(envelope: ConnectionEnvelope, payload: Uint8Array): void {
    const parsed = parseHelperMessage(envelope, "toHelper");
    const site = parsed.ok && isSiteRequest(parsed.message) ? parsed.message : undefined;
    if (site) {
      void this.onSiteRequest(site).catch((error: unknown) => {
        void this.hooks.options.logger.error(LOG_MODULE, error, { type: site.type, id: site.id });
        this.close(1011, `${site.type} failed: ${formatError(error)}`);
      });
      return;
    }
    if (!this.answerer) { this.close(1008, `${parsed.ok ? parsed.message.type : "an invalid message"} before siteAuth`); return; }
    this.answerer.handle(envelope, payload, this.wire.send);
  }

  private async onSiteRequest(message: SiteRequest): Promise<void> {
    const { id } = message;
    switch (message.type) {
      case "siteHello":
        this.reply({ v: PROTOCOL_VERSION, id, type: "siteHelloReply", helperId: await this.hooks.options.pairing.helperId(), version: HELPER_VERSION });
        return;
      case "pairRequest": {
        const result = await this.hooks.gate(this.origin, message.label, () => !this.wire.isClosing);
        this.reply({ v: PROTOCOL_VERSION, id, type: "pairResult", ...result });
        return;
      }
      case "siteAuth": return this.authenticate(id, message.pairingId, message.secret);
      case "unpair": return this.unpair();
    }
  }

  private async authenticate(id: string, pairingId: string, secret: string): Promise<void> {
    if (this.answerer || this.authenticating) { this.close(1008, "siteAuth on a socket that is already authenticated"); return; }
    this.authenticating = true;
    const ok = await this.hooks.options.pairing.verify(pairingId, secret, this.origin);
    this.authenticating = false;
    if (!ok) { this.close(SITE_AUTH_FAILED_CLOSE, "siteAuth carries an unknown pairing or secret"); return; }
    if (this.wire.isClosing) { return; }
    this.hooks.authed.set(this, pairingId);
    this.answerer = this.hooks.options.answerer({ pairingId, origin: this.origin, close: (code, reason) => this.close(code, reason) });
    void this.hooks.options.logger.log("INFO", LOG_MODULE, "Site socket authenticated", { pairingId });
    this.reply({ v: PROTOCOL_VERSION, id, type: "siteAuthResult", ok: true });
  }

  /** Removes this socket's pairing and closes every socket authenticated with it. */
  private async unpair(): Promise<void> {
    const pairingId = this.hooks.authed.get(this);
    if (pairingId === undefined) { this.close(1008, "unpair before siteAuth"); return; }
    await this.hooks.options.pairing.remove(pairingId);
    void this.hooks.options.logger.log("INFO", LOG_MODULE, "Site unpaired", { pairingId });
    for (const [connection, id] of this.hooks.authed) {
      if (id === pairingId) { connection.close(1000, "pairing removed"); }
    }
  }
}

function listenOnFirstFree(server: Server, ports: readonly number[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const busy: number[] = [];
    const attempt = (index: number): void => {
      const port = ports[index];
      if (port === undefined) {
        reject(new Error(`LabShelf Helper cannot start its site server: ports ${busy.join(", ")} on 127.0.0.1 are all in use`));
        return;
      }
      const onError = (error: NodeJS.ErrnoException): void => {
        server.off("listening", onListening);
        if (error.code !== "EADDRINUSE") { reject(error); return; }
        busy.push(port);
        attempt(index + 1);
      };
      const onListening = (): void => { server.off("error", onError); resolve(port); };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, "127.0.0.1");
    };
    attempt(0);
  });
}

/** `confirmPairing` is the native dialog: it resolves false on refusal, give-up or a missing dialog tool. Rejects when every port is in use. */
export function startSiteServer(options: { ports: readonly number[]; allowedOrigins: readonly string[]; pairing: SitePairingStore; confirmPairing: (request: { origin: string; label: string }) => Promise<boolean>; answerer: (socket: SiteSocket) => HelperAnswerer; logger: ILogger }): Promise<{ port: number; close(): Promise<void> }> {
  return serve(options);
}

async function serve(options: SiteServerOptions): Promise<{ port: number; close(): Promise<void> }> {
  const { logger } = options;
  const connections = new Set<SiteConnection>();
  const authed = new Map<SiteConnection, string>();
  const hooks: SiteHooks = {
    options, gate: createPairingGate(options), authed,
    release: (connection) => { connections.delete(connection); authed.delete(connection); },
  };
  let port = 0;

  const server = createServer((_request, response) => { response.writeHead(426, { Connection: "close" }).end(); });
  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const verdict = checkSiteUpgrade(request, { allowedOrigins: options.allowedOrigins, port });
    if (!verdict.accepted) {
      void logger.log("WARN", LOG_MODULE, `Refused site socket upgrade: ${verdict.reason}`);
      socket.end(verdict.response, () => socket.destroy());
      return;
    }
    socket.write(verdict.response);
    // INVARIANT: checkSiteUpgrade accepted only an Origin in allowedOrigins, so the header is present.
    connections.add(new SiteConnection(socket, request.headers.origin as string, hooks));
    if (head.length > 0) { socket.unshift(head); }
  });

  port = await listenOnFirstFree(server, options.ports);
  void logger.log("INFO", LOG_MODULE, "Site server listening", { port });

  return { port, close: closeOnce(server, connections) };
}
