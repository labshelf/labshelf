/**
 * The labshelf.org page's Helper client: finds the Helper's site server on the fixed port range, pairs (pairRequest) or
 * authenticates (siteAuth) with the stored secret, reads its capabilities from the siteReady reply, reconnects with
 * backoff while the page is visible and exposes id-paired requests plus the messages no request waits for.
 */
// CONTRACT: documents/contracts/helper.md#site-path
import { withTimeout } from "../async/index.js";
import type { ILogger } from "../ports/index.js";
import { PROTOCOL_VERSION, type ToPageMessage } from "./helperMessages.js";
import { decodeConnectionMessage, encodeConnectionMessage, type HelperState } from "./helperPaths.js";
import {
  deriveHelperStatus, HelperClosedError, HelperConnection, HelperVersionError, type ConnectionHooks, type FrameStep, type Handshake, type HelperTransport, type RequestBody,
} from "./helperClientConnection.js";
import { MAX_PAIR_LABEL_LENGTH, SITE_AUTH_FAILED_CLOSE } from "./siteMessages.js";

/** The part of a browser WebSocket the client uses; frames are binary. */
export interface HelperSocket {
  binaryType: string;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
}

/** `absent`: no port answers; `refused`: the user denied the pairing; `outdated`: the Helper speaks another protocol. */
export type SiteHelperStatus = "absent" | "unpaired" | "pairing" | "refused" | "ready" | "outdated";

/** Stores the pairing as one opaque string; the browser keeps it encrypted. */
export interface SiteHelperSecrets {
  read(): Promise<string | undefined>;
  write(secret: string): Promise<void>;
  clear(): Promise<void>;
}

export interface SiteHelperClientDeps {
  openSocket: (url: string) => HelperSocket;
  ports: readonly number[];
  secrets: SiteHelperSecrets;
  /** The browser's name shown in the Helper's pairing dialog. */
  label: string;
  logger: ILogger;
}

export interface SiteHelperClient {
  readonly status: SiteHelperStatus;
  /** The capabilities of the siteReady reply; later `ready`s (after installs) are ignored for this. */
  readonly capabilities: readonly string[];
  /** The ready state of the connected Helper, undefined until ready. */
  readonly helper: HelperState | undefined;
  /** Finds the Helper and authenticates with the stored secret; overlapping calls share one attempt. */
  connect(): Promise<SiteHelperStatus>;
  /** Asks the Helper to pair (it shows a dialog), stores the secret and authenticates. */
  pair(): Promise<SiteHelperStatus>;
  /** Removes this browser's pairing from the Helper and forgets the secret. */
  unpair(): Promise<void>;
  /** Fails with a retryable HelperClosedError when not ready or when the connection drops meanwhile. */
  request<T>(body: RequestBody, step: FrameStep<T>, payload?: Uint8Array): Promise<T>;
  /**
   * Opens a second authenticated socket on the stored pairing for the page's LaTeX helper, whose builds, cells and projects belong to
   * that socket; `not-installed` when no Helper answers or no pairing is stored. It never pairs and never changes `status`.
   */
  openSession(hooks: SessionHooks): Promise<Handshake>;
  /** Messages no request waits for, such as fsChanged. */
  onEvent(listener: (message: ToPageMessage) => void): () => void;
  onStatus(listener: (status: SiteHelperStatus) => void): () => void;
  /** Reconnects only while the page is visible. */
  setVisible(visible: boolean): void;
  close(): void;
}

type SessionHooks = ConnectionHooks & Required<Pick<ConnectionHooks, "onClose">>;

