// Connects a page to LabShelf Helper over a socket transport: id-paired requests, the protocol version check and the status a ready message tells.
import { toError } from "../errors/index.js";
import type { ILogger } from "../ports/index.js";
import { PROTOCOL_VERSION, type ToHelperMessage, type ToPageMessage } from "./helperMessages.js";
import type { HelperState } from "./helperPaths.js";
import { parseHelperMessage } from "./parseHelperMessage.js";

/** A message in, a message out: `payload` carries the raw bytes that follow a socket envelope. */
export interface HelperTransport {
  post(message: object, payload?: Uint8Array): void;
  onMessage(listener: (message: unknown, payload: Uint8Array) => void): void;
  onClose(listener: (reason: string | undefined) => void): void;
  close(): void;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type RequestBody = DistributiveOmit<ToHelperMessage, "v" | "id">;
/** Returns `{ done }` to settle the request with a value, or undefined to wait for more messages. */
export type FrameStep<T> = (message: ToPageMessage, payload: Uint8Array) => { done: T } | undefined;
type ErrorMessage = Extract<ToPageMessage, { type: "error" }>;

/** The connection closed or was never open; the request may succeed once the page reconnects. */
export class HelperClosedError extends Error {
  readonly retryable = true;
  constructor(message: string, readonly reason: string | undefined) { super(message); }
}

/** The helper answered a request with an `error`; `code` is its code (`notFound`, `exists`, `path`...). */
export class HelperRefusedError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

/** The helper refused or sent a message of another protocol version; `helperProtocol` is the `v` it carried, when it carried a number. */
export class HelperVersionError extends Error {
  constructor(readonly helperProtocol: number | undefined) {
    super(`LabShelf Helper speaks protocol ${helperProtocol ?? "unknown"}, this page speaks ${PROTOCOL_VERSION}`);
  }
}

export interface ConnectionHooks {
  /** An `error` that answers no pending request, such as `stale` for an `edit`. */
  onUnmatchedError?: (message: ErrorMessage) => void;
  /** Any other message no request waits for, such as the `toolsReply` the helper pushes after each tools change. */
  onUnmatched?: (message: Exclude<ToPageMessage, ErrorMessage>) => void;
  onClose?: (reason: string | undefined) => void;
}

interface Pending { type: string; step: FrameStep<unknown>; resolve: (value: unknown) => void; reject: (error: Error) => void }

const MODULE = "browser.helper.connection";

export class HelperConnection {
  private nextId = 1;
  private closed = false;
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly channel: HelperTransport, private readonly logger: ILogger, private readonly hooks: ConnectionHooks = {}) {
    channel.onMessage((message, payload) => this.receive(message, payload));
    channel.onClose((reason) => this.close(reason));
  }

  get isOpen(): boolean { return !this.closed; }

  /** Sends a message no reply answers, such as `cancel`, and returns its id. */
  post(body: RequestBody, payload?: Uint8Array): string {
    if (this.closed) { throw new HelperClosedError(`LabShelf Helper is not connected (${body.type})`, undefined); }
    const id = String(this.nextId++);
    this.channel.post({ v: PROTOCOL_VERSION, id, ...body }, payload);
    return id;
  }

  /** `onSent` receives the request's id as the message goes out, before any reply, for a caller that must name the request later (`cancelCell`); `payload` rides as the frame's binary payload. */
  request<T>(body: RequestBody, step: FrameStep<T>, onSent?: (id: string) => void, payload?: Uint8Array): Promise<T> {
    if (this.closed) { return Promise.reject(new HelperClosedError(`LabShelf Helper is not connected (${body.type})`, undefined)); }
    return new Promise<T>((resolve, reject) => {
      const id = String(this.nextId);
      this.pending.set(id, { type: body.type, step, resolve: resolve as (value: unknown) => void, reject });
      try {
        const sentId = this.post(body, payload);
        onSent?.(sentId);
      } catch (error) {
        this.pending.delete(id);
        reject(error as Error);
      }
    });
  }

  disconnect(): void {
    if (this.closed) { return; }
    this.channel.close();
    this.close("disconnected by the page");
  }

  private close(reason: string | undefined): void {
    if (this.closed) { return; }
    this.closed = true;
    for (const [id, pending] of this.pending) {
      pending.reject(new HelperClosedError(`LabShelf Helper closed the connection while request ${id} (${pending.type}) was pending: ${reason ?? "no reason given"}`, reason));
    }
    this.pending.clear();
    this.hooks.onClose?.(reason);
  }

  private receive(raw: unknown, payload: Uint8Array): void {
    const parsed = parseHelperMessage(raw, "toPage");
    if (!parsed.ok) {
      void this.logger.log("WARN", MODULE, "Dropped an unreadable helper message", { code: parsed.code, reason: parsed.reason });
      const error = parsed.code === "version"
        ? new HelperVersionError(parsed.received)
        : new Error(`LabShelf Helper sent an unreadable message (${parsed.code}): ${parsed.reason}`);
      this.settleError(parsed.id, error);
      return;
    }
    const message = parsed.message;
    const pending = message.id === undefined ? undefined : this.pending.get(message.id);
    if (!pending || message.id === undefined) {
      if (message.type === "error") { this.hooks.onUnmatchedError?.(message); } else { this.hooks.onUnmatched?.(message); }
      return;
    }
    if (message.type === "error") {
      this.settleError(message.id, message.code === "version"
        ? new HelperVersionError(message.v)
        : new HelperRefusedError(`LabShelf Helper refused ${pending.type} (${message.code}): ${message.message}`, message.code));
      return;
    }
    try {
      const step = pending.step(message, payload);
      if (step) { this.pending.delete(message.id); pending.resolve(step.done); }
    } catch (error) {
      this.settleError(message.id, toError(error));
    }
  }

  private settleError(id: string | undefined, error: Error): void {
    const pending = id === undefined ? undefined : this.pending.get(id);
    if (!pending || id === undefined) { return; }
    this.pending.delete(id);
    pending.reject(error);
  }
}

export function deriveHelperStatus(ready: Extract<ToPageMessage, { type: "ready" }>, pageProtocol: number): HelperState {
  if (ready.protocol < pageProtocol) { return { state: "update-helper", protocol: ready.protocol, host: ready.host }; }
  if (ready.protocol > pageProtocol) { return { state: "update-extension", protocol: ready.protocol }; }
  return { state: "ready", helperVersion: ready.helperVersion, tex: ready.tex, host: ready.host, ...(ready.python && { python: ready.python }), ...(ready.capabilities && { capabilities: ready.capabilities }) };
}

/** What opening a session tells: the helper's status, and the authenticated socket when it is ready. */
export interface Handshake { status: HelperState; socket?: HelperConnection }
