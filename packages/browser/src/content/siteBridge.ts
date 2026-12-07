// The content script on the app at https://labshelf.org/app/*: relays between the page (window.postMessage) and the background
// (runtime messages). It takes only messages its own window posts on the site origin; the page's first hello sets the nonce,
// and every later message must carry it. Captures from the background reach the page only after that handshake.
import { SITE_ORIGIN } from "@labshelf/core/helper";
import { bx } from "../platform/bx";
import { BRIDGE_APP, BRIDGE_EXT } from "../platform/extensionPort";
import type { RuntimeMessage, RuntimeResponse, SiteCaptureEvent, SiteHelloReply, SiteIndex } from "../platform/messages";

export interface SiteBridgeDeps {
  win: Window;
  /** The only origin a page message is taken from (and posted to). */
  origin: string;
  runtime: {
    sendMessage(message: RuntimeMessage): Promise<unknown>;
    onMessage: { addListener(listener: (message: unknown) => void): void; removeListener?(listener: (message: unknown) => void): void };
  };
}

interface PageMessage {
  source?: unknown;
  nonce?: unknown;
  type?: unknown;
  seq?: unknown;
  ids?: unknown;
  index?: unknown;
  message?: unknown;
}

/** Starts relaying; @returns a function that stops it. */
export function startSiteBridge(deps: SiteBridgeDeps): () => void {
  const { win, origin, runtime } = deps;
  let nonce: string | undefined;
  const toPage = (message: Record<string, unknown>): void => {
    if (nonce) win.postMessage({ source: BRIDGE_EXT, nonce, ...message }, origin);
  };
  const send = async (message: RuntimeMessage): Promise<RuntimeResponse> => {
    try {
      return ((await runtime.sendMessage(message)) as RuntimeResponse | undefined) ?? { ok: false, error: "No answer from the extension." };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };
  const hello = async (): Promise<void> => {
    const reply = await send({ type: "site.hello" });
    if (!reply.ok) return;
    for (const item of (reply.data as SiteHelloReply | undefined)?.items ?? []) toPage({ type: "capture", item });
  };

  const onPage = (event: MessageEvent): void => {
    if (event.source !== win || event.origin !== origin) return;
    const data = event.data as PageMessage | undefined;
    if (data?.source !== BRIDGE_APP || typeof data.nonce !== "string") return;
    if (data.type === "hello") {
      // The first hello sets the nonce; a later one (another script on the page) is ignored.
      if (nonce) return;
      nonce = data.nonce;
      toPage({ type: "ready" });
      void hello();
      return;
    }
    if (!nonce || data.nonce !== nonce) return;
    if (data.type === "ack" && Array.isArray(data.ids)) {
      void send({ type: "site.ack", ids: data.ids.filter((id): id is string => typeof id === "string") });
    } else if (data.type === "index" && data.index) {
      void send({ type: "site.index", index: data.index as SiteIndex });
    } else if (data.type === "request" && typeof data.seq === "number" && data.message) {
      const seq = data.seq;
      void send(data.message as RuntimeMessage).then((reply) => toPage({ type: "reply", seq, ...reply }));
    }
  };
  const onRuntime = (message: unknown): void => {
    const event = message as SiteCaptureEvent | undefined;
    // Before the handshake the capture stays in the inbox, which the hello hands over.
    if (event?.type === "site.capture") toPage({ type: "capture", item: event.item });
  };

  win.addEventListener("message", onPage);
  runtime.onMessage.addListener(onRuntime);
  // A page that said hello before this script loaded says it again.
  win.postMessage({ source: BRIDGE_EXT, type: "present" }, origin);
  return () => {
    win.removeEventListener?.("message", onPage);
    runtime.onMessage.removeListener?.(onRuntime);
  };
}

// Runs as the content script only on the site; imported elsewhere (tests, the content barrel) it does nothing.
if (typeof window !== "undefined" && window.location?.origin === SITE_ORIGIN) {
  startSiteBridge({ win: window, origin: SITE_ORIGIN, runtime: bx.runtime as unknown as SiteBridgeDeps["runtime"] });
}
