/** sources_search: which sources match, as handles an agent can pass on, and why each one did. */
// CONTRACT: documents/contracts/sources-mcp.md#sources_search
import { matchPaper, normalizeText, parseQuery, searchDoc, type Query, type SearchDoc } from "../../library/index.js";
import type { PaperRecord } from "../../model/index.js";
import { deriveSourceKind, type SourceKind } from "../kind.js";
import { joinNotes, readNotes } from "./sourceNotes.js";
import type { SourceReader } from "./sourceReader.js";
import { UNTRUSTED_NOTICE, clip, takePage } from "./toolPages.js";

export interface SearchRequest { query: string; kind?: SourceKind | undefined; limit: number; cursor?: string | undefined }

const DESCRIPTION_CHARS = 300;

/** The fields of a search document in the order they are named as the reason. */
const FIELDS: readonly (readonly [keyof SearchDoc, string])[] = [
  ["title", "the title"], ["authors", "the authors"], ["venue", "the venue"], ["keywords", "the keywords"], ["tags", "the user's tags"],
  ["summary", "the abstract"], ["note", "the user's notes"], ["citeKey", "the cite key"],
];

const FIELD_LABEL: Readonly<Partial<Record<string, string>>> = Object.fromEntries(FIELDS);

function explainTerm(term: string, record: PaperRecord, doc: SearchDoc): string {
  const places = FIELDS.filter(([field]) => { const value = doc[field]; return typeof value === "string" ? value.includes(term) : value.some((tag) => tag.includes(term)); }).map(([, label]) => label);
  if (normalizeText(record.description ?? "").includes(term)) { places.push("the description"); }
  return `"${clip(term, 60)}" is in ${places.join(", ") || "its id, year, DOI, publisher or address"}`;
}

/** Why the item matched: one sentence per word and per operator. */
function explainMatch(query: Query, record: PaperRecord, doc: SearchDoc): string[] {
  const reasons = [
    ...query.terms.map((term) => explainTerm(term, record, doc)),
    ...query.fields.map(({ field, value }) => `"${clip(value, 60)}" is in ${FIELD_LABEL[field] ?? field}`),
    ...query.tags.map((tag) => `has the tag "${clip(tag, 60)}"`),
    ...(query.kinds.length ? [`is a ${deriveSourceKind(record)}`] : []),
    ...(query.statuses.length ? [`reading status is ${record.status}`] : []),
    ...(query.yearMin !== undefined || query.yearMax !== undefined ? [`year is ${record.year}`] : []),
    ...query.has.map((what) => `has ${what}`), ...query.missing.map((what) => `has no ${what}`),
  ];
  return reasons.length > 0 ? reasons : ["the query has no conditions, so every source is listed"];
}

export async function searchSources(reader: SourceReader, { query: text, kind, limit, cursor }: SearchRequest): Promise<Record<string, unknown>> {
  const query = parseQuery(text);
  const matches: { record: PaperRecord; doc: SearchDoc; score: number }[] = [];
  for (const record of await reader.records()) {
    if (kind !== undefined && deriveSourceKind(record) !== kind) { continue; }
    const doc = searchDoc(record, { notesText: joinNotes(await readNotes(reader, record)) });
    const score = matchPaper(record, doc, query);
    if (score > 0) { matches.push({ record, doc, score }); }
  }
  matches.sort((a, b) => b.score - a.score || (b.record.year ?? 0) - (a.record.year ?? 0) || (a.record.id < b.record.id ? -1 : 1));
  const { items, total, nextCursor } = takePage(matches, cursor, limit);
  return {
    notice: UNTRUSTED_NOTICE, total,
    sources: items.map(({ record, doc }) => ({
      id: record.id, ...(record.citeKey === record.id ? {} : { citeKey: record.citeKey }), kind: deriveSourceKind(record), title: clip(record.title, 300),
      ...(record.year ? { year: record.year } : {}),
      ...(record.description ? { description: clip(record.description, DESCRIPTION_CHARS), descriptionBy: record.descriptionBy ?? "unknown" } : {}),
      why: explainMatch(query, record, doc),
    })),
    ...(nextCursor ? { nextCursor } : {}), ...(total === 0 ? { note: "Nothing matches. Every word must occur, so try fewer words, or leave out the kind." } : {}),
  };
}