const MODULE = "site.helper";
const BACKOFF_MS = [1000, 2000, 5000, 10_000] as const;
const HELLO_TIMEOUT_MS = 3000;
const STORED = /^([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/;

interface Socket { connection: HelperConnection; closeCode(): number | undefined }
type Ready = Extract<ToPageMessage, { type: "ready" }>;

function toBytes(data: unknown): Uint8Array | undefined {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return undefined;
}

/** Wraps a socket as a transport and resolves once it is open; rejects when it closes first. */
function openTransport(socket: HelperSocket, logger: ILogger): { transport: HelperTransport; opened: Promise<void>; closeCode(): number | undefined } {
  const messageListeners: Array<(message: unknown, payload: Uint8Array) => void> = [];
  const closeListeners: Array<(reason: string | undefined) => void> = [];
  let code: number | undefined;
  let open = false;
  let settle: { resolve: () => void; reject: (error: Error) => void } | undefined;
  const opened = new Promise<void>((resolve, reject) => { settle = { resolve, reject }; });
  socket.binaryType = "arraybuffer";
  socket.onopen = () => { open = true; settle?.resolve(); };
  socket.onerror = () => undefined;
  socket.onclose = (event) => {
    if (code !== undefined) return;
    code = event.code;
    if (!open) { settle?.reject(new Error(`socket closed before opening (${event.code})`)); return; }
    for (const listener of closeListeners) listener(`${event.code}${event.reason ? ` ${event.reason}` : ""}`);
  };
  socket.onmessage = (event) => {
    const bytes = toBytes(event.data);
    try {
      if (!bytes) throw new Error("a frame that is not binary");
      const { envelope, payload } = decodeConnectionMessage(bytes);
      for (const listener of messageListeners) listener(envelope, payload);
    } catch (error) {
      void logger.log("WARN", MODULE, "Dropped an unreadable Helper frame", { reason: error instanceof Error ? error.message : String(error) });
    }
  };
  const transport: HelperTransport = {
    post: (message, payload) => socket.send(encodeConnectionMessage(message, payload)),
    onMessage: (listener) => { messageListeners.push(listener); },
    onClose: (listener) => { closeListeners.push(listener); },
    close: () => { if (code === undefined) { code = 1000; socket.close(1000, "closed by the page"); } },
  };
  return { transport, opened, closeCode: () => code };
}

const readyStep: FrameStep<Ready> = (m) => (m.type === "ready" ? { done: m } : undefined);

class SiteClient implements SiteHelperClient {
  status: SiteHelperStatus = "absent";
  capabilities: readonly string[] = [];
  helper: HelperState | undefined;
  private current: Socket | undefined;
  private attempt: Promise<SiteHelperStatus> | undefined;
  private visible = true;
  private closed = false;
  private wantReconnect = false;
  private backoff = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly events = new Set<(message: ToPageMessage) => void>();
  private readonly statusListeners = new Set<(status: SiteHelperStatus) => void>();

  constructor(private readonly deps: SiteHelperClientDeps) {}

  connect(): Promise<SiteHelperStatus> {
    if (this.status === "ready" && this.current?.connection.isOpen) return Promise.resolve("ready");
    return this.exclusive(() => this.open(false));
  }

  pair(): Promise<SiteHelperStatus> {
    return this.exclusive(() => this.open(true));
  }

  async unpair(): Promise<void> {
    const socket = this.current;
    this.current = undefined;
    this.cancelReconnect();
    try { socket?.connection.post({ type: "unpair" }); } catch { /* already closed: the secret is still forgotten here */ }
    socket?.connection.disconnect();
    await this.deps.secrets.clear();
    this.setStatus("unpaired");
  }

  request<T>(body: RequestBody, step: FrameStep<T>, payload?: Uint8Array): Promise<T> {
    const socket = this.current;
    if (this.status !== "ready" || !socket) return Promise.reject(new HelperClosedError(`LabShelf Helper is not connected (${body.type})`, undefined));
    return socket.connection.request(body, step, undefined, payload);
  }

  onEvent(listener: (message: ToPageMessage) => void): () => void {
    this.events.add(listener);
    return () => { this.events.delete(listener); };
  }

  onStatus(listener: (status: SiteHelperStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => { this.statusListeners.delete(listener); };
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (!visible) { clearTimeout(this.timer); this.timer = undefined; return; }
    if (this.wantReconnect) this.scheduleReconnect();
  }

  close(): void {
    this.closed = true;
    this.cancelReconnect();
    const socket = this.current;
    this.current = undefined;
    socket?.connection.disconnect();
  }

  private exclusive(run: () => Promise<SiteHelperStatus>): Promise<SiteHelperStatus> {
    const previous = this.attempt ?? Promise.resolve(this.status);
    const next = previous.catch(() => undefined).then(run);
    this.attempt = next.finally(() => { if (this.attempt === tracked) this.attempt = undefined; });
    const tracked = this.attempt;
    return next;
  }

  private setStatus(status: SiteHelperStatus): SiteHelperStatus {
    if (status !== "ready") { this.helper = undefined; }
    if (status === this.status) return status;
    this.status = status;
    for (const listener of [...this.statusListeners]) listener(status);
    return status;
  }

  private cancelReconnect(): void {
    this.wantReconnect = false;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    this.wantReconnect = true;
    if (!this.visible || this.timer !== undefined) return;
    const delay = BACKOFF_MS[Math.min(this.backoff, BACKOFF_MS.length - 1)]!;
    this.backoff++;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.closed || !this.visible) return;
      this.connect().then((status) => {
        if (status === "ready") { this.backoff = 0; this.wantReconnect = false; } else if (status === "absent") this.scheduleReconnect();
        else this.wantReconnect = false;
      }, (error: unknown) => {
        void this.deps.logger.error(MODULE, error, { step: "reconnect" });
        this.scheduleReconnect();
      });
    }, delay);
  }

  async openSession(hooks: SessionHooks): Promise<Handshake> {
    const stored = STORED.exec((await this.deps.secrets.read()) ?? "");
    if (!stored) return { status: { state: "not-installed" } };
    const found = await this.find(() => hooks);
    if (found === "absent") return { status: { state: "not-installed" } };
    if (found === "outdated") return { status: { state: "update-helper", protocol: 0, host: undefined } };
    const { connection } = found;
    try {
      if (!(await this.authenticate(connection, found, stored))) return { status: { state: "not-installed" } };
      const status = deriveHelperStatus(await connection.request({ type: "siteReady" }, readyStep), PROTOCOL_VERSION);
      if (status.state !== "ready") { connection.disconnect(); return { status }; }
      return { status, socket: connection };
    } catch (error) {
      connection.disconnect();
      if (error instanceof HelperClosedError) return { status: { state: "not-installed" } };
      throw error;
    }
  }

  /** The hooks of the client's own connection: unmatched messages reach `onEvent` while it is the current one. */
  private ownHooks = (connection: HelperConnection): ConnectionHooks => ({
    onUnmatched: (message) => { if (this.current?.connection === connection) for (const listener of [...this.events]) listener(message); },
    onUnmatchedError: (message) => { void this.deps.logger.log("WARN", MODULE, "LabShelf Helper reported an error no request was waiting for", { code: message.code }); },
    onClose: (reason) => this.dropped(connection, reason),
  });

  /** Probes the ports in order; the first that answers siteHello is the Helper. */
  private async find(hooksOf: (connection: HelperConnection) => ConnectionHooks = this.ownHooks): Promise<Socket | "absent" | "outdated"> {
    for (const port of this.deps.ports) {
      let socket: Socket | undefined;
      try {
        const wire = openTransport(this.deps.openSocket(`ws://127.0.0.1:${port}/`), this.deps.logger);
        // INVARIANT: no timeout while the socket is pending, since an unanswered Local Network Access prompt keeps it so; a refused port closes at once.
        await wire.opened;
        const hooks: ConnectionHooks = {};
        const connection: HelperConnection = new HelperConnection(wire.transport, this.deps.logger, {
          onUnmatched: (message) => hooks.onUnmatched?.(message),
          onUnmatchedError: (message) => hooks.onUnmatchedError?.(message),
          onClose: (reason) => hooks.onClose?.(reason),
        });
        Object.assign(hooks, hooksOf(connection));
        socket = { connection, closeCode: wire.closeCode };
        await withTimeout(connection.request({ type: "siteHello" }, (m) => (m.type === "siteHelloReply" ? { done: m } : undefined)), HELLO_TIMEOUT_MS, "siteHello timed out");
        return socket;
      } catch (error) {
        socket?.connection.disconnect();
        if (error instanceof HelperVersionError) return "outdated";
      }
    }
    return "absent";
  }

  private dropped(connection: HelperConnection, reason: string | undefined): void {
    if (this.current?.connection !== connection) return;
    this.current = undefined;
    void this.deps.logger.log("INFO", MODULE, "LabShelf Helper connection closed", { reason });
    if (this.closed) return;
    this.setStatus("absent");
    this.scheduleReconnect();
  }

  /** Makes a pairing when asked, and returns the stored secret (undefined when none is stored or the Helper refused). */
  private async pairOrRead(connection: HelperConnection, pairing: boolean): Promise<RegExpExecArray | "refused" | undefined> {
    const stored = STORED.exec((await this.deps.secrets.read()) ?? "");
    if (!pairing) return stored ?? undefined;
    this.setStatus("pairing");
    const label = this.deps.label.trim().slice(0, MAX_PAIR_LABEL_LENGTH) || "Browser";
    const result = await connection.request({ type: "pairRequest", label }, (m) => (m.type === "pairResult" ? { done: m } : undefined));
    if (!result.ok) {
      void this.deps.logger.log("INFO", MODULE, "LabShelf Helper pairing was not made", { reason: result.reason });
      return "refused";
    }
    await this.deps.secrets.write(`${result.pairingId}.${result.secret}`);
    return STORED.exec(`${result.pairingId}.${result.secret}`) ?? undefined;
  }

  /** Authenticates with the stored pairing; false when the Helper refused it, which forgets the pairing. */
  private async authenticate(connection: HelperConnection, found: Socket, stored: RegExpExecArray): Promise<boolean> {
    try {
      await connection.request({ type: "siteAuth", pairingId: stored[1]!, secret: stored[2]! }, (m) => (m.type === "siteAuthResult" ? { done: undefined } : undefined));
      return true;
    } catch (error) {
      if (error instanceof HelperClosedError && found.closeCode() === SITE_AUTH_FAILED_CLOSE) {
        await this.deps.logger.log("INFO", MODULE, "LabShelf Helper refused the stored pairing; forgetting it");
        await this.deps.secrets.clear();
        return false;
      }
      throw error;
    }
  }

  private async open(pairing: boolean): Promise<SiteHelperStatus> {
    if (this.closed) return this.status;
    const previous = this.current;
    this.current = undefined;
    previous?.connection.disconnect();
    const found = await this.find();
    if (found === "absent" || found === "outdated") return this.setStatus(found);
    const { connection } = found;
    try {
      const stored = await this.pairOrRead(connection, pairing);
      if (stored === "refused") {
        connection.disconnect();
        return this.setStatus("refused");
      }
      if (!stored && !pairing) {
        connection.disconnect();
        return this.setStatus("unpaired");
      }
      if (!stored) throw new Error("The Helper sent a pairing that cannot be stored");
      if (!(await this.authenticate(connection, found, stored))) return this.setStatus("unpaired");
      const ready = await connection.request({ type: "siteReady" }, readyStep);
      const state = deriveHelperStatus(ready, PROTOCOL_VERSION);
      if (state.state !== "ready") {
        connection.disconnect();
        return this.setStatus("outdated");
      }
      this.current = found;
      this.helper = state;
      this.capabilities = ready.capabilities ?? [];
      this.backoff = 0;
      this.wantReconnect = false;
      return this.setStatus("ready");
    } catch (error) {
      connection.disconnect();
      if (error instanceof HelperVersionError) return this.setStatus("outdated");
      if (error instanceof HelperClosedError) return this.setStatus("absent");
      await this.deps.logger.error(MODULE, error, { step: pairing ? "pair" : "connect" });
      throw error;
    }
  }
}

export function createSiteHelperClient(deps: { openSocket: (url: string) => HelperSocket; ports: readonly number[]; secrets: { read(): Promise<string | undefined>; write(secret: string): Promise<void>; clear(): Promise<void> }; label: string; logger: ILogger }): SiteHelperClient {
  return new SiteClient(deps);
}
