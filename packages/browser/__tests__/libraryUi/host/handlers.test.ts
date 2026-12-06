/** Spec site-access-allow, browser host half: Ask the author when the background could not look the address up for lack of site access. */
const mockSendRuntime = jest.fn();
jest.mock("../../../src/platform", () => ({ sendRuntime: (...a: unknown[]) => mockSendRuntime(...a) }));
jest.mock("../../../src/capture", () => ({ attachPdfToPaper: jest.fn() }));
jest.mock("../../../src/libraryUi/reader/readerTabs", () => ({ openReader: jest.fn() }));
jest.mock("../../../src/storage", () => ({ createLibraryFileSystem: () => ({}) }));

import { createPdfHandlers } from "../../../src/libraryUi/host/handlers";
import type { HostContext } from "../../../src/libraryUi/host/context";

function setup() {
  const posted: Array<{ type: string; [key: string]: unknown }> = [];
  const notices: Array<[string, string]> = [];
  const ctx = {
    endpoint: { post: (m: { type: string }) => posted.push(m) },
    papers: (ids: string[]) => ids.map((id) => ({ id })),
    snapshots: { refresh: jest.fn(async () => undefined) },
    notice: (kind: string, text: string) => notices.push([kind, text]),
    log: { log: async () => undefined, error: async () => undefined },
  } as unknown as HostContext;
  return { handlers: createPdfHandlers(ctx), posted, notices, refresh: ctx.snapshots.refresh as jest.Mock };
}

beforeEach(() => mockSendRuntime.mockReset());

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
