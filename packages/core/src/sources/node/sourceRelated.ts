/** sources_related: other versions of a source, terms it shares with other sources and citations between them, each with what it is based on. */
// CONTRACT: documents/contracts/sources-mcp.md#sources_related
import * as path from "node:path";
import { conceptKey, type GlossaryTerm } from "../../glossary/index.js";
import { isRecord, isString, isStringArray } from "../../guards/index.js";
import { parseJsonObject } from "../../json/index.js";
import { createDeviceLocalLayout, readOptionalFile } from "../../library/node/index.js";
import type { PaperRecord } from "../../model/index.js";
import { deriveSourceKind } from "../kind.js";
import { listOtherVersions } from "../versions.js";
import { processEnvOf } from "./env.js";
import type { SourceReader } from "./sourceReader.js";
import { UNTRUSTED_NOTICE, clip } from "./toolPages.js";

type Fields = Record<string, unknown>;

const LIST_LIMIT = 50;
const DEFINITION_CHARS = 300;

const handle = (record: PaperRecord): Fields => ({ id: record.id, kind: deriveSourceKind(record), title: clip(record.title, 200), ...(record.year ? { year: record.year } : {}) });

const bounded = <T>(items: readonly T[]): { total: number; items: T[] } => ({ total: items.length, items: items.slice(0, LIST_LIMIT) });

// ---- versions ----

function relateVersions(records: readonly PaperRecord[], record: PaperRecord): Fields {
  const versions = listOtherVersions(records, record).map((other) => ({
    ...handle(other), ...(other.source?.kind === "repo" ? { commit: other.source.commit, ...(other.source.tag ? { tag: other.source.tag } : {}) } : {}),
  }));
  return { basedOn: "the same repository address at another commit", ...bounded(versions) };
}

// ---- glossaries ----

const symbolKey = (term: GlossaryTerm): string | undefined => term.symbol?.replace(/[\s$]+/g, "") || undefined;

const describeTerm = (id: string, { term, symbol, definition, origin }: GlossaryTerm): Fields => ({
  id, term: clip(term, 120), ...(symbol ? { symbol: clip(symbol, 120) } : {}), definition: clip(definition, DEFINITION_CHARS) || "(none written)", writtenBy: origin ?? "user",
});

const squash = (text: string): string => text.toLowerCase().replace(/\s+/g, " ").trim();

async function relateTerms(reader: SourceReader, records: readonly PaperRecord[], record: PaperRecord): Promise<Fields> {
  const own = await reader.glossaryTerms(record);
  const shared: Fields[] = [];
  for (const other of own.length > 0 ? records : []) {
    if (other.id === record.id) { continue; }
    const theirs = await reader.glossaryTerms(other);
    for (const here of own) {
      for (const there of theirs) {
        const sameTerm = conceptKey(here) === conceptKey(there);
        const sameSymbol = symbolKey(here) !== undefined && symbolKey(here) === symbolKey(there);
        if (!sameTerm && !sameSymbol) { continue; }
        shared.push({
          same: sameTerm && sameSymbol ? "term and symbol" : sameTerm ? "term" : "symbol",
          sameDefinitionText: squash(here.definition) === squash(there.definition), here: describeTerm(record.id, here), there: describeTerm(other.id, there),
        });
      }
    }
  }
  return {
    basedOn: "the same term or symbol in the glossaries of both sources. The same name can have another meaning: compare the two definitions.", ...bounded(shared),
  };
}

// ---- citations ----

interface CachedWork { workId: string; references: ReadonlySet<string>; fetchedAt: string }

/** The OpenAlex record of an item, as the citation map left it on this computer. */
async function readCachedWork(folder: string, id: string): Promise<CachedWork | undefined> {
  const entry = parseJsonObject(await readOptionalFile(path.join(folder, "papers", `${id}.json`)) ?? "");
  const work = entry?.["work"];
  if (!isRecord(work) || !isString(work["workId"]) || !isStringArray(work["references"])) { return undefined; }
  return { workId: work["workId"], references: new Set(work["references"]), fetchedAt: isString(entry?.["fetchedAt"]) ? entry["fetchedAt"] : "an unknown date" };
}

async function relateCitations(reader: SourceReader, records: readonly PaperRecord[], record: PaperRecord): Promise<Fields> {
  const folder = createDeviceLocalLayout(reader.env.libraryRoot, processEnvOf(reader.env)).openAlexCacheDir;
  const own = await readCachedWork(folder, record.id);
  if (!own) {
    return { available: false, note: "This computer holds no citation data for this source. It comes from the citation map of the library, for items with a DOI; that does not mean there are no citations." };
  }
  const cites: Fields[] = [];
  const citedBy: Fields[] = [];
  for (const other of records) {
    const work = other.id === record.id ? undefined : await readCachedWork(folder, other.id);
    if (work && own.references.has(work.workId)) { cites.push(handle(other)); }
    if (work?.references.has(own.workId)) { citedBy.push(handle(other)); }
  }
  return { available: true, basedOn: `the reference lists of OpenAlex kept on this computer, fetched ${own.fetchedAt}. Only sources in the library are compared, and lists can be incomplete.`, cites: bounded(cites), citedBy: bounded(citedBy) };
}

export async function relateSource(reader: SourceReader, record: PaperRecord): Promise<Fields> {
  const records = await reader.records();
  return {
    ...handle(record), notice: UNTRUSTED_NOTICE, versions: relateVersions(records, record), glossary: await relateTerms(reader, records, record), citations: await relateCitations(reader, records, record),
  };
}
