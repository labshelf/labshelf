// Reads and writes glossary.json, the one tolerant shape of paper, project and Space glossaries: unknown keys and wrong-typed new fields go back out unchanged.
// CONTRACT: documents/contracts/spaces.md#layout
import { isNonEmptyString, isOptional, isRecord, isString, isStringArray } from "../guards/index.js";
import {
  deriveTopLevelReadOnlyReason, deriveUnknownFields, isPage, readEntries, withUnknownFields,
} from "../spaces/parseSpaceFile.js";
import { SPACE_FORMAT_VERSION, type UnknownFields } from "../spaces/space.js";
import {
  type Glossary, type GlossaryAnchor, type GlossaryGenerated, type GlossaryReadResult, type GlossarySource, type GlossaryTerm,
  GLOSSARY_KINDS, GLOSSARY_ORIGINS, GLOSSARY_OVERRIDABLE,
} from "./entry.js";

const EMPTY: Glossary = { terms: [], invalidTerms: [], extra: {} };
const GLOSSARY_KEYS = ["version", "terms", "generated"];
const TERM_KEYS = ["id", "term", "symbol", "kind", "definition", "aliases", "origin", "confidence", "anchor", "source", "overridden", "hidden", "edited"];
const SOURCE_KEYS = ["paperId", "page", "termId"];
const ANCHOR_KEYS = ["page", "quote"];
const GENERATED_KEYS = ["heuristics", "contentHash", "ai"];
const GENERATED_AI_KEYS = ["provider", "model", "at"];

const oneOf = <T extends string>(values: readonly T[]) => (value: unknown): value is T => (values as readonly unknown[]).includes(value);
const isTrue = (value: unknown): value is true => value === true;
const isConfidence = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1;
const isOverriddenList = (value: unknown): value is GlossaryTerm["overridden"] =>
  Array.isArray(value) && value.every(oneOf(GLOSSARY_OVERRIDABLE));
/** A record holding only `keys`; any other key makes the whole value unread, so it goes back out as written. */
const hasOnlyKeys = (raw: Record<string, unknown>, keys: readonly string[]) => Object.keys(raw).every((key) => keys.includes(key));

const isAnchor = (value: unknown): value is GlossaryAnchor =>
  isRecord(value) && hasOnlyKeys(value, ANCHOR_KEYS) && isOptional(value["page"], isPage) && isOptional(value["quote"], isString);

const isGeneratedAi = (value: unknown): value is GlossaryGenerated["ai"] =>
  isRecord(value) && hasOnlyKeys(value, GENERATED_AI_KEYS) && GENERATED_AI_KEYS.every((key) => isString(value[key]));

const isGenerated = (value: unknown): value is GlossaryGenerated =>
  isRecord(value) && hasOnlyKeys(value, GENERATED_KEYS) && Number.isFinite(value["heuristics"])
  && isOptional(value["contentHash"], isString) && isOptional(value["ai"], isGeneratedAi);

/** The new optional term fields: a wrong type leaves the term readable and the value in extra. */
const OPTIONAL_TERM_FIELDS: Readonly<Record<string, (value: unknown) => boolean>> = {
  kind: oneOf(GLOSSARY_KINDS), aliases: isStringArray, origin: oneOf(GLOSSARY_ORIGINS), confidence: isConfidence,
  anchor: isAnchor, overridden: isOverriddenList, hidden: isTrue, edited: isTrue,
};

/** Known keys whose value was unread stay in extra; `known` lists them so the caller can write them back in place. */
function splitFields(raw: Record<string, unknown>, keys: readonly string[], checks: Readonly<Record<string, (value: unknown) => boolean>>) {
  const valid: Record<string, unknown> = {};
  const unread: string[] = [];
  for (const [key, check] of Object.entries(checks)) {
    const value = raw[key];
    if (value === undefined) { continue; }
    if (check(value)) { valid[key] = value; } else { unread.push(key); }
  }
  return { valid, extra: deriveUnknownFields(raw, keys.filter((key) => !unread.includes(key))) };
}

