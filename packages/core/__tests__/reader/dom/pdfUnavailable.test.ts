// Tests what a missing PDF looks like to the loader: a typed PdfUnavailableError that names the file of the URL, never the PDF_FILE constant.
import { PdfReloader, PdfUnavailableError } from "../../../src/reader/dom/pdfLoader";
import type { ReaderContext } from "../../../src/reader/dom/readerSession";

function reloaderFor(pdfUrl: string, status: number) {
  const ctx = {
    boot: { assets: { pdfUrl } },
    pdfjsLib: { getDocument: () => ({ promise: Promise.resolve({ numPages: 1, loadingTask: { destroy: async () => undefined }, getPage: async () => ({}) }) }) },
    pdfDocument: { numPages: 1, loadingTask: { destroy: async () => undefined } },
    pdfViewer: { currentPageNumber: 1, currentScaleValue: "auto", scrollPageIntoView: jest.fn(), setDocument: jest.fn() },
    linkService: { setDocument: jest.fn() },
    eventBus: { on: jest.fn(), dispatch: jest.fn() },
  } as unknown as ReaderContext;
  global.fetch = jest.fn(async () => ({ ok: false, status, arrayBuffer: async () => new ArrayBuffer(0) })) as unknown as typeof fetch;
  return new PdfReloader(ctx, {});
}

async function failure(reloader: PdfReloader): Promise<unknown> {
  try { await reloader.reload(); } catch (err) { return err; }
  return undefined;
}

describe("PdfUnavailableError", () => {
  it("re-e a 404 rejects with a PdfUnavailableError", async () => {
    expect(await failure(reloaderFor("https://host.test/files/draft.pdf", 404))).toBeInstanceOf(PdfUnavailableError);
  });

  it("re-e the error is an Error", async () => {
    expect(await failure(reloaderFor("https://host.test/files/draft.pdf", 404))).toBeInstanceOf(Error);
  });

  it("re-e the message names the decoded file of the URL without its query", async () => {
    const err = await failure(reloaderFor("https://host.test/files/Final%20thesis.pdf?v=3", 404)) as Error;
    expect(err.message).toContain("Final thesis.pdf");
    expect(err.message).not.toContain("v=3");
    expect(err.message).not.toContain("%20");
  });

  it("re-e the message does not name paper.pdf", async () => {
    const err = await failure(reloaderFor("https://host.test/files/draft.pdf", 404)) as Error;
    expect(err.message).not.toContain("paper.pdf");
  });

  it("re-e the message keeps the HTTP status", async () => {
    const err = await failure(reloaderFor("https://host.test/files/draft.pdf", 404)) as Error;
    expect(err.message).toContain("HTTP 404");
  });
});
