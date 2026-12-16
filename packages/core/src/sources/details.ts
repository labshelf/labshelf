/**
 * The kind-specific identity of a library item (`sourceIdentity` in metadata.yaml): its shape per kind, the strict parser that
 * rejects the whole block when one field is wrong, its on-disk form, and the one-line description rule.
 */
// CONTRACT: documents/contracts/library-format.md#metadatayaml
import { isBoolean, isCount, isIsoTimestamp, isNonBlankString, isNumber, isOptional, isRecord, isString, isStringArray } from "../guards/index.js";
import { checkRelativePath } from "../path/index.js";
import { parseUrl } from "../url/index.js";
import type { SourceKind } from "./kind.js";

export interface RepoSource {
  kind: "repo";
  /** The https URL the repo is cloned from, without credentials, query or fragment. */
  origin: string;
  /** The full commit hash, lower case: 40 (SHA-1) or 64 (SHA-256) hex digits. */
  commit: string;
  ref?: string;
  tag?: string;
  license?: string;
  toolchain?: string;
}

export interface DatasetFile {
  /** Relative to the item's folder, "/"-separated, never outside it. */
  path: string;
  bytes: number;
  sha256: string;
  columns?: string[];
  /** Whether the bytes are in the item's folder; false means only the manifest is. */
  stored: boolean;
}

export interface DatasetSource {
  kind: "dataset";
  files: DatasetFile[];
  origin?: string;
}

export interface WebSource {
  kind: "web";
  url: string;
  /** ISO timestamp. */
  capturedAt: string;
  sha256: string;
}

export interface TalkSource {
  kind: "talk";
  url?: string;
  durationSeconds?: number;
}

export interface TranscriptSource {
  kind: "transcript";
  tool?: string;
  model?: string;
  sha256: string;
}

export type SourceDetails = RepoSource | DatasetSource | WebSource | TalkSource | TranscriptSource;

// ---- field checks ----

type Fields = Record<string, unknown>;

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const SHA256 = /^[0-9a-f]{64}$/i;

const isSha256 = (value: unknown): value is string => isString(value) && SHA256.test(value);
const isCommit = (value: unknown): value is string => isString(value) && COMMIT.test(value);
const isDuration = (value: unknown): value is number => isNumber(value) && value >= 0;

// Credentials in a link would be copied into bib.bib and every export.
function isWebLink(value: unknown): value is string {
  const url = isString(value) ? parseUrl(value) : undefined;
  return url !== undefined && /^https?:$/.test(url.protocol) && url.username === "" && url.password === "";
}

function isRepoOrigin(value: unknown): value is string {
  if (!isWebLink(value)) { return false; }
  const url = new URL(value);
  return url.protocol === "https:" && url.search === "" && url.hash === "" && url.pathname !== "/";
}

/** The named optional fields that are set, or undefined when one of them fails `check`. */
function readOptional<K extends string, T>(raw: Fields, keys: readonly K[], check: (value: unknown) => value is T): Partial<Record<K, T>> | undefined {
  const out: Partial<Record<K, T>> = {};
  for (const key of keys) {
    const value = raw[key];
    if (!isOptional(value, check)) { return undefined; }
    if (value !== undefined) { out[key] = value as T; }
  }
  return out;
}

// ---- one parser per kind ----

function parseRepo(raw: Fields): RepoSource | undefined {
  const { origin, commit } = raw;
  const optional = readOptional(raw, ["ref", "tag", "license", "toolchain"], isNonBlankString);
  if (!isRepoOrigin(origin) || !isCommit(commit) || !optional) { return undefined; }
  return { kind: "repo", origin, commit: commit.toLowerCase(), ...optional };
}

function parseDatasetFile(raw: unknown): DatasetFile | undefined {
  if (!isRecord(raw)) { return undefined; }
  const { path, bytes, sha256, stored } = raw;
  const optional = readOptional(raw, ["columns"], isStringArray);
  if (!isString(path) || checkRelativePath(path) !== undefined || !isCount(bytes) || !isSha256(sha256) || !isBoolean(stored) || !optional) { return undefined; }
  return { path, bytes, sha256: sha256.toLowerCase(), ...optional, stored };
}

function parseDataset(raw: Fields): DatasetSource | undefined {
  const optional = readOptional(raw, ["origin"], isWebLink);
  if (!Array.isArray(raw["files"]) || !optional) { return undefined; }
  const files = raw["files"].map(parseDatasetFile);
  return files.every((file) => file !== undefined) ? { kind: "dataset", files, ...optional } : undefined;
}

