// The website's replacement for platform/bx.ts (the build aliases one to the other): the same exports, backed by the page instead
// of the extension. Storage is IndexedDB with change events across tabs, getURL resolves against the app root, runtime requests
// are refused with a typed error, and downloads, new tabs and visibility use the plain web APIs.
// Everything bx.ts offers beyond this (downloads, scripting, webNavigation, windows ...) is left undefined so a call site the site
// still reaches fails loudly instead of silently doing nothing.
import type { NativeMessagePort } from "@labshelf/core";
import { blobFileActions, watchPageVisible } from "./bxShared";
import type { RuntimeMessage } from "./messages";
import { createSecretStore } from "./secretStore";
import { createWebStorageArea, type WebStorageChanges } from "./webStorageArea";

/** Thrown by every request that needs the browser extension, which the website does not have. */
export class ExtensionUnavailable extends Error {
  constructor(message = "extension not available") {
    super(message);
    this.name = "ExtensionUnavailable";
  }
}

const LIBRARY_CHANNEL = "labshelf-library";

const local = createWebStorageArea({ dbName: "labshelf-storage-local", channelName: "labshelf-storage-local" });
const session = createWebStorageArea({ dbName: "labshelf-storage-session", channelName: "labshelf-storage-session" });

type AreaName = "local" | "session";
type StorageListener = (changes: WebStorageChanges, areaName: AreaName) => void;

/** Listeners of the storage-wide event, each wrapped once per area so removeListener finds the wrapper. */
const wrapped = new Map<StorageListener, Record<AreaName, (changes: WebStorageChanges) => void>>();

export const bx = {
  storage: {
    local,
    session,
    onChanged: {
      addListener(listener: StorageListener): void {
        if (wrapped.has(listener)) return;
        const perArea = { local: (changes: WebStorageChanges) => listener(changes, "local"), session: (changes: WebStorageChanges) => listener(changes, "session") };
        wrapped.set(listener, perArea);
        local.onChanged.addListener(perArea.local);
        session.onChanged.addListener(perArea.session);
      },
      removeListener(listener: StorageListener): void {
        const perArea = wrapped.get(listener);
        if (!perArea) return;
        wrapped.delete(listener);
        local.onChanged.removeListener(perArea.local);
        session.onChanged.removeListener(perArea.session);
      },
      hasListener: (listener: StorageListener): boolean => wrapped.has(listener),
    },
  },
  runtime: {
    /** A file of the app, resolved against the page's base URL (the app root, /app/). */
    getURL: (path: string): string => new URL(path, document.baseURI).href,
    sendMessage: (_message: unknown): Promise<never> => Promise.reject(new ExtensionUnavailable()),
  },
  /** Secret values, AES-GCM encrypted under a non-extractable key kept in IndexedDB. */
  secrets: createSecretStore({ area: local }),
  tabs: {
    create: async (options: { url?: string }): Promise<void> => { window.open(options.url, "_blank", "noopener"); },
  },
};

/** The website has no background to ask: always rejects with ExtensionUnavailable. */
export async function sendRuntime<T = unknown>(_message: RuntimeMessage): Promise<T> {
  throw new ExtensionUnavailable();
}

/** downloadBytes and downloadTextFile save by clicking an <a download> on a blob URL; openBlobTab opens text in a new tab as a blob URL. */
export const { downloadBytes, downloadTextFile, openBlobTab } = blobFileActions({
  saveUrl: (url, filename) => {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    link.remove();
  },
  openUrl: (url) => { window.open(url, "_blank"); },
});

/** There is no native host on the website. */
export function connectBrowserNative(_hostName: string): NativeMessagePort {
  throw new ExtensionUnavailable("native host not available");
}

/** Runs `onVisible` each time the page shows again, and hands every message posted on the library channel to `onMessage` when given. */
export function watchVisibility(options: { onVisible: () => void; onMessage?: (message: unknown) => void }): () => void {
  const { onVisible, onMessage } = options;
  const stopVisible = watchPageVisible(onVisible);
  const channel = onMessage && typeof globalThis.BroadcastChannel !== "undefined" ? new globalThis.BroadcastChannel(LIBRARY_CHANNEL) : undefined;
  if (channel && onMessage) channel.onmessage = (event: MessageEvent) => onMessage(event.data);
  return () => {
    stopVisible();
    channel?.close();
  };
}
