// Keeps the extension's own requests on the fixed API hosts while the user has not granted access to all sites.
import { isFixedApiUrl } from "../platform";

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  return "href" in input ? input.href : input.url;
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/**
 * Wraps `fetchFn` so it reaches only the hosts the manifest grants at install.
 * @returns a fetch that rejects with TypeError("needs site access: <origin>") for any other URL without calling `fetchFn`,
 *   and otherwise calls `fetchFn` with the same arguments
 */
export function restrictToFixedHosts(fetchFn: typeof fetch): typeof fetch {
  return (...args: Parameters<typeof fetch>): Promise<Response> => {
    const url = urlOf(args[0]);
    // A rejection, not a throw: the PDF finder records a refused candidate like a failed download and moves on.
    if (!isFixedApiUrl(url)) return Promise.reject(new TypeError(`needs site access: ${originOf(url)}`));
    return fetchFn(...args);
  };
}
