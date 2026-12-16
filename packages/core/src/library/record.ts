// Turns a paper's metadata.yaml into its record and holds the paper-level rules built on it: reading status, tags, author names,
// citation styles, venue line, paper URL, labshelf: links, file size text and the title match key.
// INVARIANT: hasPdf comes from the folder listing, never from the file.
// CONTRACT: documents/contracts/links.md#grammar
import YAML from "yaml";

import { isIsoTimestamp } from "../guards/index.js";
import { BIBLIOGRAPHIC_STRING_FIELDS, isPdfVersion, parseTextLayerDetails, type PaperRecord } from "../model/index.js";
import { isPaperItem, isSourceKind, normalizeDescription, parseSourceDetails } from "../sources/index.js";
import { normalizeText } from "./searchText.js";

// ---- metadata.yaml to record ----

export interface PaperDeviceFolder {
  /** Folder name, which is the paper id. */
  id: string;
  /** Absolute path of the paper folder on this device. */
  path: string;
  /** Whether <folder>/paper.pdf exists on this device. */
  hasPdf: boolean;
}

/**
 * Parses metadata.yaml text.
 * @returns the mapping, or undefined when the text is not a YAML mapping
 */
export function parsePaperMetadata(text: string): Record<string, unknown> | undefined {
  try {
    const parsed = YAML.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Builds the record of one paper from its parsed metadata.yaml.
 * @returns the PaperRecord
 */
export function createPaperRecord(meta: Record<string, unknown>, location: PaperDeviceFolder): PaperRecord {
  const authors = stringList(meta["authors"]);
  const keywords = stringList(meta["keywords"]);
  const tags = stringList(meta["tags"]);
  const textLayer = parseTextLayerDetails(meta["textLayer"]);
  const status = meta["status"];
  const record: PaperRecord = {
    id: location.id,
    title: typeof meta["title"] === "string" ? meta["title"] : location.id,
    path: location.path,
    citeKey: typeof meta["citekey"] === "string" ? meta["citekey"] : location.id,
    status: isReadingStatus(status) ? status : "unread",
    hasPdf: location.hasPdf,
  };
  if (isBibtexEntryType(meta["type"])) { record.type = meta["type"]; }
  if (authors.length) { record.authors = authors; }
  const editors = stringList(meta["editors"]);
  if (editors.length) { record.editors = editors; }
  if (typeof meta["year"] === "number") { record.year = meta["year"]; }
  for (const key of BIBLIOGRAPHIC_STRING_FIELDS) {
    const value = meta[key];
    if (typeof value === "string") { record[key] = value; }
  }
  if (keywords.length) { record.keywords = keywords; }
  if (textLayer) { record.textLayer = textLayer; }
  if (tags.length) { record.tags = tags; }
  if (isPdfVersion(meta["pdfVersion"])) { record.pdfVersion = meta["pdfVersion"]; }
  const files = fileDescriptions(meta["files"]);
  if (files) { record.files = files; }
  if (isIsoDay(meta["pdfRequestedAt"])) { record.pdfRequestedAt = meta["pdfRequestedAt"]; }
  if (isIsoTimestamp(meta["statusChangedAt"])) { record.statusChangedAt = meta["statusChangedAt"]; }
  if (isIsoTimestamp(meta["trashedAt"])) { record.trashedAt = meta["trashedAt"]; }
  Object.assign(record, readSourceFields(meta));
  return record;
}

type SourceFields = Pick<PaperRecord, "kind" | "unknownKind" | "description" | "descriptionBy" | "source">;

/** @returns the kind, description and source details the file holds, each left out when absent or invalid */
function readSourceFields(meta: Record<string, unknown>): SourceFields {
  const out: SourceFields = {};
  const kind = isSourceKind(meta["kind"]) ? meta["kind"] : "paper";
  if (!isPaperItem({ kind })) { out.kind = kind; }
  if (typeof meta["kind"] === "string" && !isSourceKind(meta["kind"])) { out.unknownKind = meta["kind"]; }
  const source = parseSourceDetails(kind, meta["sourceIdentity"]);
  if (source) { out.source = source; }
  const description = typeof meta["description"] === "string" ? normalizeDescription(meta["description"]) : "";
  if (!description) { return out; }
  out.description = description;
  const author = typeof meta["descriptionBy"] === "string" ? normalizeDescription(meta["descriptionBy"]) : "";
  if (author) { out.descriptionBy = author; }
  return out;
}

// The BibTeX entry types a record keeps; any other `type` in metadata.yaml is ignored.
const BIBTEX_ENTRY_TYPES: ReadonlySet<string> = new Set([
  "article", "book", "booklet", "inbook", "incollection", "inproceedings", "manual", "mastersthesis", "misc", "phdthesis",
  "proceedings", "techreport", "unpublished",
]);

function isBibtexEntryType(value: unknown): value is string {
  return typeof value === "string" && BIBTEX_ENTRY_TYPES.has(value);
}

function isIsoDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

// Keeps the string descriptions of a YAML mapping; undefined when none is left.
function fileDescriptions(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) { return undefined; }
  const entries = Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return entries.length ? Object.fromEntries(entries) : undefined;
}

// Keeps the string entries of a YAML list; anything else yields an empty list.
function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

// ---- reading status ----

export const PAPER_STATUSES = ["unread", "reading", "done"] as const;
export type ReadingStatus = (typeof PAPER_STATUSES)[number];

export const STATUS_LABEL: Record<ReadingStatus, string> = { unread: "Unread", reading: "Reading", done: "Done" };

export function isReadingStatus(value: unknown): value is ReadingStatus {
  return (PAPER_STATUSES as readonly unknown[]).includes(value);
}

/** The status a click on the status badge moves to: unread, reading, done, then unread again. */
export function deriveNextReadingStatus(status: ReadingStatus): ReadingStatus {
  return PAPER_STATUSES[(PAPER_STATUSES.indexOf(status) + 1) % PAPER_STATUSES.length]!;
}

// ---- tags ----

/** Trimmed, inner whitespace collapsed, blanks dropped, de-duplicated case-insensitively (first spelling wins), order kept. */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().replace(/\s+/g, " ");
    const key = tag.toLowerCase();
    if (tag && !seen.has(key)) {
      seen.add(key);
      out.push(tag);
    }
  }
  return out;
}

