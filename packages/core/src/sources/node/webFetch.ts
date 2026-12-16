/** Fetches one public web page: http(s) only, each redirect checked like the first address, bounded in time and size. */
// CONTRACT: documents/contracts/sources-mcp.md#downloads
import type { LookupAddress } from "node:dns";
import { formatError } from "../../errors/index.js";
import { parseUrl, readCappedBody } from "../../url/index.js";
import { SourceError, limitsOf, toSourceError, type HostLookup, type SourcesEnv } from "./env.js";
import { hostNameOf, isPublicAddress, resolveHost } from "./hostAddresses.js";
import { requestPage, type PageAnswer } from "./pageRequest.js";

const MAX_REDIRECTS = 8;
const TIMEOUT_MS = 60_000;

interface CheckedAddress { url: URL; addresses: LookupAddress[] }

/** Checks one address before it is fetched and resolves its host. The request connects only to the addresses returned here. */
async function checkAddress(address: string, base: string | undefined, lookup: HostLookup | undefined): Promise<CheckedAddress> {
  const url = base === undefined ? parseUrl(address) : URL.canParse(address, base) ? new URL(address, base) : undefined;
  if (!url || !/^https?:$/.test(url.protocol)) { throw new SourceError("invalid", "Only http and https addresses can be added"); }
  if (url.username || url.password) { throw new SourceError("invalid", "The address must not contain a user name or password"); }
  const host = hostNameOf(url);
  const addresses = await resolveHost(host, lookup);
  if (!addresses.every(({ address: found }) => isPublicAddress(found))) { throw new SourceError("invalid", `${host} is not on the public internet`); }
  url.hash = "";
  return { url, addresses };
}

export interface FetchedPage {
  /** The address after redirects, without the fragment. */
  url: string;
  contentType: string;
  bytes: Uint8Array;
}

/** @throws SourceError */
export async function fetchPublicPage(env: SourcesEnv, address: string, signal: AbortSignal | undefined): Promise<FetchedPage> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const { pageBytes } = limitsOf(env);
  const orUnreadable = async <T>(reading: Promise<T>): Promise<T> => {
    try {
      return await reading;
    } catch (error) {
      if (combined.aborted) { throw toSourceError(combined.reason); }
      throw new SourceError("origin-unreachable", `The page could not be read: ${formatError(error)}`);
    }
  };
  let { url, addresses } = await checkAddress(address, undefined, env.lookup);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const answer: PageAnswer = await orUnreadable((env.requestPage ?? requestPage)(url.href, { addresses, signal: combined }));
    const location = answer.status >= 300 && answer.status < 400 ? answer.headers.get("location") : null;
    if (location !== null) {
      void answer.body?.cancel().catch(() => undefined);
      ({ url, addresses } = await checkAddress(location, url.href, env.lookup));
      continue;
    }
    if (answer.status < 200 || answer.status > 299) {
      void answer.body?.cancel().catch(() => undefined);
      throw new SourceError("origin-unreachable", `The site answered with status ${answer.status}`);
    }
    const bytes = await orUnreadable(readCappedBody(answer, pageBytes));
    if (bytes === undefined) { throw new SourceError("too-large", `The page is over ${Math.round(pageBytes / (1024 * 1024))} MB`); }
    return { url: url.href, contentType: answer.headers.get("content-type") ?? "", bytes };
  }
  throw new SourceError("origin-unreachable", "The site redirects too many times");
}
