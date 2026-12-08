// What a paste from outside LabShelf names in the library: a lone DOI or arXiv identifier pasted as text, and the works a
// Word or Google Docs citation field cites, matched to library papers by DOI or exact title.
import { extractArxivIdentifierFromDoi, extractArxivIdentifierFromUrl, normalizeArxivIdentifier } from "../import/identifiers/arxiv.js";
import { extractDoi } from "../import/identifiers/doi.js";
import { findInLibrary, type LibraryPaperIdentity } from "../import/samePaper.js";
import type { OfficeCitationResolver } from "./office/index.js";

/** A pasted identifier: the DOI and arXiv id it names (an arXiv DOI names both), and the trimmed text as pasted. */
export interface PastedIdentifier { input: string; doi?: string; arxivId?: string }

const BARE_DOI = /^10\.\d{4,9}\/\S+$/;
const DOI_URL = /^https?:\/\/(?:dx\.)?doi\.org\/(10\.\d{4,9}\/\S+)$/i;
const ARXIV_ID = /^\d{4}\.\d{4,5}(?:v\d+)?$/;
const ARXIV_URL = /^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/\S+$/i;

/**
 * Reads text that is exactly one identifier once trimmed: a DOI, a doi.org or dx.doi.org link, a new-style arXiv id or
 * an arxiv.org /abs/ or /pdf/ link.
 * @returns the identifier, or undefined for anything else (several words, a sentence around the id)
 */
export function parsePastedIdentifier(text: string): PastedIdentifier | undefined {
  const input = text.trim();
  const doiText = BARE_DOI.test(input) ? input : DOI_URL.exec(input)?.[1];
  if (doiText !== undefined) {
    const doi = extractDoi(doiText);
    if (doi === undefined) return undefined;
    const arxivId = extractArxivIdentifierFromDoi(doi);
    return { input, doi, ...(arxivId === undefined ? {} : { arxivId: normalizeArxivIdentifier(arxivId) ?? arxivId }) };
  }
  if (ARXIV_ID.test(input)) return { input, arxivId: normalizeArxivIdentifier(input)! };
  const fromUrl = ARXIV_URL.test(input) ? extractArxivIdentifierFromUrl(input) : undefined;
  return fromUrl === undefined ? undefined : { input, arxivId: normalizeArxivIdentifier(fromUrl) ?? fromUrl };
}

/** The library paper with the identifier's DOI or arXiv id (from its arxiv field, an arXiv DOI or an arxiv.org link). */
export function findPaperByIdentifier<T extends LibraryPaperIdentity>(papers: readonly T[], identifier: PastedIdentifier): T | undefined {
  return findInLibrary(papers, { ...(identifier.doi ? { doi: identifier.doi } : {}), ...(identifier.arxivId ? { arxivId: identifier.arxivId } : {}) });
}

const normalizeTitle = (title: string): string => title.toLowerCase().replace(/\s+/g, " ").trim();

/** A library paper a citation field may name; papers without a cite key are never cited. */
interface CitablePaper { citeKey: string | null; title?: string; doi?: string | undefined }

/**
 * Cites a work of a citation field by the library paper with its DOI (case-insensitive, normalized) or, failing that,
 * exactly its title (ignoring case and spacing); `onResolve` hears each paper cited.
 */
export function createOfficeCitationResolver<T extends CitablePaper>(papers: readonly T[], onResolve?: (paper: T) => void): OfficeCitationResolver {
  return ({ doi, title }) => {
    const normalized = doi ? (extractDoi(doi) ?? doi).toLowerCase() : undefined;
    const wanted = title ? normalizeTitle(title) : "";
    const paper = (normalized ? papers.find((candidate) => candidate.citeKey && candidate.doi?.toLowerCase() === normalized) : undefined)
      ?? (wanted ? papers.find((candidate) => candidate.citeKey && candidate.title !== undefined && normalizeTitle(candidate.title) === wanted) : undefined);
    if (!paper?.citeKey) return undefined;
    onResolve?.(paper);
    return paper.citeKey;
  };
}