/** @returns `tags` without the ones in `remove` (ignoring case), with `add` appended, normalised */
export function deriveEditedTags(tags: readonly string[], add: readonly string[], remove: readonly string[]): string[] {
  const removeKeys = new Set(remove.map((tag) => tag.trim().toLowerCase()));
  return normalizeTags([...tags.filter((tag) => !removeKeys.has(tag.toLowerCase())), ...add]);
}

// ---- author names ----

export interface AuthorName {
  given: string;
  family: string;
}

// Lower-case name particles that belong to the family name: "Ludwig van Beethoven" is "van Beethoven".
const PARTICLES = new Set(["van", "von", "der", "den", "de", "del", "della", "da", "di", "du", "la", "le", "dos", "das"]);

/** @returns the given and family names of "Given Family" or "Family, Given"; a single word is a family name. */
export function splitName(raw: string): AuthorName {
  const name = raw.trim().replace(/\s+/g, " ");
  const comma = name.indexOf(",");
  if (comma !== -1) { return { family: name.slice(0, comma).trim(), given: name.slice(comma + 1).trim() }; }
  const parts = name.split(" ");
  let at = parts.length - 1;
  while (at > 1 && PARTICLES.has(parts[at - 1]!.toLowerCase())) { at--; }
  return { given: parts.slice(0, at).join(" "), family: parts.slice(at).join(" ") };
}

/** @returns the family name of "Last, First" or "First Last", particles included; the trimmed full name when none can be told. */
export function deriveFamilyName(author: string): string {
  return splitName(author).family || author.trim();
}

/** @returns "" for no authors, "A", "A & B" or "A et al." (three or more); blank entries are ignored. */
export function formatAuthors(authors: readonly string[] | undefined): string {
  const families = (authors ?? []).filter((a) => a.trim().length > 0).map(deriveFamilyName);
  if (families.length <= 2) { return families.join(" & "); }
  return `${families[0]} et al.`;
}

/** @returns "family|g", so "Ashish Vaswani" and "Vaswani, A." count as the same person. */
export function normalizeAuthor(author: string): string {
  const { given, family } = splitName(author);
  return `${family.toLowerCase()}|${given.charAt(0).toLowerCase()}`;
}

// ---- paper URL ----

const DOI_RESOLVER_PREFIX = /^https?:\/\/(?:dx\.)?doi\.org\//i;

/** @returns https://doi.org/<doi> (a DOI stored as a full resolver URL is not prefixed twice), else the URL, else undefined. */
export function derivePaperUrl(paper: Pick<PaperRecord, "doi" | "url">): string | undefined {
  const doi = paper.doi?.trim().replace(DOI_RESOLVER_PREFIX, "");
  if (doi) { return `https://doi.org/${doi}`; }
  return paper.url || undefined;
}

// ---- in-text citation ----

/** @returns "Family, year", "A & B, year" or "A et al., year"; the title stands in for no authors and "n.d." for no year. */
export function formatInTextCitation(paper: Pick<PaperRecord, "title" | "authors" | "year">): string {
  return `${formatAuthors(paper.authors) || paper.title}, ${paper.year ?? "n.d."}`;
}

// ---- venue line ----

type VenueFields = Pick<PaperRecord, "journal" | "publisher" | "year" | "volume" | "issue" | "pages">;

/** @returns "Nature · 2017 · 12(3) · pp. 45–67"; missing parts are skipped and the issue needs a volume; "" when nothing is known. */
export function formatVenueLine(fields: { [K in keyof VenueFields]?: VenueFields[K] | undefined }): string {
  const parts: string[] = [];
  const venue = fields.journal || fields.publisher;
  if (venue) { parts.push(venue); }
  if (fields.year) { parts.push(String(fields.year)); }
  if (fields.volume) { parts.push(fields.issue ? `${fields.volume}(${fields.issue})` : fields.volume); }
  if (fields.pages) { parts.push(`pp. ${fields.pages}`); }
  return parts.join(" · ");
}

