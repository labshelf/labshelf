// Reaches the browser: the cross-browser WebExtension API, runtime requests, downloads and page visibility.
// Call sites target Chromium and Firefox without conditionals and never touch raw `chrome.*` or `browser.*` globals.
import polyfill from "webextension-polyfill";
import { blobFileActions, watchPageVisible } from "./bxShared";
import type { RuntimeMessage, RuntimeResponse } from "./messages";
import { createPlainSecretStore, type SecretStore } from "./secretStore";

// The extension keeps secrets as they are in storage.local; the area is looked up per call, so tests that mock the polyfill late still apply.
const secrets: SecretStore = createPlainSecretStore({
  get: (keys) => polyfill.storage.local.get(keys),
  set: (items) => polyfill.storage.local.set(items),
  remove: (keys) => polyfill.storage.local.remove(keys),
});

type ExtensionBx = typeof polyfill & { readonly secrets: SecretStore; readonly site: boolean };

/**
 * The WebExtension API plus `secrets`, the store every secret value (AI keys, share keys, tokens) goes through, and `site: false`,
 * the marker bx.web sets to true so a page knows it runs on the website (runsOnSite in extensionPort.ts).
 */
export const bx: ExtensionBx = new Proxy(polyfill, {
  // PLATFORM: read with the real namespace as `this`; Firefox's browser object may resolve its members through getters.
  get: (target, prop) => (prop === "secrets" ? secrets : prop === "site" ? false : Reflect.get(target, prop)),
}) as ExtensionBx;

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
