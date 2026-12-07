/** Spec site-access-allow, browser host half: Ask the author when the background could not look the address up for lack of site access. */
const mockSendRuntime = jest.fn();
const mockPort = { available: jest.fn(() => true), request: (...a: unknown[]) => mockSendRuntime(...a) };
jest.mock("../../../src/platform", () => ({}));
jest.mock("../../../src/platform/extensionPort", () => ({ getExtensionPort: () => mockPort }));
jest.mock("../../../src/capture", () => ({ attachPdfToPaper: jest.fn() }));
jest.mock("../../../src/libraryUi/reader/readerTabs", () => ({ openReader: jest.fn() }));
jest.mock("../../../src/storage", () => ({ createLibraryFileSystem: () => ({}) }));

import { addTabPaper, createPdfHandlers, offerOpenTabs } from "../../../src/libraryUi/host/handlers";
import type { HostContext } from "../../../src/libraryUi/host/context";

function setupCtx() {
  const posted: Array<{ type: string; [key: string]: unknown }> = [];
  const notices: Array<[string, string]> = [];
  const ctx = {
    endpoint: { post: (m: { type: string }) => posted.push(m) },
    papers: (ids: string[]) => ids.map((id) => ({ id })),
    snapshots: { refresh: jest.fn(async () => undefined) },
    notice: (kind: string, text: string) => notices.push([kind, text]),
    log: { log: async () => undefined, error: async () => undefined },
  } as unknown as HostContext;
  return { ctx, posted, notices, refresh: ctx.snapshots.refresh as jest.Mock };
}

function setup() {
  const parts = setupCtx();
  return { ...parts, handlers: createPdfHandlers(parts.ctx) };
}

beforeEach(() => {
  mockSendRuntime.mockReset();
  mockPort.available.mockReset().mockReturnValue(true);
});

describe("askAuthor", () => {
  it("allow.c3 posts author.needsSiteAccess for a reply that needs site access", async () => {
    mockSendRuntime.mockResolvedValue({ opened: "none", needsSiteAccess: true });
    const { handlers, posted } = setup();

    await handlers.askAuthor("p1");

    expect(mockSendRuntime).toHaveBeenCalledWith({ type: "paper.askAuthor", id: "p1" });
    expect(posted.filter((m) => m.type === "author.needsSiteAccess")).toEqual([{ type: "author.needsSiteAccess", id: "p1" }]);
  });

  it("allow.c3 shows no notice for a reply that needs site access", async () => {
    mockSendRuntime.mockResolvedValue({ opened: "none", needsSiteAccess: true });
    const { handlers, notices } = setup();

    await handlers.askAuthor("p1");

    expect(notices).toEqual([]);
  });

  it("allow.c3 still ends the progress line when the reply needs site access", async () => {
    mockSendRuntime.mockResolvedValue({ opened: "none", needsSiteAccess: true });
    const { handlers, posted } = setup();

    await handlers.askAuthor("p1");

    const progress = posted.filter((m) => m.type === "progress");
    expect(progress.at(-1)).toEqual({ type: "progress", key: "author:p1", text: null });
  });

  it("allow.c3 shows the request-email notice for a reply that opened the mail client, and posts no author.needsSiteAccess", async () => {
    mockSendRuntime.mockResolvedValue({ opened: "mail" });
    const { handlers, posted, notices, refresh } = setup();

    await handlers.askAuthor("p1");

    expect(notices).toEqual([["ok", "The request email is open in your mail client."]]);
    expect(refresh).toHaveBeenCalled();
    expect(posted.some((m) => m.type === "author.needsSiteAccess")).toBe(false);
  });

  it("allow.c3 shows the article-page notice for a reply that opened the article", async () => {
    mockSendRuntime.mockResolvedValue({ opened: "article" });
    const { handlers, posted, notices } = setup();

    await handlers.askAuthor("p1");

    expect(notices).toEqual([["info", "No author address was found, so the article page is open. Look for a contact there."]]);
    expect(posted.some((m) => m.type === "author.needsSiteAccess")).toBe(false);
  });

  it("allow.c3 shows the no-address error for a reply with nothing opened and no site-access need", async () => {
    mockSendRuntime.mockResolvedValue({ opened: "none" });
    const { handlers, posted, notices } = setup();

    await handlers.askAuthor("p1");

    expect(notices).toEqual([["error", "No author address or article page is known for this paper."]]);
    expect(posted.some((m) => m.type === "author.needsSiteAccess")).toBe(false);
  });
});

describe("extension port", () => {
  const noExtension = (): void => { mockPort.available.mockReturnValue(false); };

  it("6.2a offerOpenTabs with the null port sends no tabs.list and offers no tab sources", async () => {
    noExtension();
    const { posted, ctx } = setupCtx();

    await offerOpenTabs(ctx, "/");

    expect(mockSendRuntime).not.toHaveBeenCalled();
    expect(posted.some((m) => m.type === "add.sources")).toBe(false);
  });

  it("6.2a addTabPaper with the null port sends no capture.tab and posts no progress", async () => {
    noExtension();
    const { posted, ctx } = setupCtx();

    await addTabPaper(ctx, "/", "7", "ask", false);

    expect(mockSendRuntime).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
  });

  it("6.2a findPdf and askAuthor with the null port send nothing and tell the person the extension is needed", async () => {
    noExtension();
    const { handlers, posted, notices } = setup();

    await handlers.find("p1", false);
    await handlers.askAuthor("p1");

    expect(mockSendRuntime).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
    expect(notices.map(([kind]) => kind)).toEqual(["info", "info"]);
    expect(notices.every(([, text]) => text.includes("extension"))).toBe(true);
  });

  it("6.2b findPdf with an available port sends the same paper.findPdf messages as before", async () => {
    mockSendRuntime.mockResolvedValue({ id: "p1", attached: true, source: "unpaywall" });
    const { handlers } = setup();

    await handlers.find("p1", false);
    await handlers.find("p1", true);

    expect(mockSendRuntime.mock.calls).toEqual([[{ type: "paper.findPdf", id: "p1" }], [{ type: "paper.findPdf", id: "p1", replace: true }]]);
  });

  it("8.4 askAuthor with an available port sends paper.askAuthor", async () => {
    mockSendRuntime.mockResolvedValue({ opened: "mail" });
    const { handlers } = setup();

    await handlers.askAuthor("p1");

    expect(mockSendRuntime.mock.calls).toEqual([[{ type: "paper.askAuthor", id: "p1" }]]);
  });

  it("8.4 openForPdf, offerOpenTabs and addTabPaper never send tabs.list, capture.tab or paper.openForPdf, even with the extension", async () => {
    const { handlers, posted, notices, ctx } = setup();
    const access = { kind: "login", url: "https://x.test/" } as never;

    await handlers.openForPdf("p1", access);
    await offerOpenTabs(ctx, "/");
    await addTabPaper(ctx, "/", "7", "ask", false);

    expect(mockSendRuntime).not.toHaveBeenCalled();
    expect(posted.some((m) => m.type === "add.sources" || m.type === "progress")).toBe(false);
    expect(notices.length).toBeGreaterThan(0);
  });
});
