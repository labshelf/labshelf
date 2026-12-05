/** Loads a paper's source facts: the cached JSON when fresh, else the arXiv e-print (cached raw by the e-print cache) parsed once. Failures are silent and remembered for a day. */
import { arxivIdOfRecord } from "../import/identifiers/arxiv.js";
import { loadEprint, type EprintCache } from "../equations/arxivSource.js";
import type { PaperRecord } from "../model/index.js";
import type { FetchLike, ILogger } from "../ports/index.js";
import { parsePaperSource } from "./parse.js";
import type { PaperSourceFacts } from "./types.js";

const MODULE = "paperSource/load";

/** Bumped when the parser's output changes, so cached facts of an older parser are parsed again (from the cached e-print, without a download). 2: facts carry `glossary`. */
export const SOURCE_FACTS_VERSION = 2;
/** How long a paper without readable source (or a failed download) is not tried again. */
export const SOURCE_FACTS_RETRY_MS = 24 * 60 * 60 * 1000;
/** The file suffix of cached facts beside the cached e-prints. */
export const SOURCE_FACTS_SUFFIX = ".facts.json";

type CachedFacts = { v: number; kind: "facts"; facts: PaperSourceFacts } | { v: number; kind: "none"; at: number; why: string };

/** Gives the reader the source facts of a paper; resolves undefined when the paper has none (no arXiv id, no source, a failure). Never rejects. */
export interface PaperSourceFactsPort {
  factsOf(record: Pick<PaperRecord, "doi" | "url">, signal?: AbortSignal): Promise<PaperSourceFacts | undefined>;
}

export interface PaperSourceFactsDeps {
  fetch: FetchLike;
  /** The raw e-prints, shared with the equation source and From paper…. */
  eprints: EprintCache;
  /** The facts JSON (UTF-8 bytes) per arXiv id; hosts keep it beside the e-prints with SOURCE_FACTS_SUFFIX. */
  facts: EprintCache;
  logger: ILogger;
  now?: () => number;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** The arXiv id of a record with the version its URL names (`2612.02522v1`), else the bare id; undefined for a non-arXiv paper. */
export function arxivSourceIdOf(record: Pick<PaperRecord, "doi" | "url">): string | undefined {
  const id = arxivIdOfRecord(record);
  if (id === undefined) { return undefined; }
  const version = record.url ? new RegExp(`${escapeRegExp(id)}(v\\d+)`, "i").exec(record.url)?.[1] : undefined;
  return version ? `${id}${version.toLowerCase()}` : id;
}

const isEmpty = (facts: PaperSourceFacts): boolean =>
  facts.sections.length + facts.bibliography.length + facts.anchors.length + facts.labels.length === 0 && facts.abstract === undefined
  && (facts.glossary === undefined || facts.glossary.entries.length + facts.glossary.macros.length === 0);

function readCached(bytes: Uint8Array | undefined): CachedFacts | undefined {
  if (bytes === undefined) { return undefined; }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as CachedFacts;
    return parsed && typeof parsed === "object" && parsed.v === SOURCE_FACTS_VERSION ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Writes the cached facts; a failed write is logged, never thrown. */
async function writeCached(deps: PaperSourceFactsDeps, arxivId: string, value: CachedFacts): Promise<void> {
  try { await deps.facts.write(arxivId, new TextEncoder().encode(JSON.stringify(value))); } catch (err) {
    void deps.logger.log("WARN", MODULE, "Could not cache paper source facts", { arxivId, error: String(err) });
  }
}

/** @returns the port the reader host asks for a paper's source facts; one load per arXiv id at a time. */
export function createPaperSourceFacts(deps: PaperSourceFactsDeps): PaperSourceFactsPort {
  const now = deps.now ?? Date.now;
  const pending = new Map<string, Promise<PaperSourceFacts | undefined>>();

  const write = (arxivId: string, value: CachedFacts): Promise<void> => writeCached(deps, arxivId, value);

  async function load(arxivId: string, signal?: AbortSignal): Promise<PaperSourceFacts | undefined> {
    const cached = readCached(await deps.facts.read(arxivId).catch(() => undefined));
    if (cached?.kind === "facts") { return cached.facts; }
    if (cached?.kind === "none" && now() - cached.at < SOURCE_FACTS_RETRY_MS) { return undefined; }
    try {
      const eprint = await loadEprint(arxivId, { fetch: deps.fetch, cache: deps.eprints, logger: deps.logger, unpack: { bib: true } }, signal);
      if (eprint.kind === "none") {
        await write(arxivId, { v: SOURCE_FACTS_VERSION, kind: "none", at: now(), why: eprint.why });
        return undefined;
      }
      const facts = parsePaperSource(eprint.files);
      if (isEmpty(facts)) {
        await write(arxivId, { v: SOURCE_FACTS_VERSION, kind: "none", at: now(), why: "empty" });
        return undefined;
      }
      await write(arxivId, { v: SOURCE_FACTS_VERSION, kind: "facts", facts });
      void deps.logger.log("INFO", MODULE, "Read paper source facts", {
        arxivId, sections: facts.sections.length, bibliography: facts.bibliography.length, anchors: facts.anchors.length, labels: facts.labels.length,
      });
      return facts;
    } catch (err) {
      // An aborted load is not a verdict on the paper: nothing is remembered.
      if (signal?.aborted) { return undefined; }
      void deps.logger.log("INFO", MODULE, "No paper source facts", { arxivId, error: String(err) });
      await write(arxivId, { v: SOURCE_FACTS_VERSION, kind: "none", at: now(), why: "failed" });
      return undefined;
    }
  }

  return {
    async factsOf(record, signal) {
      const arxivId = arxivSourceIdOf(record);
      if (arxivId === undefined) { return undefined; }
      const known = pending.get(arxivId);
      if (known) { return known; }
      const loading = load(arxivId, signal).catch(() => undefined).finally(() => { pending.delete(arxivId); });
      pending.set(arxivId, loading);
      return loading;
    },
  };
}
