/** Confirms identifiers printed in a PDF against the registry that issued them, then asks the other registries to fill blank fields. */
import { deriveDoiVariants, type DetectedIdentifier } from "../identifiers/index.js";
import { fetchCrossrefByDoi, fetchDataciteByDoi, fetchSemanticScholarByDoi } from "./doiRegistries.js";
import { fetchArxivByIdentifier, fetchPubmedByPmid, resolvePmidFromPmcid, searchEuropePmc } from "./bibliographic.js";
import { openLibraryByIsbn, fetchGoogleBooksByIsbn } from "./books.js";
import { derivePlainMetadata, type RegistryEntry, type RegistryEnv } from "./http.js";
import { SOURCE_TRUST, type MetadataSource, type ResolvedMetadata } from "./metadata.js";

/**
 * Identifiers recovered from a PDF are candidates, not facts: OCR misreads
 * digits, and a DOI scraped from the text may belong to a cited work.
 * @returns The registry record, or undefined when nothing resolves.
 */
export async function resolveOnlineMetadata(
  identifier: DetectedIdentifier,
  env: RegistryEnv = {},
): Promise<ResolvedMetadata | undefined> {
  switch (identifier.type) {
    case "doi": {
      // Publishers mint component DOIs for abstracts and figures; those records
      // exist but describe a fragment, so the parent DOI is tried as well.
      for (const variant of deriveDoiVariants(identifier.value)) {
        const record = await fetchCrossrefByDoi(env, variant);
        if (record?.title && !record.isComponent) {
          return derivePlainMetadata(record);
        }
      }
      for (const variant of deriveDoiVariants(identifier.value)) {
        const record = await fetchDataciteByDoi(env, variant);
        if (record?.title) {
          return derivePlainMetadata(record);
        }
      }
      return undefined;
    }
    case "arxiv":
      return withPublishedVersion(derivePlainMetadata(await fetchArxivByIdentifier(env, identifier.value)), env);
    case "pmid":
      return derivePlainMetadata(await fetchPubmedByPmid(env, identifier.value));
    case "pmcid": {
      const pmid = await resolvePmidFromPmcid(env, identifier.value);
      return pmid ? derivePlainMetadata(await fetchPubmedByPmid(env, pmid)) : undefined;
    }
    case "isbn": {
      const book = await openLibraryByIsbn(env, identifier.value);
      return derivePlainMetadata(book?.title ? book : await fetchGoogleBooksByIsbn(env, identifier.value));
    }
    default:
      return undefined;
  }
}

// The fields of the version of record that replace the preprint's: arXiv's journal_ref is a free-text citation
// ("Phys. Rev. Lett. 116, 061102 (2016)") and its year is the submission's.
const PUBLISHED_FIELDS = ["journal", "publisher", "volume", "issue", "pages", "year", "issn"] as const;

/** A preprint whose arXiv record names a DOI takes the venue, volume, issue, pages and year of that DOI's Crossref record. */
async function withPublishedVersion(preprint: ResolvedMetadata | undefined, env: RegistryEnv): Promise<ResolvedMetadata | undefined> {
  if (!preprint?.doi) { return preprint; }
  const published = await fetchCrossrefByDoi(env, preprint.doi).catch(() => undefined);
  if (!published?.title || published.isComponent) { return preprint; }
  const merged: ResolvedMetadata = { ...preprint };
  for (const key of PUBLISHED_FIELDS) {
    if (published[key] !== undefined) { (merged as Record<string, unknown>)[key] = published[key]; }
  }
  return merged;
}

/**
 * Tries each detected identifier in turn until one resolves to a real record.
 * @returns The first confirmed record and the identifier that produced it.
 */
export async function resolveFirstIdentifier(
  identifiers: DetectedIdentifier[],
  env: RegistryEnv = {},
): Promise<{ metadata: ResolvedMetadata; identifier: DetectedIdentifier } | undefined> {
  for (const identifier of identifiers) {
    const metadata = await resolveOnlineMetadata(identifier, env).catch(() => undefined);
    if (metadata?.title) {
      return { metadata, identifier };
    }
  }
  return undefined;
}

/**
 * Queries the registries other than the one that confirmed the identifier, to fill
 * fields the first one left blank — most often the abstract, which CrossRef
 * omits for a large share of its records.
 * @returns One source entry per registry that answered.
 */
export async function fetchMetadataSourcesByDoi(doi: string, env: RegistryEnv = {}): Promise<MetadataSource[]> {
  const [semanticScholar, europePmc] = await Promise.all([
    fetchSemanticScholarByDoi(env, doi).catch(() => undefined),
    searchEuropePmc(env, `DOI:"${doi}"`, 1).catch((): RegistryEntry[] => []),
  ]);

  const sources: MetadataSource[] = [];
  if (semanticScholar?.title) {
    sources.push({ name: "semanticscholar", trust: SOURCE_TRUST.enrichment, metadata: derivePlainMetadata(semanticScholar) });
  }
  const europePmcRecord = europePmc[0];
  if (europePmcRecord?.title) {
    sources.push({ name: "europepmc", trust: SOURCE_TRUST.enrichment, metadata: derivePlainMetadata(europePmcRecord) });
  }
  return sources;
}
