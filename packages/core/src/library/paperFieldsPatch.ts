/**
 * The paper fields a user edits by hand in the detail pane (title, authors, venue, identifiers, the description, the cite key): the
 * patch shape, its strict guard, how a patch applies to a record, and the cite key rules.
 */
// CONTRACT: documents/contracts/library-format.md#paper-identity
import type { PaperRecord } from "../model/index.js";
import { normalizeDescription } from "../sources/index.js";

export const PAPER_FIELD_STRINGS = [
  "title", "journal", "publisher", "volume", "issue", "pages", "edition", "doi", "url", "issn", "isbn", "language", "summary", "description", "citeKey",
] as const;
export const PAPER_FIELD_LISTS = ["authors", "keywords"] as const;

type StringField = (typeof PAPER_FIELD_STRINGS)[number];
type ListField = (typeof PAPER_FIELD_LISTS)[number];

/** A change to the hand-edited fields: a key left out stays, null (or an empty value) removes the field. */
export type PaperFieldsPatch =
  & { [K in StringField]?: string | null }
  & { [K in ListField]?: string[] | null }
  & { year?: number | null };

export type PaperFieldKey = keyof PaperFieldsPatch;

const STRINGS: ReadonlySet<string> = new Set(PAPER_FIELD_STRINGS);
const LISTS: ReadonlySet<string> = new Set(PAPER_FIELD_LISTS);
// The labshelf: link grammar, so a key can always be linked to.
const CITE_KEY = /^[A-Za-z0-9_:.-]+$/;

const isStringList = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x === "string");

/** @returns whether `v` is a patch with only known keys, each of its type; title and cite key cannot be removed */
export function isPaperFieldsPatch(v: unknown): v is PaperFieldsPatch {
  if (!v || typeof v !== "object" || Array.isArray(v)) { return false; }
  const entries = Object.entries(v as Record<string, unknown>);
  return entries.length > 0 && entries.every(([key, value]) => {
    if (key === "title") { return typeof value === "string" && value.trim() !== ""; }
    if (key === "citeKey") { return typeof value === "string" && CITE_KEY.test(value); }
    if (key === "year") { return value === null || (typeof value === "number" && Number.isSafeInteger(value)); }
    if (STRINGS.has(key)) { return value === null || typeof value === "string"; }
    if (LISTS.has(key)) { return value === null || isStringList(value); }
    return false;
  });
}

// An edited description is the user's own; unchanged text keeps its author. Clearing leaves "", which tells the writer
// to remove the file's keys, where an absent description would keep them.
function applyDescription(next: Record<string, unknown>, record: PaperRecord, value: string | null | undefined): void {
  const text = normalizeDescription(value ?? "");
  if (text === (record.description ?? "")) { return; }
  next["description"] = text;
  if (text) { next["descriptionBy"] = "user"; } else { delete next["descriptionBy"]; }
}

/** @returns the record with the patch applied: strings and list entries trimmed, empty values removed (a cleared description is "") */
export function applyPaperFieldsPatch(record: PaperRecord, patch: PaperFieldsPatch): PaperRecord {
  const next: Record<string, unknown> = { ...record };
  for (const [key, value] of Object.entries(patch) as Array<[string, unknown]>) {
    if (key === "description") { applyDescription(next, record, patch.description); continue; }
    const clean = typeof value === "string" ? value.trim()
      : Array.isArray(value) ? value.map((x: string) => x.trim()).filter(Boolean)
      : value;
    const empty = clean === null || clean === undefined || clean === "" || (Array.isArray(clean) && clean.length === 0);
    // Title and cite key always exist; the guard refuses to remove them.
    if (empty && key !== "title" && key !== "citeKey") { delete next[key]; } else if (!empty) { next[key] = clean; }
  }
  return next as unknown as PaperRecord;
}

/** @returns whether applying the patch to `record` changes any field */
export function isPaperFieldsChange(record: PaperRecord, patch: PaperFieldsPatch): boolean {
  const next = applyPaperFieldsPatch(record, patch);
  return Object.keys(patch).some((key) => JSON.stringify((next as unknown as Record<string, unknown>)[key]) !== JSON.stringify((record as unknown as Record<string, unknown>)[key]));
}

/**
 * Checks a cite key typed for paper `id`: the link grammar, and no other paper's key or id equal to it ignoring case.
 * A case-only change of the paper's own key is allowed.
 * @returns why the key cannot be used, or undefined when it can
 */
export function checkCiteKey(key: string, id: string, papers: readonly Pick<PaperRecord, "id" | "citeKey">[]): string | undefined {
  if (!key) { return "The cite key cannot be empty."; }
  if (!CITE_KEY.test(key)) { return "Use only letters, digits and _ : . -"; }
  const lower = key.toLowerCase();
  const clash = papers.find((p) => p.id !== id && (p.citeKey.toLowerCase() === lower || p.id.toLowerCase() === lower));
  return clash ? `Another source already uses "${clash.citeKey.toLowerCase() === lower ? clash.citeKey : clash.id}".` : undefined;
}