function parseWeb(raw: Fields): WebSource | undefined {
  const { url, capturedAt, sha256 } = raw;
  if (!isWebLink(url) || !isIsoTimestamp(capturedAt) || !isSha256(sha256)) { return undefined; }
  return { kind: "web", url, capturedAt, sha256: sha256.toLowerCase() };
}

function parseTalk(raw: Fields): TalkSource | undefined {
  const url = readOptional(raw, ["url"], isWebLink);
  const duration = readOptional(raw, ["durationSeconds"], isDuration);
  return url && duration ? { kind: "talk", ...url, ...duration } : undefined;
}

function parseTranscript(raw: Fields): TranscriptSource | undefined {
  const optional = readOptional(raw, ["tool", "model"], isNonBlankString);
  if (!isSha256(raw["sha256"]) || !optional) { return undefined; }
  return { kind: "transcript", ...optional, sha256: raw["sha256"].toLowerCase() };
}

const PARSERS: Readonly<Partial<Record<SourceKind, (raw: Fields) => SourceDetails | undefined>>> = {
  repo: parseRepo, dataset: parseDataset, web: parseWeb, talk: parseTalk, transcript: parseTranscript,
};

/**
 * Validates a `sourceIdentity` block for an item of `kind`. Keys the kind does not define are left out of the result.
 * @returns the details, or undefined when the kind has none or any field is missing or invalid
 */
export function parseSourceDetails(kind: SourceKind, value: unknown): SourceDetails | undefined {
  return isRecord(value) ? PARSERS[kind]?.(value) : undefined;
}

/**
 * The mapping metadata.yaml holds: the details without `kind`, which is the item's own key.
 * @throws when the details are invalid or belong to another kind than the item
 */
export function serializeSourceDetails(kind: SourceKind, details: SourceDetails): Record<string, unknown> {
  const valid = details.kind === kind ? parseSourceDetails(kind, details) : undefined;
  if (!valid) { throw new Error(`The source details are not valid for an item of kind ${kind}`); }
  const { kind: _kind, ...fields } = valid;
  return fields;
}

const KNOWN_FIELDS: Readonly<Partial<Record<SourceKind, readonly string[]>>> = {
  repo: ["origin", "commit", "ref", "tag", "license", "toolchain"], dataset: ["files", "origin"], web: ["url", "capturedAt", "sha256"],
  talk: ["url", "durationSeconds"], transcript: ["tool", "model", "sha256"],
};
const FILE_FIELDS = ["path", "bytes", "sha256", "columns", "stored"] as const;

/** `fields` with the keys of `held` that this version does not know, in the order the file had them. */
function keepUnknownKeys(held: Fields, fields: Fields, known: readonly string[]): Fields {
  return { ...Object.fromEntries(Object.entries(held).filter(([key]) => key in fields || !known.includes(key))), ...fields };
}

/**
 * The mapping to write over the one the file holds for the same kind: the new details, with every key a newer version or the
 * user added. A dataset file keeps its own added keys while its path and content stay the same.
 * @throws like serializeSourceDetails
 */
export function mergeSourceDetails(kind: SourceKind, details: SourceDetails, held: unknown): Record<string, unknown> {
  const fields = serializeSourceDetails(kind, details);
  if (!isRecord(held)) { return fields; }
  const keyOf = (path: unknown, sha256: unknown): string => `${String(path)}\n${String(sha256).toLowerCase()}`;
  const heldFiles = new Map((Array.isArray(held["files"]) ? held["files"].filter(isRecord) : []).map((entry) => [keyOf(entry["path"], entry["sha256"]), entry]));
  const files = kind === "dataset" ? (fields["files"] as DatasetFile[]).map((file) => {
    const same = heldFiles.get(keyOf(file.path, file.sha256));
    return same ? keepUnknownKeys(same, { ...file }, FILE_FIELDS) : file;
  }) : undefined;
  return keepUnknownKeys(held, { ...fields, ...(files ? { files } : {}) }, KNOWN_FIELDS[kind] ?? []);
}

// ---- description ----

export const DESCRIPTION_MAX_LENGTH = 300;

/** @returns the text on one line, trimmed and cut at DESCRIPTION_MAX_LENGTH characters; "" for blank text */
export function normalizeDescription(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= DESCRIPTION_MAX_LENGTH) { return line; }
  // A cut between the halves of a surrogate pair would leave half a character.
  return line.slice(0, DESCRIPTION_MAX_LENGTH).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}