function parseSource(raw: unknown): GlossarySource | undefined {
  if (!isRecord(raw) || !isNonEmptyString(raw["paperId"]) || !isOptional(raw["page"], isPage)) { return undefined; }
  const page = raw["page"] as number | undefined;
  const { valid, extra } = splitFields(raw, SOURCE_KEYS, { termId: isNonEmptyString });
  return { paperId: raw["paperId"], ...(page === undefined ? {} : { page }), ...valid, extra };
}

function parseTerm(raw: unknown): GlossaryTerm | string {
  if (!isRecord(raw) || !isNonEmptyString(raw["id"])) { return "missing id"; }
  const { id, term, symbol, definition } = raw;
  if (!isString(term) || !isString(definition) || !isOptional(symbol, isString)) { return "term, definition or symbol is not text"; }
  const source = raw["source"] === undefined ? undefined : parseSource(raw["source"]);
  if (raw["source"] !== undefined && source === undefined) { return "source needs a paperId and an optional page number"; }
  const { valid, extra } = splitFields(raw, TERM_KEYS, OPTIONAL_TERM_FIELDS);
  return {
    id, term, ...(symbol === undefined ? {} : { symbol: symbol as string }), definition,
    ...valid, ...(source === undefined ? {} : { source }), extra,
  };
}

/** `text` is undefined when the file does not exist, which is an empty glossary. */
export function parseGlossaryFile(text: string | undefined): GlossaryReadResult {
  if (text === undefined) { return { glossary: EMPTY, warnings: [] }; }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { glossary: EMPTY, warnings: [], readOnlyReason: `glossary.json is not valid JSON (${(error as Error).message}); fix it to edit the glossary.` };
  }
  if (!isRecord(raw)) { return { glossary: EMPTY, warnings: [], readOnlyReason: "glossary.json is not a JSON object; fix it to edit the glossary." }; }
  const warnings: string[] = [];
  const terms = readEntries(raw["terms"], "terms", parseTerm, warnings);
  const { valid, extra } = splitFields(raw, GLOSSARY_KEYS, { generated: isGenerated });
  const glossary: Glossary = { terms: terms.valid, invalidTerms: terms.raw, ...valid, extra };
  const readOnlyReason = deriveTopLevelReadOnlyReason(raw, "glossary.json");
  return { glossary, warnings, ...(readOnlyReason === undefined ? {} : { readOnlyReason }) };
}

/** A known key that was unread sits in extra; write it back at its known place, since a known key hides the extra one of the same name. */
const kept = (value: unknown, extra: UnknownFields, key: string): unknown => value ?? (Object.hasOwn(extra, key) ? extra[key] : undefined);

const sourceJson = (source: GlossarySource) =>
  withUnknownFields({ paperId: source.paperId, page: source.page, termId: kept(source.termId, source.extra, "termId") }, source.extra);

const termJson = (term: GlossaryTerm) => {
  const { extra } = term;
  return withUnknownFields({
    id: term.id, term: term.term, symbol: term.symbol, kind: kept(term.kind, extra, "kind"), definition: term.definition,
    aliases: kept(term.aliases, extra, "aliases"), origin: kept(term.origin, extra, "origin"),
    confidence: kept(term.confidence, extra, "confidence"), anchor: kept(term.anchor, extra, "anchor"),
    source: term.source === undefined ? undefined : sourceJson(term.source),
    overridden: kept(term.overridden, extra, "overridden"), hidden: kept(term.hidden, extra, "hidden"), edited: kept(term.edited, extra, "edited"),
  }, extra);
};

export function serializeGlossaryFile(glossary: Glossary): string {
  const doc = withUnknownFields({
    version: SPACE_FORMAT_VERSION,
    terms: [...glossary.terms.map(termJson), ...glossary.invalidTerms],
    generated: kept(glossary.generated, glossary.extra, "generated"),
  }, glossary.extra);
  return `${JSON.stringify(doc, null, 2)}\n`;
}