// ---- labshelf: links ----

export interface ParsedPaperLink {
  readonly citeKey: string;
  /** 1-based page, absent when the link names only the paper. */
  readonly page?: number;
  /** A region of the page as fractions from the top-left, at most 4 decimals; only with a page. Callers that open the page may ignore it. */
  readonly box?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

/** Where a link sits in a text, as UTF-16 offsets; `end` is exclusive. */
export interface PaperLinkMatch {
  readonly start: number;
  readonly end: number;
  readonly link: ParsedPaperLink;
}

const FRACTION = "[01](?:\\.\\d{1,4})?";
const LINK = new RegExp(
  `(?<![A-Za-z0-9_+])(?:web\\+)?labshelf:([A-Za-z0-9_:.-]+)(?:#p(\\d+)(?::(${FRACTION}),(${FRACTION}),(${FRACTION}),(${FRACTION}))?)?`,
  "g",
);
const TRAILING_PUNCTUATION = /[.:-]+$/;
// Rounding to 4 decimals may push x + w a hair past 1 in binary floating point.
const BOX_EPSILON = 1e-9;

function formatFraction(value: number): string {
  return String(Math.round(value * 10_000) / 10_000);
}

export function formatPaperLink(link: ParsedPaperLink): string {
  if (link.page === undefined) { return `labshelf:${link.citeKey}`; }
  const { box } = link;
  const region = box === undefined ? "" : `:${[box.x, box.y, box.w, box.h].map(formatFraction).join(",")}`;
  return `labshelf:${link.citeKey}#p${link.page}${region}`;
}

function readBox(parts: readonly (string | undefined)[]): ParsedPaperLink["box"] | null {
  const [x, y, w, h] = parts.map(Number) as [number, number, number, number];
  const valid = x < 1 && y < 1 && w > 0 && h > 0 && x + w <= 1 + BOX_EPSILON && y + h <= 1 + BOX_EPSILON;
  return valid ? { x, y, w, h } : null;
}

/** Reads one whole link, also in its web+labshelf: form and percent-encoded, as a protocol handler receives it. */
export function parsePaperLink(text: string): ParsedPaperLink | undefined {
  const decoded = decodeOnce(text.trim());
  if (decoded === undefined) { return undefined; }
  const [match] = findPaperLinkMatches(decoded);
  return match !== undefined && match.start === 0 && match.end === decoded.length ? match.link : undefined;
}

/** Finds every link in free text: a comment, a Markdown file, a commit message. */
export function findPaperLinkMatches(text: string): PaperLinkMatch[] {
  if (!text.includes("labshelf:")) { return []; }
  const matches: PaperLinkMatch[] = [];
  for (const found of text.matchAll(LINK)) {
    const [whole, rawKey = "", rawPage, ...rawBox] = found;
    // TRAP: a link that ends a sentence ("see labshelf:vaswani2017.") must not swallow the full stop.
    const citeKey = rawPage === undefined ? rawKey.replace(TRAILING_PUNCTUATION, "") : rawKey;
    if (citeKey === "") { continue; }
    const page = rawPage === undefined ? undefined : Number(rawPage);
    if (page !== undefined && !(Number.isSafeInteger(page) && page >= 1)) { continue; }
    const box = rawBox[0] === undefined ? undefined : readBox(rawBox);
    if (box === null) { continue; }
    const end = found.index + whole.length - (rawKey.length - citeKey.length);
    const link = page === undefined ? { citeKey } : box === undefined ? { citeKey, page } : { citeKey, page, box };
    matches.push({ start: found.index, end, link });
  }
  return matches;
}

function decodeOnce(text: string): string | undefined {
  if (!text.includes("%")) { return text; }
  try { return decodeURIComponent(text); } catch { return undefined; }
}

// ---- file size ----

/** @returns the size text, rounded for display */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) { return `${bytes} B`; }
  const kb = Math.round(bytes / 1024);
  if (kb < 1024) { return `${kb} KB`; }
  const mb = bytes / (1024 * 1024);
  return mb < 1024 ? `${mb.toFixed(1)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}

// ---- tab title ----

/** The longest tab title before it is shortened. */
const TAB_TITLE_MAX = 36;

/** The name of a paper's tab (reader, notes): its title, shortened at a word with an ellipsis past TAB_TITLE_MAX characters; the cite key when it has no title. */
export function formatPaperTabTitle(paper: { title?: string | undefined; citeKey?: string | undefined }): string {
  const title = (paper.title ?? "").replace(/\s+/g, " ").trim();
  if (!title) return paper.citeKey ?? "";
  if (title.length <= TAB_TITLE_MAX) return title;
  const cut = title.slice(0, TAB_TITLE_MAX);
  const space = cut.lastIndexOf(" ");
  return `${(space > TAB_TITLE_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, "")}…`;
}

// ---- title match key ----

export function normalizeTitleForMatch(title: string): string {
  return normalizeText(title)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
