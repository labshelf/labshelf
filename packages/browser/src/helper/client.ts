// Wires the LaTeX helper client of a page to LabShelf Helper over the paired Helper's authenticated loopback socket, and opens a WebSocket
// transport to it (binary frames in the connection message format).
import {
  createNativeLatexHelper, decodeConnectionMessage, encodeConnectionMessage, type HelperTransport, type IHelperTools, type ILatexHelper,
} from "@labshelf/core/helper";
import { formatError, type ILogger } from "@labshelf/core";
import { createSiteHelper, type SiteHelper } from "./siteHelper";

let siteHelper: SiteHelper | undefined;

/** The page's one site Helper: its pairing, remembered folder and connection, shared by the library location and the LaTeX helper. */
export function readSiteHelper(): SiteHelper {
  return (siteHelper ??= createSiteHelper());
}

/** The LaTeX helper of a page: its builds, cells and projects belong to a socket of their own on the paired Helper (the extension has no Helper path). */
export function createBrowserLatexHelper(logger: ILogger): ILatexHelper & IHelperTools {
  return createNativeLatexHelper({ logger, openSession: (hooks) => readSiteHelper().client.openSession(hooks) });
}

export type HelperConnectionConstructor = new (url: string) => Pick<
  WebSocket, "binaryType" | "send" | "close" | "onopen" | "onmessage" | "onclose" | "onerror"
>;

const NO_PAYLOAD = new Uint8Array(0);

/** Resolves once the socket is open; rejects with the close reason when it closes first. */
export function openHelperSocket(url: string, Socket: HelperConnectionConstructor = globalThis.WebSocket): Promise<HelperTransport> {
  return new Promise((resolve, reject) => {
    const socket = new Socket(url);
    socket.binaryType = "arraybuffer";
    let messageListener: (message: unknown, payload: Uint8Array) => void = () => undefined;
    let closeListener: (reason: string | undefined) => void = () => undefined;
    let opened = false;
    const closeReason = (event: CloseEvent): string => event.reason || `WebSocket closed with code ${event.code}`;
    socket.onmessage = (event: MessageEvent) => {
      if (!(event.data instanceof ArrayBuffer)) { messageListener("a text frame", NO_PAYLOAD); return; }
      try {
        const decoded = decodeConnectionMessage(new Uint8Array(event.data));
        messageListener(decoded.envelope, decoded.payload);
      } catch (error) {
        messageListener(formatError(error), NO_PAYLOAD);
      }
    };
    socket.onclose = (event: CloseEvent) => {
      if (opened) { closeListener(closeReason(event)); } else { reject(new Error(`LabShelf Helper socket did not open: ${closeReason(event)}`)); }
    };
    socket.onopen = () => {
      opened = true;
      resolve({
        post: (message, payload) => socket.send(encodeConnectionMessage(message, payload) as BufferSource),
        onMessage: (listener) => { messageListener = listener; },
        onClose: (listener) => { closeListener = listener; },
        close: () => socket.close(),
      });
    };
  });
}
