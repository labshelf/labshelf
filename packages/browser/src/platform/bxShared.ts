// The parts of platform/bx.ts that the website's bx.web.ts shares: blob URLs revoked after a minute and page visibility.

/** How long a blob URL handed to a download or a new tab stays valid; the download or tab has its own copy by then. */
const BLOB_URL_LIFETIME_MS = 60_000;

/** Hands `use` a blob URL for `blob`, then revokes it 60 s after `use` settles. */
async function withBlobUrl(blob: Blob, use: (url: string) => unknown): Promise<void> {
  const url = URL.createObjectURL(blob);
  try {
    await use(url);
  } finally {
    // A cancelled dialog or a tab that never opened needs the URL no more than one that did.
    setTimeout(() => URL.revokeObjectURL(url), BLOB_URL_LIFETIME_MS);
  }
}

/** `url` with `#<fragment>` when a fragment is given. */
function withFragment(url: string, fragment?: string): string {
  return fragment === undefined ? url : `${url}#${fragment}`;
}

/** The file actions both platforms offer, built from how each one saves a blob URL and opens one in a tab. */
export function blobFileActions(host: {
  saveUrl: (url: string, filename: string) => unknown;
  openUrl: (url: string) => unknown;
}): {
  downloadBytes: (bytes: Uint8Array, filename: string, mime: string) => Promise<void>;
  downloadTextFile: (fileName: string, text: string, mimeType: string) => Promise<void>;
  openBlobTab: (text: string, mime: string, fragment?: string) => Promise<void>;
} {
  const downloadBytes = (bytes: Uint8Array, filename: string, mime: string): Promise<void> =>
    withBlobUrl(new Blob([bytes as BlobPart], { type: mime }), (url) => host.saveUrl(url, filename));
  return {
    downloadBytes,
    downloadTextFile: (fileName, text, mimeType) => downloadBytes(new TextEncoder().encode(text), fileName, mimeType),
    // The URL is revoked after 60 s, like every blob URL handed out here.
    openBlobTab: (text, mime, fragment) => withBlobUrl(new Blob([text], { type: mime }), (url) => host.openUrl(withFragment(url, fragment))),
  };
}

/** Runs `onVisible` each time the page shows again; returns what stops it. */
export function watchPageVisible(onVisible: () => void): () => void {
  const visible = (): void => { if (document.visibilityState === "visible") onVisible(); };
  document.addEventListener("visibilitychange", visible);
  return () => document.removeEventListener("visibilitychange", visible);
}
