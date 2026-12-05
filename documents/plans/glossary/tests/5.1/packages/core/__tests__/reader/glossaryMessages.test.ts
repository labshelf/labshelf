// Tests the reader host's glossary messages: the post after ready with lazy generation, the add/edit/hide/regenerate/refine/summarize handlers over the glossary port, the guards, and the glossary sidebar tab.
import {
  PaperSidecarStore, createGlossaryFileStore, isWebviewMessage, normalizeReadingPosition, parseGlossaryFile, serializeGlossaryFile,
  type Glossary, type GlossaryTerm, type HostToWebview, type SidecarPort,
} from "@labshelf/core";
import { setupHost } from "./hostFixture";

type GlossaryPost = Extract<HostToWebview, { type: "glossary" }>;
type SummaryPost = Extract<HostToWebview, { type: "glossarySummary" }>;

const entry = (id: string, term: string, extra: Partial<GlossaryTerm> = {}): GlossaryTerm =>
  ({ id, term, definition: `${term} definition`, extra: {}, ...extra });

const glossaryOf = (terms: GlossaryTerm[], generated = true): Glossary => ({
  terms, invalidTerms: [], extra: {}, ...(generated ? { generated: { heuristics: 1, contentHash: "h" } } : {}),
});

const AUTO = entry("auto-000000000001", "Voronoi diagram", { origin: "auto", kind: "term", confidence: 0.8, anchor: { page: 2, quote: "A Voronoi diagram is" } });
const AI = entry("auto-000000000002", "Delaunay", { origin: "ai", kind: "term", anchor: { page: 3, quote: "Delaunay triangulation" } });
const HIDDEN = entry("auto-000000000003", "Hidden thing", { origin: "auto", hidden: true });
const USER = entry("u0000001", "My term", { origin: "user" });

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) { await new Promise<void>((resolve) => { setTimeout(resolve, 0); }); }
};

/** A host whose glossary port runs over an in-memory glossary.json; `file` is the file's text, undefined while the paper has none. */
function setupGlossaryHost(options: { seed?: Glossary; withRefine?: boolean; withSummarize?: boolean; generateResult?: string } = {}) {
  const base = setupHost();
  const state: { file: string | undefined } = { file: options.seed ? serializeGlossaryFile(options.seed) : undefined };
  const store = createGlossaryFileStore<string>(
    { readText: async () => state.file, writeText: async (_path, text) => { state.file = text; } },
    async () => "glossary.json",
    (id) => `no file for ${id}`,
  );
  const generate = jest.fn(async (_paperId: string, _force: boolean): Promise<string> => {
    const result = options.generateResult ?? "written";
    if (result === "written") { await store.update("p1", () => glossaryOf([AUTO, HIDDEN])); }
    return result;
  });
  const refine = jest.fn(async (_paperId: string) => ({ ok: true }));
  const summarize = jest.fn(async (term: string) => ({ definition: `A summary of ${term}`, by: "ai" }));
  const glossary = {
    read: (paperId: string) => store.read(paperId),
    update: (paperId: string, change: (g: Glossary) => Glossary) => store.update(paperId, change),
    generate,
    ...(options.withRefine ? { refine } : {}),
    ...(options.withSummarize ? { summarize } : {}),
  };
  Object.assign(base.ports, { glossary });
  const posts = (): GlossaryPost[] => base.posted.filter((m): m is GlossaryPost => m.type === "glossary");
  const stored = (): Glossary => parseGlossaryFile(state.file).glossary;
  const find = (id: string): GlossaryTerm | undefined => stored().terms.find((t) => t.id === id);
  return { ...base, glossary, generate, refine, summarize, posts, stored, find, state };
}

const ready = async (host: { handle(raw: unknown): Promise<void> }): Promise<void> => {
  await host.handle({ command: "ready", totalPages: 9 });
  await flush();
};

