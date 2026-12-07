// The site library index's keys and the base64 the extension and the site exchange: the background's lookup and the site's index
// push derive the same hashed keys, and PDF and fetch bodies cross runtime messaging and the bridge as base64 text.
import { arxivIdOfRecord, extractDoi, normalizeArxivIdentifier, normalizeTitleForMatch } from "@labshelf/core";

// As in findInLibrary: shorter titles are too common to identify a paper.
const MIN_TITLE_CHARS = 20;

// ----- The index's keys

/** What identifies a paper in the index: the same identifiers findInLibrary compares. */
export interface IndexIdentity {
  doi?: string | undefined;
  arxivId?: string | undefined;
  url?: string | undefined;
  title?: string | undefined;
}

function encodeKey(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).slice(0, 11);
}

/** SHA-256 of the key, truncated to 64 bits, base64 (11 characters). */
async function hashKey(key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  return encodeKey(digest.slice(0, 8));
}

/** The hashed index keys of a paper (DOI, arXiv id, normalised title); the site and the lookup derive them the same way. */
export async function deriveIndexKeys(paper: IndexIdentity): Promise<string[]> {
  const plain: string[] = [];
  const doi = paper.doi ? (extractDoi(paper.doi) ?? paper.doi).toLowerCase() : undefined;
  if (doi) plain.push(`doi:${doi}`);
  const arxiv = (normalizeArxivIdentifier(paper.arxivId ?? "") ?? arxivIdOfRecord({ doi, url: paper.url }))?.toLowerCase();
  if (arxiv) plain.push(`arxiv:${arxiv}`);
  const title = paper.title ? normalizeTitleForMatch(paper.title) : "";
  if (title.length >= MIN_TITLE_CHARS) plain.push(`title:${title}`);
  return Promise.all(plain.map(hashKey));
}

// ----- Base64 (runtime messages are JSON in Chrome, so PDF bytes travel as text)

export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
