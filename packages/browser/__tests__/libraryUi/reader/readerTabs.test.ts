/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { READER_SHELL_BODY } from "@labshelf/core";
import { createInPageChannel } from "@labshelf/core/dom";
import { APP_ROOT, installWebGlobals, waitFor } from "../../support/webBx";

jest.mock("../../../src/platform/bx", () => jest.requireActual("../../../src/platform/bx.web"));

import { createSidecarPort } from "../../../src/storage/records";
import {
  parseReaderQuery, createReaderUrl, appPageUrl, toggleLibraryDetails, parseLibraryReadQuery, openReader, focusOpenReader, answerReaderFocus,
  focusCurrentTab, loadReaderPrefs, onReaderPrefsChange,
} from "../../../src/libraryUi/reader/readerTabs";

beforeAll(() => installWebGlobals());

describe("reader page shell", () => {
  it("embeds exactly the shared skeleton the VS Code shell uses", () => {
    const html = readFileSync(join(__dirname, "../../../src/reader/index.html"), "utf8");
    const body = html.slice(html.indexOf("<body>") + "<body>".length, html.indexOf("<script type=\"module\"")).trim();
    expect(body).toBe(READER_SHELL_BODY);
  });

  it("does not load base.css, whose box-sizing reset misaligns the pdf.js text layer", () => {
    const html = readFileSync(join(__dirname, "../../../src/reader/index.html"), "utf8");
    expect(html).not.toContain("base.css");
    expect(html.indexOf("pdf_viewer.css")).toBeLessThan(html.indexOf("reader.css"));
  });

  it("links toast.css and lifts the toasts above the reader's bottom bar", () => {
    const html = readFileSync(join(__dirname, "../../../src/reader/index.html"), "utf8");
    const host = readFileSync(join(__dirname, "../../../src/reader/host.css"), "utf8");
    expect(html).toContain('href="../ui/styles/toast.css"');
    expect(host).toContain("--ls-toast-bottom: 54px");
  });
});

describe("sidecarPort", () => {
  it("keeps the sidecar at the library layout's .research/papers/<id>/data.json", async () => {
    const files = new Map<string, Uint8Array>();
    const port = createSidecarPort({
      stat: async (p: string) => (files.has(p) ? { isFile: true, isDirectory: false, mtimeMs: 0, size: 0 } : undefined),
      readFile: async (p: string) => files.get(p)!,
      writeFile: async (p: string, b: Uint8Array) => { files.set(p, b); },
    });
    expect(await port.read("abc")).toBeNull();
    await port.write("abc", "{\"theme\":\"dark\"}");
    expect([...files.keys()]).toEqual([".research/papers/abc/data.json"]);
    expect(await port.read("abc")).toBe("{\"theme\":\"dark\"}");
  });
});

describe("readerTabs", () => {
  it("builds and parses reader URLs relative to the app root", () => {
    expect(createReaderUrl("10.1/x y")).toBe(`${APP_ROOT}reader/?paper=10.1%2Fx+y`);
    expect(createReaderUrl("p", 4)).toBe(`${APP_ROOT}reader/?paper=p&page=4`);
    expect(createReaderUrl("p", 0)).toBe(`${APP_ROOT}reader/?paper=p`);
    expect(parseReaderQuery("?paper=10.1%2Fx+y&page=3")).toEqual({ paperId: "10.1/x y", page: 3 });
    expect(parseReaderQuery("?paper=p&page=abc")).toEqual({ paperId: "p" });
    expect(parseReaderQuery("")).toEqual({ paperId: null });
  });

  it("names the app pages under the app root, with an optional query or hash", () => {
    expect(appPageUrl("library")).toBe(APP_ROOT);
    expect(appPageUrl("reader")).toBe(`${APP_ROOT}reader/`);
    expect(appPageUrl("options")).toBe(`${APP_ROOT}options/`);
    expect(appPageUrl("library", "?link=%s")).toBe(`${APP_ROOT}?link=%s`);
    expect(appPageUrl("library", "#/tabs/a")).toBe(`${APP_ROOT}#/tabs/a`);
  });

  it("parses the library address that opens a paper in the workspace", () => {
    expect(parseLibraryReadQuery("?read=10.1%2Fx+y&page=4")).toEqual({ paperId: "10.1/x y", page: 4 });
    expect(parseLibraryReadQuery("?read=p&page=x")).toEqual({ paperId: "p" });
    expect(parseLibraryReadQuery("?paper=p")).toBeNull();
    expect(parseLibraryReadQuery("?read=%20")).toBeNull();
  });
});

