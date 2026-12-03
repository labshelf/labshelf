/** Contract of loading a paper's source facts: arXiv id with version, cached facts, negative cache for a day, and delivery to the reader after `ready`. */
import { gzipSync } from "node:zlib";
import type { EprintCache } from "../../src/equations/arxivSource.js";
import { arxivSourceIdOf, createPaperSourceFacts, SOURCE_FACTS_RETRY_MS, type PaperSourceFacts } from "../../src/paperSource/index.js";
import { ReaderHostController } from "../../src/reader/hostController.js";
import type { ReaderHostPorts } from "../../src/reader/hostPorts.js";
import type { HostToWebview } from "../../src/reader/protocol/index.js";
import { SourceFactsStore } from "../../src/reader/dom/sourceFacts.js";

const TEX = String.raw`\documentclass{article}\begin{document}\section{Intro}See \cite{a}.\end{document}`;
const logger = { log: async () => {}, error: async () => {} } as unknown as ReaderHostPorts["logger"];

function memoryCache(): EprintCache & { data: Map<string, Uint8Array> } {
  const data = new Map<string, Uint8Array>();
  return { data, read: async (id) => data.get(id), write: async (id, bytes) => { data.set(id, bytes); } };
}

function setup(respond: () => Response) {
  const urls: string[] = [];
  let time = 1_000;
  const eprints = memoryCache();
  const facts = memoryCache();
  const port = createPaperSourceFacts({
    fetch: async (url) => { urls.push(url); return respond(); }, eprints, facts, logger, now: () => time,
  });
  return { port, urls, eprints, facts, advance: (ms: number) => { time += ms; } };
}

const ok = (body: Uint8Array | string) => () => new Response(body);
const record = { url: "https://arxiv.org/abs/2612.02522v1" };

describe("arxivSourceIdOf", () => {
  it("keeps the version the URL names, else the bare id; undefined for other papers", () => {
    expect(arxivSourceIdOf(record)).toBe("2612.02522v1");
    expect(arxivSourceIdOf({ doi: "10.48550/arXiv.2612.02522" })).toBe("2612.02522");
    expect(arxivSourceIdOf({ url: "https://example.org/x" })).toBeUndefined();
  });
});

describe("createPaperSourceFacts", () => {
  it("downloads the e-print once, parses it with its .bib, and serves later calls from the facts cache", async () => {
    const { port, urls, facts } = setup(ok(gzipSync(Buffer.from(TEX))));
    const first = await port.factsOf(record);
    expect(urls).toEqual(["https://arxiv.org/e-print/2612.02522v1"]);
    expect(first?.sections).toEqual([{ title: "Intro", level: 1 }]);
    expect(first?.anchors[0]).toMatchObject({ kind: "cite", keys: ["a"], before: "Intro See" });
    expect(facts.data.has("2612.02522v1")).toBe(true);
    expect(await port.factsOf(record)).toEqual(first);
    expect(urls).toHaveLength(1);
  });

  it("remembers a paper without source (a PDF) or a failed download for a day, then tries again", async () => {
    let status = 500;
    const { port, urls, advance } = setup(() => new Response("x", { status }));
    expect(await port.factsOf(record)).toBeUndefined();
    expect(await port.factsOf(record)).toBeUndefined();
    expect(urls).toHaveLength(1);
    advance(SOURCE_FACTS_RETRY_MS + 1);
    status = 200;
    expect(await port.factsOf(record)).toBeUndefined();
    expect(urls).toHaveLength(2);
    const pdf = setup(ok("%PDF-1.5 ..."));
    expect(await pdf.port.factsOf(record)).toBeUndefined();
    expect(JSON.parse(new TextDecoder().decode(pdf.facts.data.get("2612.02522v1")))).toMatchObject({ kind: "none", why: "pdf" });
  });

  it("never fetches for a paper without an arXiv id", async () => {
    const { port, urls } = setup(ok(TEX));
    expect(await port.factsOf({ doi: "10.1000/x" })).toBeUndefined();
    expect(urls).toEqual([]);
  });
});

describe("source facts delivery", () => {
  const facts: PaperSourceFacts = { sections: [{ title: "Intro", level: 1 }], bibliography: [], anchors: [], labels: [] };

  it("posts `sourceFacts` after `ready`, once loaded, and again on a later `ready`", async () => {
    const posted: HostToWebview[] = [];
    let calls = 0;
    const controller = new ReaderHostController({
      paper: { id: "p1", url: record.url }, logger, post: (msg: HostToWebview) => posted.push(msg),
      sourceFacts: { factsOf: async () => { calls++; return facts; } },
    } as unknown as ReaderHostPorts);
    await controller.handle({ command: "ready", totalPages: 3 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await controller.handle({ command: "ready", totalPages: 3 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(posted.filter((msg) => msg.type === "sourceFacts")).toEqual([{ type: "sourceFacts", facts }, { type: "sourceFacts", facts }]);
    expect(calls).toBe(1);
  });

  it("the webview store keeps the facts and tells subscribers, also ones that subscribe later", () => {
    const store = new SourceFactsStore();
    const seen: PaperSourceFacts[] = [];
    const stop = store.subscribe((value) => seen.push(value));
    store.set(facts);
    store.subscribe((value) => seen.push(value));
    stop();
    store.set(facts);
    expect(store.current).toBe(facts);
    expect(seen).toHaveLength(3);
  });
});
