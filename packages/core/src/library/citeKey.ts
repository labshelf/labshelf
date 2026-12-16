/** Generates "authorYearWord" cite keys (a name-based key for an item without an author) and claims them without collisions (the key is the paper id and folder name). */
// CONTRACT: documents/contracts/library-format.md#paper-identity

import { deriveRepoName, deriveSourceUrl, isPaperItem, type SourceDetails, type SourceKind } from "../sources/index.js";
import { hostOf } from "../url/index.js";
import { deriveFamilyName } from "./record.js";
import { normalizeText } from "./searchText.js";

// Title words that make a poor cite-key suffix.
const STOPWORDS = new Set(["a", "an", "the", "on", "of", "in", "for", "and", "to", "with", "from", "by", "at", "is", "are"]);

export interface CiteKeyMetadata {
  authors?: string[] | undefined;
  year?: number | undefined;
  title?: string | undefined;
  /** Absent means paper. */
  kind?: SourceKind | undefined;
  source?: SourceDetails | undefined;
  url?: string | undefined;
}

// Keeps a folder name readable when a dataset is titled with a whole sentence.
const NAME_SLUG_MAX_LENGTH = 40;

/** Lower-cased text reduced to ASCII letters and digits. */
export function deriveCiteKeySlug(text: string): string {
  return normalizeText(text).replace(/[^a-z0-9]/g, "");
}

/** The first title word of two or more ASCII characters that says something, or "". */
function titleWord(title: string): string {
  return title.split(/\s+/).map(deriveCiteKeySlug).find((w) => w.length > 1 && !STOPWORDS.has(w)) ?? "";
}

// The key of a repo, dataset, web page, book, talk or transcript without an author, built from the name it is known by.
function createNamedKey(kind: SourceKind, meta: CiteKeyMetadata, title: string): string {
  const year = meta.year ? String(meta.year) : "";
  const name = deriveCiteKeySlug(title).slice(0, NAME_SLUG_MAX_LENGTH);
  const url = deriveSourceUrl(meta.source) ?? meta.url ?? "";
  const word = titleWord(title);
  const repo = kind === "repo" ? deriveCiteKeySlug(deriveRepoName(url)) || name : "";
  const host = kind === "web" ? deriveCiteKeySlug(hostOf(url).replace(/^www\./, "")) : "";
  if (repo) { return `${repo}${year}`; }
  if (host) { return `${host}${word}`; }
  if (kind === "dataset" && name) { return name; }
  return word ? `${year}${word}` : name || `${kind}${Date.now()}`;
}

/**
 * "authorYearWord" cite key (vaswani2017attention); a timestamp key when the metadata has nothing to build from. An
 * item of another kind than paper without an author is named after its repo (`<repo><year>`), its host and first title
 * word, or its title.
 */
export function createCiteKey(meta: CiteKeyMetadata, fallbackTitle: string): string {
  // The last word of the family name, so "Kowalski, Andres M." and "Andres M. Kowalski" give the same key.
  const first = meta.authors?.[0]?.trim();
  const lastName = deriveCiteKeySlug(first ? deriveFamilyName(first).split(/\s+/).pop() ?? "" : "");
  const title = meta.title ?? fallbackTitle;
  if (!lastName && meta.kind && !isPaperItem(meta)) { return createNamedKey(meta.kind, meta, title); }
  const year = meta.year ? String(meta.year) : "";
  const word = titleWord(title);
  return `${lastName}${year}${word}` || `paper${Date.now()}`;
}

/**
 * The key when free, otherwise key + a, b, … z, aa, … (BibTeX's convention). Comparison ignores case because the key
 * is a folder name and drives may fold case.
 */
export function deriveUniqueCiteKey(base: string, taken: ReadonlySet<string>): string {
  const takenLower = new Set([...taken].map((key) => key.toLowerCase()));
  if (!takenLower.has(base.toLowerCase())) { return base; }
  for (let i = 0; i < 26 * 26; i++) {
    const suffix = i < 26
      ? String.fromCharCode(97 + i)
      : String.fromCharCode(97 + Math.floor(i / 26) - 1) + String.fromCharCode(97 + (i % 26));
    if (!takenLower.has(`${base}${suffix}`.toLowerCase())) { return `${base}${suffix}`; }
  }
  return `${base}${Date.now()}`;
}

/**
 * A key free among the known ids and on disk. A folder can exist without being a known paper (a sync in flight, an
 * orphan PDF folder), so each candidate is also checked with `folderExists`.
 */
export async function ensureCiteKey(
  base: string,
  takenIds: Iterable<string>,
  folderExists: (key: string) => Promise<boolean>,
): Promise<string> {
  const taken = new Set([...takenIds].map((id) => id.toLowerCase()));
  let key = deriveUniqueCiteKey(base, taken);
  while (await folderExists(key)) {
    taken.add(key.toLowerCase());
    key = deriveUniqueCiteKey(base, taken);
  }
  return key;
}
