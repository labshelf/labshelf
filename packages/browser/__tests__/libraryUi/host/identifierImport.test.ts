/**
 * Spec 8.5 (A9): the site's identifier import runs core's import with the fetch broker; a no-CORS host goes through the extension
 * when it is there, and without a companion the import says that some sources need the extension or the Helper.
 */
jest.mock("../../../src/platform", () => ({}));
jest.mock("../../../src/platform/extensionPort", () => ({ getExtensionPort: () => ({ available: () => false }), runsOnSite: () => true }));
jest.mock("../../../src/capture", () => ({ attachPdfToPaper: jest.fn() }));
jest.mock("../../../src/libraryUi/reader/readerTabs", () => ({ openReader: jest.fn() }));
jest.mock("../../../src/storage", () => ({ createLibraryFileSystem: () => ({}) }));
jest.mock("../../../src/helper", () => ({}));
jest.mock("../../../src/helper/client", () => ({ readSiteHelper: jest.fn() }));

import { COMPANION_FETCH_HOSTS, CORS_METADATA_HOSTS, type MutationContext } from "@labshelf/core";
import { importByIdentifier } from "../../../src/libraryUi/host/handlers";
import { createFetchBroker } from "../../../src/platform/fetchBroker";
import type { ExtensionPort } from "../../../src/platform/extensionPort";
import type { HostContext } from "../../../src/libraryUi/host/context";

const NOTICE = "Some sources need the LabShelf extension or the Helper";

function setupCtx() {
  const notices: Array<[string, string]> = [];
  const ctx = {
    endpoint: { post: jest.fn() },
    papers: () => [],
    snapshots: { current: () => ({ papers: [] }), refresh: jest.fn(async () => undefined) },
    notice: (kind: string, text: string) => notices.push([kind, text]),
    log: { log: async () => undefined, error: async () => undefined },
  } as unknown as HostContext;
  return { ctx, notices };
}

const direct = jest.fn(async (_input: RequestInfo | URL) => new Response("", { status: 404 }));

function port(available: boolean, request = jest.fn()): ExtensionPort {
  return { available: () => available, request, onCapture: () => () => undefined, ack: () => undefined, pushIndex: () => undefined, onAvailable: () => () => undefined };
}

function deps(extension: ExtensionPort) {
  const fetch = createFetchBroker({ fetch: direct as unknown as typeof globalThis.fetch, extension, corsHosts: CORS_METADATA_HOSTS, proxiedHosts: COMPANION_FETCH_HOSTS });
  return { fetch, context: () => ({ logger: { log: async () => undefined } }) as unknown as MutationContext, cache: jest.fn(async () => undefined) };
}

const urls = (): string[] => direct.mock.calls.map(([input]) => String(input instanceof Request ? input.url : input));

beforeEach(() => direct.mockClear());

describe("importByIdentifier", () => {
  it("8.5 A9 shows the companion notice when an arXiv id needs a no-CORS host and neither companion is there", async () => {
    const { ctx, notices } = setupCtx();
    await importByIdentifier(ctx, "arXiv:2101.00001", "papers", deps(port(false)));
    expect(notices.some(([, text]) => text.includes(NOTICE))).toBe(true);
    expect(urls().some((url) => url.includes("export.arxiv.org"))).toBe(false);
  });

  it("8.5 A9 fetches the no-CORS host through the extension when it is available", async () => {
    const request = jest.fn(async () => ({ ok: false, status: 404, url: "", contentType: null, body: "" }));
    const { ctx, notices } = setupCtx();
    await importByIdentifier(ctx, "arXiv:2101.00001", "papers", deps(port(true, request)));
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ type: "fetch", url: expect.stringContaining("export.arxiv.org") }));
    expect(notices.some(([, text]) => text.includes(NOTICE))).toBe(false);
  });

  it("8.5 A9 a DOI goes to Crossref directly with neither companion, without the notice", async () => {
    const { ctx, notices } = setupCtx();
    await importByIdentifier(ctx, "10.1000/xyz123", "papers", deps(port(false)));
    expect(urls().some((url) => url.includes("api.crossref.org"))).toBe(true);
    expect(notices.some(([, text]) => text.includes(NOTICE))).toBe(false);
    expect(notices.length).toBeGreaterThan(0);
  });

  it("8.5 refuses input with no identifier before any fetch", async () => {
    const { ctx, notices } = setupCtx();
    await importByIdentifier(ctx, "just some words", "papers", deps(port(false)));
    expect(direct).not.toHaveBeenCalled();
    expect(notices[0]?.[0]).toBe("error");
  });
});
