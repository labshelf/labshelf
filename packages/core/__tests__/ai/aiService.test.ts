// The factory embeds with the hash provider, keys vector rows by its model id and hands the stores and subscription to the indexer.
import { createAiService } from "../../src/ai/aiService";
import type { AiServiceDeps } from "../../src/ai/aiService";
import { HashEmbeddingProvider } from "../../src/ai/embedding";
import { AiIndexer } from "../../src/ai/ingestion";

jest.mock("../../src/ai/ingestion", () => ({
  ...jest.requireActual("../../src/ai/ingestion"),
  AiIndexer: jest.fn(() => ({ attach: () => () => {} })),
}));

const STORES = { vectorStore: { tag: "vectors" }, hashes: { tag: "hashes" } };

function makeDeps() {
  return {
    storage: { createStores: jest.fn(() => STORES) },
    listPapers: async () => [],
    fileSystem: {},
    subscribe: jest.fn(() => () => {}),
    logger: { error: jest.fn(async () => {}), log: jest.fn(async () => {}) },
    pdfOpener: {},
    resolvePdfPath: async () => null,
  } as unknown as AiServiceDeps;
}

describe("createAiService", () => {
  it("embeds with the hash provider, keys vector rows by its model id and hands the stores to the indexer", () => {
    const deps = makeDeps();

    const result = createAiService(deps);

    expect(result.service).toBeDefined();
    expect(deps.storage.createStores).toHaveBeenCalledWith(new HashEmbeddingProvider().modelId);
    expect(AiIndexer).toHaveBeenCalledWith(expect.objectContaining({
      vectorStore: STORES.vectorStore,
      hashes: STORES.hashes,
      subscribe: deps.subscribe,
      resolvePdfPath: deps.resolvePdfPath,
    }));
    expect(deps.logger.error).not.toHaveBeenCalled();
  });
});

describe("AiService stats, rebuild and similar papers", () => {
  const { AiService, findSimilarPapers } = jest.requireActual("../../src/ai/aiService") as typeof import("../../src/ai/aiService");

  it("createAiService keys the stores by a given embedder's model id", () => {
    const deps = makeDeps();
    const embedder = { modelId: "openai:x/m", dimensions: 0, embed: async () => [] };
    createAiService({ ...deps, embedder });
    expect(deps.storage.createStores).toHaveBeenCalledWith("openai:x/m");
  });

  it("reports indexed papers and the model, and passes force to the indexer", async () => {
    const indexer = { rebuildAll: jest.fn(async () => {}) };
    const service = new AiService({ embedder: new HashEmbeddingProvider(), vectorStore: {} as never, hashes: { count: () => 3 } as never, indexer: indexer as never });
    expect(await service.stats()).toEqual({ papers: 3, model: "labshelf/hash-bow-384" });
    await service.rebuildAll({ force: true });
    expect(indexer.rebuildAll).toHaveBeenCalledWith({ force: true });
  });

  it("findSimilarPapers scans enough chunks for the count and returns at most count papers", async () => {
    const matches = Array.from({ length: 30 }, (_v, i) => ({ id: i, paperId: `p${i}`, kind: "section", score: 1 - i / 100 }));
    const ai = { searchByText: jest.fn(async () => matches) };
    const paper = { id: "me", title: "A title" } as never;
    expect(await findSimilarPapers(ai, paper, 20)).toHaveLength(20);
    expect(ai.searchByText).toHaveBeenLastCalledWith("A title", 100, { excludePaperIds: ["me"] });
    expect(await findSimilarPapers(ai, paper)).toHaveLength(8);
    expect(ai.searchByText).toHaveBeenLastCalledWith("A title", 40, { excludePaperIds: ["me"] });
  });
});
