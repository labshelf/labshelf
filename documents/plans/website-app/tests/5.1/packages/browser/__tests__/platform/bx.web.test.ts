/**
 * @jest-environment jsdom
 *
 * The website's replacement for platform/bx.ts: the same exports, backed by the page instead of the extension. Storage
 * is IndexedDB with change events across tabs, getURL resolves against the app root, runtime requests are refused with a
 * typed error, and downloads, new tabs and visibility use the plain web APIs.
 */
import "fake-indexeddb/auto";
import { BroadcastChannel as NodeBroadcastChannel } from "node:worker_threads";
import { deserialize, serialize } from "node:v8";

type WebBx = typeof import("../../src/platform/bx.web");

const BLOB_URL = "blob:labshelf/5150";
const APP_ROOT = "https://labshelf.test/app/";

let web: WebBx;
let base: HTMLBaseElement;
let blobs: Blob[];
let openSpy: jest.SpyInstance;
let clickSpy: jest.SpyInstance;
let clicked: HTMLAnchorElement[];
const originalCreate = (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
const originalRevoke = (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for the condition");
    await sleep(10);
  }
}

/** Reads a jsdom Blob's bytes. */
const bytesOf = (blob: Blob): Promise<number[]> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(Array.from(new Uint8Array(reader.result as ArrayBuffer)));
  reader.onerror = () => reject(reader.error);
  reader.readAsArrayBuffer(blob);
});

beforeAll(async () => {
  // jsdom has neither BroadcastChannel nor structuredClone; Node's stand in for the browser's.
  const holder = globalThis as Record<string, unknown>;
  if (holder["BroadcastChannel"] === undefined) holder["BroadcastChannel"] = NodeBroadcastChannel;
  if (holder["structuredClone"] === undefined) holder["structuredClone"] = (value: unknown): unknown => deserialize(serialize(value));
  // The app root is where the page's base URL points; the module is loaded after it is set.
  base = document.createElement("base");
  base.href = APP_ROOT;
  document.head.appendChild(base);
  web = await import("../../src/platform/bx.web");
});

beforeEach(() => {
  blobs = [];
  clicked = [];
  Object.defineProperty(URL, "createObjectURL", { value: jest.fn((blob: Blob) => { blobs.push(blob); return BLOB_URL; }), configurable: true, writable: true });
  Object.defineProperty(URL, "revokeObjectURL", { value: jest.fn(), configurable: true, writable: true });
  openSpy = jest.spyOn(window, "open").mockReturnValue(null);
  clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this); });
});

afterEach(() => {
  openSpy.mockRestore();
  clickSpy.mockRestore();
  Object.defineProperty(URL, "createObjectURL", { value: originalCreate, configurable: true, writable: true });
  Object.defineProperty(URL, "revokeObjectURL", { value: originalRevoke, configurable: true, writable: true });
});

describe("exports", () => {
  it("5.1c exports the same helpers as bx.ts", () => {
    for (const name of ["bx", "sendRuntime", "downloadBytes", "downloadTextFile", "openBlobTab", "watchVisibility", "connectBrowserNative"]) {
      expect((web as unknown as Record<string, unknown>)[name]).toBeDefined();
    }
  });

  it("5.1c leaves the extension-only parts of bx undefined so a missed call site fails loudly", () => {
    const bx = web.bx as unknown as Record<string, unknown>;
    expect(bx["downloads"]).toBeUndefined();
    expect(bx["scripting"]).toBeUndefined();
    expect(bx["webNavigation"]).toBeUndefined();
    expect(bx["windows"]).toBeUndefined();
  });
});

describe("bx.storage", () => {
  it("5.1b local keeps what is set and reads it back", async () => {
    await web.bx.storage.local.set({ "labshelf.settings": { theme: "dark" } });
    expect(await web.bx.storage.local.get("labshelf.settings")).toEqual({ "labshelf.settings": { theme: "dark" } });
  });

  it("5.1b session is a separate area from local", async () => {
    await web.bx.storage.local.set({ shared: "local" });
    await web.bx.storage.session.set({ shared: "session" });
    expect(await web.bx.storage.local.get("shared")).toEqual({ shared: "local" });
    expect(await web.bx.storage.session.get("shared")).toEqual({ shared: "session" });
  });

  it("5.1b local fires onChanged for a write made here", async () => {
    const seen: unknown[] = [];
    web.bx.storage.local.onChanged.addListener((changes: unknown) => { seen.push(changes); });
    await web.bx.storage.local.set({ watched: 1 });
    await waitFor(() => seen.length >= 1);
    expect(seen[0]).toEqual({ watched: { oldValue: undefined, newValue: 1 } });
  });
});

describe("bx.runtime", () => {
  it("5.1c getURL resolves a path against the app root", () => {
    expect(web.bx.runtime.getURL("vendor/pdfjs/build/pdf.min.mjs")).toBe(`${APP_ROOT}vendor/pdfjs/build/pdf.min.mjs`);
  });

  it("5.1c sendMessage rejects with 'extension not available'", async () => {
    await expect(web.bx.runtime.sendMessage({ type: "library.folders" })).rejects.toThrow(/extension not available/i);
  });
});