describe("reader glossary messages", () => {
  describe("5.1a the glossary after ready", () => {
    it("5.1a posts the glossary after ready without the hidden entries", async () => {
      const { host, posts, generate } = setupGlossaryHost({ seed: glossaryOf([AUTO, HIDDEN, USER]) });
      await ready(host);
      expect(posts()).toHaveLength(1);
      expect(posts()[0]!.terms.map((t) => t.id)).toEqual([AUTO.id, USER.id]);
      expect(typeof posts()[0]!.aiAvailable).toBe("boolean");
      expect(generate).not.toHaveBeenCalled();
    });

    it("5.1a posts the glossary again on every later ready", async () => {
      const { host, posts, generate } = setupGlossaryHost({ seed: glossaryOf([AUTO]) });
      await ready(host);
      await ready(host);
      expect(posts()).toHaveLength(2);
      expect(generate).not.toHaveBeenCalled();
    });

    it("5.1a posts the read-only reason of a glossary file that must not be written", async () => {
      const { host, posts, state } = setupGlossaryHost({ generateResult: "failed" });
      state.file = JSON.stringify({ version: 999, terms: [] });
      await ready(host);
      expect(posts().length).toBeGreaterThan(0);
      expect(typeof posts()[0]!.readOnlyReason).toBe("string");
    });

    it("5.1a generates once on the first ready of a paper with no glossary file and posts a second time", async () => {
      const { host, posts, generate } = setupGlossaryHost();
      await ready(host);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledWith("p1", false);
      expect(posts()).toHaveLength(2);
      expect(posts()[0]!.terms).toEqual([]);
      expect(posts()[1]!.terms.map((t) => t.id)).toEqual([AUTO.id]);
    });

    it("5.1a does not generate again on a later ready", async () => {
      const { host, posts, generate } = setupGlossaryHost();
      await ready(host);
      await ready(host);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(posts()).toHaveLength(3);
    });

    it("5.1a posts no second time when generation writes nothing", async () => {
      const { host, posts, generate } = setupGlossaryHost({ generateResult: "failed" });
      await ready(host);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(posts()).toHaveLength(1);
    });

    it("5.1a posts nothing and does not fail without a glossary port", async () => {
      const { host, ports, posted } = setupHost();
      await host.handle({ command: "ready", totalPages: 9 });
      await flush();
      expect(posted.filter((m) => m.type === "glossary")).toEqual([]);
      expect(ports.notify).not.toHaveBeenCalled();
    });
  });

  describe("5.1b glossary commands", () => {
    it("5.1b glossaryEdit on an auto entry writes the new text and edited true", async () => {
      const { host, find } = setupGlossaryHost({ seed: glossaryOf([AUTO, USER]) });
      await host.handle({ command: "glossaryEdit", termId: AUTO.id, term: "Voronoi cell", definition: "Region closest to a site", symbol: "V" });
      expect(find(AUTO.id)).toMatchObject({ term: "Voronoi cell", definition: "Region closest to a site", symbol: "V", edited: true, origin: "auto" });
      expect(find(USER.id)).toMatchObject({ term: "My term", definition: "My term definition" });
    });

    it("5.1b glossaryEdit on an ai entry writes edited true", async () => {
      const { host, find } = setupGlossaryHost({ seed: glossaryOf([AI]) });
      await host.handle({ command: "glossaryEdit", termId: AI.id, term: "Delaunay", definition: "Better definition" });
      expect(find(AI.id)).toMatchObject({ definition: "Better definition", edited: true });
    });

    it("5.1b glossaryEdit on a user entry changes its text without marking it edited", async () => {
      const { host, find } = setupGlossaryHost({ seed: glossaryOf([USER]) });
      await host.handle({ command: "glossaryEdit", termId: USER.id, term: "My term", definition: "New words" });
      expect(find(USER.id)?.definition).toBe("New words");
      expect(find(USER.id)?.edited).toBeUndefined();
    });

    it("5.1b glossaryHide on an auto entry keeps a hidden stub", async () => {
      const { host, find, stored } = setupGlossaryHost({ seed: glossaryOf([AUTO, USER]) });
      await host.handle({ command: "glossaryHide", termId: AUTO.id });
      expect(find(AUTO.id)?.hidden).toBe(true);
      expect(stored().terms).toHaveLength(2);
    });

    it("5.1b glossaryHide on an ai entry keeps a hidden stub", async () => {
      const { host, find } = setupGlossaryHost({ seed: glossaryOf([AI]) });
      await host.handle({ command: "glossaryHide", termId: AI.id });
      expect(find(AI.id)?.hidden).toBe(true);
    });

    it("5.1b glossaryHide on a user entry removes it", async () => {
      const { host, find, stored } = setupGlossaryHost({ seed: glossaryOf([AUTO, USER]) });
      await host.handle({ command: "glossaryHide", termId: USER.id });
      expect(find(USER.id)).toBeUndefined();
      expect(stored().terms.map((t) => t.id)).toEqual([AUTO.id]);
    });

    it("5.1b glossaryAdd writes a user entry with its anchor", async () => {
      const { host, stored } = setupGlossaryHost({ seed: glossaryOf([AUTO]) });
      await host.handle({ command: "glossaryAdd", term: "Site", definition: "A point of the input", symbol: "p_i", kind: "symbol", page: 4, quote: "each site p_i" });
      const added = stored().terms.find((t) => t.id !== AUTO.id)!;
      expect(added).toMatchObject({ term: "Site", definition: "A point of the input", symbol: "p_i", kind: "symbol", anchor: { page: 4, quote: "each site p_i" } });
      expect(added.origin ?? "user").toBe("user");
      expect(added.id).not.toBe(AUTO.id);
      expect(added.id.length).toBeGreaterThan(0);
      expect(stored().terms).toHaveLength(2);
    });

    it("5.1b glossaryAdd without a page or quote writes a user entry with no anchor", async () => {
      const { host, stored } = setupGlossaryHost({ seed: glossaryOf([]) });
      await host.handle({ command: "glossaryAdd", term: "Bare", definition: "No place" });
      const added = stored().terms[0]!;
      expect(added.term).toBe("Bare");
      expect(added.origin ?? "user").toBe("user");
      expect(added.anchor?.page).toBeUndefined();
      expect(added.anchor?.quote).toBeUndefined();
    });

    it("5.1b two added entries get different ids", async () => {
      const { host, stored } = setupGlossaryHost({ seed: glossaryOf([]) });
      await host.handle({ command: "glossaryAdd", term: "One", definition: "1" });
      await host.handle({ command: "glossaryAdd", term: "Two", definition: "2" });
      const ids = stored().terms.map((t) => t.id);
      expect(new Set(ids).size).toBe(2);
    });

    it("5.1b glossaryRegenerate forces a generate", async () => {
      const { host, generate } = setupGlossaryHost({ seed: glossaryOf([USER]) });
      await host.handle({ command: "glossaryRegenerate" });
      await flush();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledWith("p1", true);
    });

    it("5.1b glossaryRefine runs the port's refine for the paper", async () => {
      const { host, refine } = setupGlossaryHost({ seed: glossaryOf([USER]), withRefine: true });
      await host.handle({ command: "glossaryRefine" });
      await flush();
      expect(refine).toHaveBeenCalledTimes(1);
      expect(refine).toHaveBeenCalledWith("p1");
    });

    it("5.1b glossarySummarize answers a glossarySummary with the port's definition and source", async () => {
      const { host, posted, summarize } = setupGlossaryHost({ seed: glossaryOf([USER]), withSummarize: true });
      await host.handle({ command: "glossarySummarize", term: "Voronoi diagram" });
      await flush();
      expect(summarize).toHaveBeenCalledWith("Voronoi diagram");
      const summaries = posted.filter((m): m is SummaryPost => m.type === "glossarySummary");
      expect(summaries).toEqual([{ type: "glossarySummary", term: "Voronoi diagram", definition: "A summary of Voronoi diagram", by: "ai" }]);
    });

    it("5.1b a glossary command without a glossary port writes nothing and does not throw", async () => {
      const { host, posted } = setupHost();
      await expect(host.handle({ command: "glossaryAdd", term: "x", definition: "y" })).resolves.toBeUndefined();
      expect(posted.filter((m) => m.type === "glossary")).toEqual([]);
    });
  });

  describe("5.1c guards", () => {
    const valid = {
      glossaryAdd: { command: "glossaryAdd", term: "Site", definition: "A point", symbol: "p", kind: "symbol", page: 2, quote: "q" },
      glossaryEdit: { command: "glossaryEdit", termId: "u1", term: "Site", definition: "A point", symbol: "p" },
      glossaryHide: { command: "glossaryHide", termId: "u1" },
      glossaryRegenerate: { command: "glossaryRegenerate" },
      glossaryRefine: { command: "glossaryRefine" },
      glossarySummarize: { command: "glossarySummarize", term: "Site" },
    };

    it("5.1c accepts a well-formed sample of every glossary command", () => {
      for (const message of Object.values(valid)) { expect(isWebviewMessage(message)).toBe(true); }
    });

    it("5.1c accepts glossaryAdd and glossaryEdit without the optional fields", () => {
      expect(isWebviewMessage({ command: "glossaryAdd", term: "Site", definition: "" })).toBe(true);
      expect(isWebviewMessage({ command: "glossaryEdit", termId: "u1", term: "Site", definition: "" })).toBe(true);
    });

    it("5.1c rejects glossaryAdd with a missing term or definition", () => {
      expect(isWebviewMessage({ command: "glossaryAdd", definition: "d" })).toBe(false);
      expect(isWebviewMessage({ command: "glossaryAdd", term: "t" })).toBe(false);
      expect(isWebviewMessage({ command: "glossaryAdd", term: 3, definition: "d" })).toBe(false);
      expect(isWebviewMessage({ command: "glossaryAdd", term: "t", definition: null })).toBe(false);
    });

    it("5.1c rejects glossaryEdit with a missing termId, term or definition", () => {
      expect(isWebviewMessage({ command: "glossaryEdit", term: "t", definition: "d" })).toBe(false);
      expect(isWebviewMessage({ command: "glossaryEdit", termId: "", term: "t", definition: "d" })).toBe(false);
      expect(isWebviewMessage({ command: "glossaryEdit", termId: "u1", definition: "d" })).toBe(false);
      expect(isWebviewMessage({ command: "glossaryEdit", termId: "u1", term: "t" })).toBe(false);
    });

    it("5.1c rejects glossaryHide with a missing termId and glossarySummarize with a missing term", () => {
      expect(isWebviewMessage({ command: "glossaryHide" })).toBe(false);
      expect(isWebviewMessage({ command: "glossaryHide", termId: 7 })).toBe(false);
      expect(isWebviewMessage({ command: "glossarySummarize" })).toBe(false);
      expect(isWebviewMessage({ command: "glossarySummarize", term: 7 })).toBe(false);
    });

    it("5.1c caps the term at 200 characters", () => {
      expect(isWebviewMessage({ command: "glossaryAdd", term: "t".repeat(200), definition: "d" })).toBe(true);
      expect(isWebviewMessage({ command: "glossaryAdd", term: "t".repeat(201), definition: "d" })).toBe(false);
      expect(isWebviewMessage({ command: "glossaryEdit", termId: "u1", term: "t".repeat(201), definition: "d" })).toBe(false);
      expect(isWebviewMessage({ command: "glossarySummarize", term: "t".repeat(201) })).toBe(false);
    });

    it("5.1c caps the definition at 2000 characters", () => {
      expect(isWebviewMessage({ command: "glossaryAdd", term: "t", definition: "d".repeat(2000) })).toBe(true);
      expect(isWebviewMessage({ command: "glossaryAdd", term: "t", definition: "d".repeat(2001) })).toBe(false);
      expect(isWebviewMessage({ command: "glossaryEdit", termId: "u1", term: "t", definition: "d".repeat(2001) })).toBe(false);
    });

    it("5.1c caps the quote at 500 characters", () => {
      expect(isWebviewMessage({ command: "glossaryAdd", term: "t", definition: "d", quote: "q".repeat(500) })).toBe(true);
      expect(isWebviewMessage({ command: "glossaryAdd", term: "t", definition: "d", quote: "q".repeat(501) })).toBe(false);
    });

    it("5.1c a host drops an over-long glossaryAdd without writing", async () => {
      const { host, ports, glossary, stored } = setupGlossaryHost({ seed: glossaryOf([AUTO]) });
      const update = jest.spyOn(glossary, "update");
      await host.handle({ command: "glossaryAdd", term: "t".repeat(201), definition: "d" });
      expect(update).not.toHaveBeenCalled();
      expect(stored().terms).toHaveLength(1);
      expect(ports.logger.log).toHaveBeenCalled();
    });
  });

  describe("5.1d the glossary sidebar tab", () => {
    const reading = { page: 3, scaleValue: "page-width", updatedAt: "2026-02-03T10:00:00.000Z" };

    it("5.1d normalizeReadingPosition keeps the glossary tab", () => {
      const out = normalizeReadingPosition({ ...reading, sidebar: { open: true, tab: "glossary", width: 300 } });
      expect(out?.sidebar).toEqual({ open: true, tab: "glossary", width: 300 });
    });

    it("5.1d an unknown tab still drops the sidebar state, which is what an older app does with glossary", () => {
      const out = normalizeReadingPosition({ ...reading, sidebar: { open: true, tab: "glossary-v2" } });
      expect(out?.sidebar).toBeUndefined();
    });

    it("5.1d the glossary tab round-trips in the sidecar", async () => {
      const files: Record<string, string> = {};
      const port: SidecarPort = { read: async (id) => files[id] ?? null, write: async (id, text) => { files[id] = text; } };
      const store = new PaperSidecarStore(port, { now: () => "2026-10-07T00:00:00.000Z", newId: () => "a1" });
      const withTab = { ...reading, sidebar: { open: true, tab: "glossary" as const, width: 280 } };
      await store.setReadingState("p", withTab);
      expect(JSON.parse(files["p"]!).reading.sidebar.tab).toBe("glossary");
      expect((await store.load("p")).reading).toEqual(withTab);
      expect(await store.getReadingState("p")).toEqual(withTab);
    });
  });
});
