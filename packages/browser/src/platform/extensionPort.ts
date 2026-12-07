// The website's door to what only the browser extension can do (find a PDF, ask an author, no-CORS fetches) and the way captures
// reach it. In the extension it carries the message to the background. On the site it is the bridge port: it talks to the
// extension's content script (content/siteBridge.ts) through window.postMessage, says hello with a random nonce and is
// available once the script answers ready with that nonce; every later message must carry it.
// Straight from ./bx, not the platform barrel: bx.web.ts imports ExtensionUnavailable from here, and the barrel would pull the whole
// platform (and core) into that module. The site build aliases ./bx to bx.web.ts, so this reads the site's bx there.
import { bx, sendRuntime } from "./bx";
import type { InboxItem, RuntimeMessage, SiteIndex } from "./messages";

/** Thrown by the null port and by bx.web's runtime requests: the action needs the LabShelf browser extension, which this page does not reach. */
export class ExtensionUnavailable extends Error {
  constructor(message = "This needs the LabShelf browser extension.") {
    super(message);
    this.name = "ExtensionUnavailable";
  }
}

/** The `source` of bridge messages the page posts, and of those the content script posts. */
export const BRIDGE_APP = "labshelf-app";
export const BRIDGE_EXT = "labshelf-ext";

export interface ExtensionPort {
  /** Whether a request can reach the extension right now; the UI of an extension-only action is hidden while it is false. */
  available(): boolean;
  /** Calls `listener` once, when the port becomes available (the bridge's handshake ends), or at once when it already is. @returns unsubscribe */
  onAvailable(listener: () => void): () => void;
  /** Sends `message` to the extension's background and resolves with its reply data; rejects when the extension answers with an error. */
  request<T = unknown>(message: RuntimeMessage): Promise<T>;
  /** Hands each capture from the extension to `listener` once per id, those that came before it subscribed too. @returns unsubscribe */
  onCapture(listener: (item: InboxItem) => void): () => void;
  /** Tells the extension these captures are in the library, so its inbox drops them. */
  ack(ids: string[]): void;
  /** Sends the library index the extension's badge and lookup read. */
  pushIndex(index: SiteIndex): void;
}

const noCaptures = { onCapture: () => () => undefined, ack: () => undefined, pushIndex: () => undefined };

const nullPort: ExtensionPort = {
  available: () => false,
  onAvailable: () => () => undefined,
  request: () => Promise.reject(new ExtensionUnavailable()),
  ...noCaptures,
};

const backgroundPort: ExtensionPort = {
  available: () => true,
  onAvailable: (listener) => { listener(); return () => undefined; },
  request: (message) => sendRuntime(message),
  ...noCaptures,
};

interface ExtMessage {
  source?: unknown;
  nonce?: unknown;
  type?: unknown;
  seq?: unknown;
  ok?: unknown;
  data?: unknown;
  error?: unknown;
  item?: InboxItem;
}

export interface BridgePort extends ExtensionPort {
  /** Stops listening and rejects the pending requests. */
  close(): void;
}

/** The site's port over the content-script bridge of `win`; `nonce` is the handshake's secret. */
export function createBridgePort(win: Window, nonce: string = crypto.randomUUID()): BridgePort {
  const origin = win.location.origin;
  let ready = false;
  let seq = 0;
  const pending = new Map<number, { resolve(data: unknown): void; reject(error: Error): void }>();
  const seen = new Set<string>();
  const acked = new Set<string>();
  const buffered: InboxItem[] = [];
  const listeners = new Set<(item: InboxItem) => void>();
  const availableListeners = new Set<() => void>();
  const post = (message: Record<string, unknown>): void => win.postMessage({ source: BRIDGE_APP, nonce, ...message }, origin);
  const hello = (): void => post({ type: "hello" });

  const onCapture = (item: InboxItem): void => {
    if (seen.has(item.id)) {
      // Redelivered after the site wrote and acked it (the ack did not reach the inbox): ack again; else it is being written.
      if (acked.has(item.id)) post({ type: "ack", ids: [item.id] });
      return;
    }
    seen.add(item.id);
    if (listeners.size === 0) buffered.push(item);
    for (const listener of listeners) listener(item);
  };

  const onMessage = (event: MessageEvent): void => {
    if (event.source !== win) return;
    const data = event.data as ExtMessage | undefined;
    if (data?.source !== BRIDGE_EXT) return;
    if (data.type === "present") { if (!ready) hello(); return; }
    if (data.nonce !== nonce) return;
    if (data.type === "ready") {
      if (ready) return;
      ready = true;
      const waiting = [...availableListeners];
      availableListeners.clear();
      for (const listener of waiting) listener();
    }
    else if (data.type === "capture" && data.item && typeof data.item.id === "string") onCapture(data.item);
    else if (data.type === "reply" && typeof data.seq === "number") {
      const waiter = pending.get(data.seq);
      pending.delete(data.seq);
      if (data.ok) waiter?.resolve(data.data);
      else waiter?.reject(new Error(typeof data.error === "string" ? data.error : "The extension refused the request."));
    }
  };
  win.addEventListener("message", onMessage);
  hello();

  return {
    available: () => ready,
    onAvailable(listener) {
      if (ready) { listener(); return () => undefined; }
      availableListeners.add(listener);
      return () => { availableListeners.delete(listener); };
    },
    request<T>(message: RuntimeMessage): Promise<T> {
      if (!ready) return Promise.reject(new ExtensionUnavailable());
      const id = ++seq;
      return new Promise<T>((resolve, reject) => {
        pending.set(id, { resolve: resolve as (data: unknown) => void, reject });
        post({ type: "request", seq: id, message });
      });
    },
    onCapture(listener) {
      listeners.add(listener);
      for (const item of buffered.splice(0)) listener(item);
      return () => { listeners.delete(listener); };
    },
    ack(ids) {
      for (const id of ids) acked.add(id);
      if (ids.length) post({ type: "ack", ids });
    },
    pushIndex(index) {
      post({ type: "index", index });
    },
    close() {
      win.removeEventListener("message", onMessage);
      availableListeners.clear();
      for (const waiter of pending.values()) waiter.reject(new ExtensionUnavailable());
      pending.clear();
    },
  };
}

/**
 * Whether this page runs on the website instead of inside the extension: the build swaps platform/bx.ts (`site: false`) for bx.web.ts
 * (`site: true`) there. Call sites with an extension-only API check it instead of calling the API.
 */
export function runsOnSite(): boolean {
  return bx.site;
}

let sitePort: ExtensionPort | undefined;

/** The port of this page: the background in the extension, the bridge on the site (the null port where there is no window). */
export function getExtensionPort(): ExtensionPort {
  if (!runsOnSite()) return backgroundPort;
  if (typeof window === "undefined") return nullPort;
  sitePort ??= createBridgePort(window);
  return sitePort;
}