describe("6.1a opening a paper", () => {
  let openSpy: jest.SpyInstance;
  let stops: Array<() => void>;
  beforeEach(() => {
    openSpy = jest.spyOn(window, "open").mockImplementation(() => null);
    stops = [];
  });
  afterEach(() => {
    for (const stop of stops) stop();
    openSpy.mockRestore();
    delete (window as { labshelfWorkspace?: unknown }).labshelfWorkspace;
  });

  it("posts a focus ping to a reader tab, which answers and focuses itself, and opens no window", async () => {
    const focusSpy = jest.spyOn(window, "focus").mockImplementation(() => undefined);
    const onFocus = jest.fn();
    stops.push(answerReaderFocus("p1", onFocus));
    await openReader("p1", 3);
    expect(openSpy).not.toHaveBeenCalled();
    expect(focusSpy).toHaveBeenCalled();
    expect(onFocus).toHaveBeenCalled();
    focusSpy.mockRestore();
  });

  it("ignores a ping for another paper, so with no answer it opens reader/?paper=<id> in the paper's own window", async () => {
    stops.push(answerReaderFocus("other"));
    await openReader("10.1/x y", 4);
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith(`${APP_ROOT}reader/?paper=10.1%2Fx+y&page=4`, "labshelf-reader-10.1/x y");
  });

  it("waits no longer than 300 ms for the answer", async () => {
    const start = Date.now();
    await expect(focusOpenReader("p1")).resolves.toBe(false);
    expect(Date.now() - start).toBeLessThan(1500);
  });

  it("hands the paper to this page's workspace when it is the library, without a ping or a window", async () => {
    const openPaper = jest.fn(async () => undefined);
    (window as { labshelfWorkspace?: unknown }).labshelfWorkspace = { openPaper };
    await openReader("p1", 3);
    expect(openPaper).toHaveBeenCalledWith("p1", 3);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("focuses its own window", async () => {
    const focusSpy = jest.spyOn(window, "focus").mockImplementation(() => undefined);
    await focusCurrentTab();
    expect(focusSpy).toHaveBeenCalledTimes(1);
    focusSpy.mockRestore();
  });
});

describe("in-page channel", () => {
  it("delivers asynchronously, clones payloads and buffers host messages until the reader listens", async () => {
    const received: unknown[] = [];
    const channel = createInPageChannel((m) => received.push(m));
    const toReader: unknown[] = [];
    channel.send({ type: "scrollToPage", pageNumber: 2 });
    const msg = { command: "ready" as const, totalPages: 1 };
    channel.transport.post(msg);
    expect(received).toHaveLength(0);
    channel.transport.listen((m) => toReader.push(m));
    await new Promise((r) => setTimeout(r, 5));
    expect(received).toEqual([msg]);
    expect(received[0]).not.toBe(msg);
    expect(toReader).toEqual([{ type: "scrollToPage", pageNumber: 2 }]);
  });
});


describe("reader opens LabShelf Details", () => {
  it("opens the library with this paper and its Details when no library frames this reader", async () => {
    const openSpy = jest.spyOn(window, "open").mockImplementation(() => null);
    await toggleLibraryDetails("p /1");
    expect(openSpy).toHaveBeenCalledWith(`${APP_ROOT}?paper=p+%2F1&details=1`, "labshelf-library");
    openSpy.mockRestore();
  });

  it("reuses the Details of the library framing the reader", async () => {
    const toggle = jest.fn(async () => undefined);
    const parent = { labshelfLibraryDetails: { toggle } };
    const spy = jest.spyOn(window, "parent", "get").mockReturnValue(parent as unknown as Window);
    await toggleLibraryDetails("p1");
    expect(toggle).toHaveBeenCalledWith("p1");
    spy.mockRestore();
  });
});

describe("6.1c reader prefs across tabs", () => {
  it("are seen by another tab: a second page instance hears the write", async () => {
    // A second copy of the module has its own bx.web, like a second browser tab of the same origin.
    let other: typeof import("../../../src/libraryUi/reader/readerTabs") | undefined;
    jest.isolateModules(() => { other = require("../../../src/libraryUi/reader/readerTabs"); });
    const heard: unknown[] = [];
    const stop = onReaderPrefsChange((prefs) => heard.push(prefs));
    const written = await other!.writeReaderPrefs({ hoverDelayMs: 777 });
    await waitFor(() => heard.length > 0);
    expect(heard[0]).toEqual(written);
    expect(written.hoverDelayMs).toBe(777);
    expect(await loadReaderPrefs()).toEqual(written);
    stop();
  });
});
