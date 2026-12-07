// Reaches the browser: the cross-browser WebExtension API, runtime requests, downloads, the native-messaging port and page visibility.
// Call sites target Chromium and Firefox without conditionals and never touch raw `chrome.*` or `browser.*` globals.
import polyfill from "webextension-polyfill";
import type { NativeMessagePort } from "@labshelf/core";
import { blobFileActions, watchPageVisible } from "./bxShared";
import type { RuntimeMessage, RuntimeResponse } from "./messages";
import { createPlainSecretStore, type SecretStore } from "./secretStore";

// The extension keeps secrets as they are in storage.local; the area is looked up per call, so tests that mock the polyfill late still apply.
const secrets: SecretStore = createPlainSecretStore({
  get: (keys) => polyfill.storage.local.get(keys),
  set: (items) => polyfill.storage.local.set(items),
  remove: (keys) => polyfill.storage.local.remove(keys),
});

/** The WebExtension API plus `secrets`, the store every secret value (AI keys, share keys, tokens) goes through. */
export const bx: typeof polyfill & { readonly secrets: SecretStore } = new Proxy(polyfill, {
  // PLATFORM: read with the real namespace as `this`; Firefox's browser object may resolve its members through getters.
  get: (target, prop) => (prop === "secrets" ? secrets : Reflect.get(target, prop)),
}) as typeof polyfill & { readonly secrets: SecretStore };

/** Sends a typed request to the background and unwraps the reply envelope, throwing the background's error text. */
export async function sendRuntime<T = unknown>(message: RuntimeMessage): Promise<T> {
  const reply = (await bx.runtime.sendMessage(message)) as RuntimeResponse;
  if (!reply.ok) throw new Error(reply.error);
  return reply.data as T;
}

/**
 * downloadBytes and downloadTextFile save through the browser's download dialog, for the exports of the reader, the library page and the decks;
 * openBlobTab opens text in a new tab as a blob URL, with `#<fragment>` when given.
 */
export const { downloadBytes, downloadTextFile, openBlobTab } = blobFileActions({
  saveUrl: (url, filename) => bx.downloads.download({ url, filename, saveAs: true }),
  openUrl: (url) => bx.tabs.create({ url }),
});

/** Adapts the WebExtension native-messaging port to the core port the native-host clients need. */
export function connectBrowserNative(hostName: string): NativeMessagePort {
  const port = bx.runtime.connectNative(hostName);
  return {
    post: (frame) => port.postMessage(frame),
    onMessage: (listener) => port.onMessage.addListener(listener),
    // PLATFORM: Chrome reports the close reason in runtime.lastError inside the listener; Firefox puts it on port.error.
    onDisconnect: (listener) => port.onDisconnect.addListener((closed) => listener(closed.error?.message ?? bx.runtime.lastError?.message)),
    disconnect: () => port.disconnect(),
  };
}

/**
 * Runs `onVisible` each time the page shows again, and hands every runtime broadcast to `onMessage` when given.
 * @returns a disposer that removes both listeners
 */
export function watchVisibility(options: { onVisible: () => void; onMessage?: (message: unknown) => void }): () => void {
  const { onVisible, onMessage } = options;
  // PLATFORM: Must stay synchronous and return nothing: runtime.sendMessage broadcasts popup requests to extension pages
  // too, and a listener returning a Promise would answer them with undefined.
  const message = (raw: unknown): void => { onMessage?.(raw); };
  const stopVisible = watchPageVisible(onVisible);
  if (onMessage) bx.runtime.onMessage.addListener(message);
  return () => {
    stopVisible();
    if (onMessage) bx.runtime.onMessage.removeListener(message);
  };
}