describe("sendRuntime", () => {
  it("5.1c rejects with ExtensionUnavailable", async () => {
    const error = await web.sendRuntime({ type: "library.folders" } as never).then(() => undefined, (e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    const named = error as Error;
    expect([named.name, named.constructor.name]).toContain("ExtensionUnavailable");
  });
});

describe("connectBrowserNative", () => {
  it("5.1c throws because there is no native host on the site", () => {
    expect(() => web.connectBrowserNative("labshelf_host")).toThrow();
  });
});

describe("downloadBytes and downloadTextFile", () => {
  it("5.1c downloadBytes clicks an <a download> carrying the file name and the blob URL", async () => {
    await web.downloadBytes(Uint8Array.from([37, 80, 68, 70]), "talk.pdf", "application/pdf");
    expect(clicked).toHaveLength(1);
    expect(clicked[0]!.getAttribute("download")).toBe("talk.pdf");
    expect(clicked[0]!.getAttribute("href")).toBe(BLOB_URL);
  });

  it("5.1c downloadBytes makes the blob from the bytes with the mime", async () => {
    const bytes = Uint8Array.from([37, 80, 68, 70, 0, 255]);
    await web.downloadBytes(bytes, "talk.pdf", "application/pdf");
    expect(blobs).toHaveLength(1);
    expect(blobs[0]!.type).toBe("application/pdf");
    expect(await bytesOf(blobs[0]!)).toEqual(Array.from(bytes));
  });

  it("5.1c downloadBytes does not open a window", async () => {
    await web.downloadBytes(Uint8Array.from([1]), "a.bin", "application/octet-stream");
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("5.1c downloadTextFile downloads the text as UTF-8 under the file name", async () => {
    await web.downloadTextFile("notes.md", "olá", "text/markdown");
    expect(clicked).toHaveLength(1);
    expect(clicked[0]!.getAttribute("download")).toBe("notes.md");
    expect(await bytesOf(blobs[0]!)).toEqual(Array.from(new TextEncoder().encode("olá")));
  });
});

describe("openBlobTab and tabs.create", () => {
  it("5.1c openBlobTab opens a window on the blob URL with #<fragment>", async () => {
    await web.openBlobTab("<!doctype html><p>Deck</p>", "text/html", "print");
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy.mock.calls[0]![0]).toBe(`${BLOB_URL}#print`);
  });

  it("5.1c openBlobTab without a fragment opens the bare blob URL", async () => {
    await web.openBlobTab("plain", "text/plain");
    expect(openSpy.mock.calls[0]![0]).toBe(BLOB_URL);
  });

  it("5.1c openBlobTab makes the blob from the text with the mime", async () => {
    await web.openBlobTab("<p>Deck</p>", "text/html", "print");
    expect(blobs).toHaveLength(1);
    expect(blobs[0]!.type).toBe("text/html");
    expect(await bytesOf(blobs[0]!)).toEqual(Array.from(new TextEncoder().encode("<p>Deck</p>")));
  });

  it("5.1c tabs.create opens the URL in a new tab without an opener", async () => {
    await web.bx.tabs.create({ url: "https://example.org/paper" });
    expect(openSpy).toHaveBeenCalledWith("https://example.org/paper", "_blank", "noopener");
  });
});

describe("watchVisibility", () => {
  const setVisibility = (state: "visible" | "hidden"): void => {
    Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  let stop: (() => void) | undefined;
  afterEach(() => { stop?.(); stop = undefined; });

  it("5.1c calls onVisible when the page shows again and not when it hides", () => {
    const onVisible = jest.fn();
    stop = web.watchVisibility({ onVisible });
    setVisibility("hidden");
    expect(onVisible).not.toHaveBeenCalled();
    setVisibility("visible");
    expect(onVisible).toHaveBeenCalledTimes(1);
  });

  it("5.1c stops calling onVisible once disposed", () => {
    const onVisible = jest.fn();
    web.watchVisibility({ onVisible })();
    setVisibility("visible");
    expect(onVisible).not.toHaveBeenCalled();
  });

  it("5.1b hands a message posted on the labshelf-library channel to onMessage", async () => {
    const onMessage = jest.fn();
    stop = web.watchVisibility({ onVisible: jest.fn(), onMessage });
    const sender = new BroadcastChannel("labshelf-library");
    try {
      sender.postMessage({ type: "library.changed" });
      await waitFor(() => onMessage.mock.calls.length >= 1);
      expect(onMessage).toHaveBeenCalledWith({ type: "library.changed" });
    } finally {
      sender.close();
    }
  });

  it("5.1b stops handing channel messages to onMessage once disposed", async () => {
    const onMessage = jest.fn();
    web.watchVisibility({ onVisible: jest.fn(), onMessage })();
    const sender = new BroadcastChannel("labshelf-library");
    try {
      sender.postMessage({ type: "library.changed" });
      await sleep(150);
      expect(onMessage).not.toHaveBeenCalled();
    } finally {
      sender.close();
    }
  });
});
