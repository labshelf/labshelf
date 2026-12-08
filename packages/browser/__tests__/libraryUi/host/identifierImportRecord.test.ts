// An identifier pasted into an editor: the import answers the library's record, the existing one for a duplicate, and rejects on failure; a note finds the cached paper first.
const cached: unknown[] = [];
jest.mock("../../../src/platform/extensionPort", () => ({ getExtensionPort: () => ({ available: () => false }), runsOnSite: () => true }));
jest.mock("../../../src/storage", () => ({ listCachedPaperRecords: async () => cached, cachePaperRecords: jest.fn(), createLibraryMutationContext: jest.fn() }));
jest.mock("../../../src/helper/client", () => ({ readSiteHelper: jest.fn() }));

import type { MutationContext, PaperRecord } from "@labshelf/core";
import { createNoteLibraryPort, importPaperRecordByIdentifier } from "../../../src/libraryUi/host/identifierImport";

const logger = { log: async () => undefined, error: async () => undefined };
const paper = { id: "smith2020", citeKey: "smith2020", title: "A paper", doi: "10.1000/xyz123", path: "papers/smith2020" } as unknown as PaperRecord;

function deps() {
  const fetch = jest.fn(async () => new Response("", { status: 404 }));
  return { fetch: fetch as unknown as typeof globalThis.fetch, context: () => ({ logger }) as unknown as MutationContext, cache: jest.fn(async () => undefined) };
}

beforeEach(() => { cached.length = 0; });

describe("importPaperRecordByIdentifier", () => {
  it("answers the library's own record when it already holds the DOI's paper", async () => {
    cached.push(paper);
    await expect(importPaperRecordByIdentifier("10.1000/xyz123", logger, deps())).resolves.toBe(paper);
  });

  it("rejects when no source knows the identifier", async () => {
    await expect(importPaperRecordByIdentifier("10.1000/missing", logger, deps())).rejects.toThrow();
  });
});

describe("createNoteLibraryPort", () => {
  it("finds the cached paper a pasted DOI names, and nothing for text that is no identifier", async () => {
    cached.push(paper);
    const port = createNoteLibraryPort(logger);
    await expect(port.findByIdentifier("https://doi.org/10.1000/xyz123")).resolves.toBe(paper);
    await expect(port.findByIdentifier("just words")).resolves.toBeUndefined();
  });
});
