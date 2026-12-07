/**
 * The one list of metadata and PDF hosts that send no CORS headers, which the website reaches only through a companion (the
 * browser extension's background or the Helper's fetchUrl), the hosts it measured to answer with CORS headers, and the check
 * both companions run before and after a fetch. Runtime-neutral: the extension, the Helper and the site's fetch broker read it.
 */
// CONTRACT: documents/contracts/helper.md#messages

/** Hosts that send no CORS headers: the site fetches them through a companion, and the companions fetch nothing else. No AI provider is on it. */
export const COMPANION_FETCH_HOSTS: ReadonlySet<string> = new Set(["export.arxiv.org", "dblp.org", "pmc.ncbi.nlm.nih.gov", "pmc-oa-opendata.s3.amazonaws.com"]);

/** Measured hosts that answer the site with CORS headers (arxiv.org for its pdf and src paths): the site fetches them itself. */
export const CORS_METADATA_HOSTS: ReadonlySet<string> = new Set([
  "api.crossref.org", "api.unpaywall.org", "api.openalex.org", "api.semanticscholar.org", "api.datacite.org", "www.ebi.ac.uk",
  "eutils.ncbi.nlm.nih.gov", "openlibrary.org", "www.googleapis.com", "arxiv.org",
]);

/** Whether a companion may fetch `raw`: https, no port, no credentials, the exact host on `hosts`. The method (GET only) is the caller's check. */
export function isCompanionFetchUrl(raw: string, hosts: ReadonlySet<string> = COMPANION_FETCH_HOSTS): boolean {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  return url.protocol === "https:" && url.port === "" && url.username === "" && url.password === "" && hosts.has(url.hostname);
}
