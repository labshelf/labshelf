// Reads, requests and watches the all-sites grant (an optional host permission on Chrome, revocable site access on Firefox),
// and tells the fixed API hosts the manifest asks for at install from every other site.
import { bx } from "./bx";

/** @public The origins of the all-sites grant: what manifest.chrome.json offers under optional_host_permissions. siteAccess.test.ts reads it by name through the module namespace. */
export const SITE_ACCESS_ORIGINS: readonly string[] = Object.freeze(["https://*/*", "http://*/*"]);

/** @returns whether both all-sites origins are granted */
export async function hasSiteAccess(): Promise<boolean> {
  return bx.permissions.contains({ origins: [...SITE_ACCESS_ORIGINS] });
}

/**
 * Asks the user for the all-sites grant; a refusal or a failed request resolves to false, never a throw.
 * TRAP: call it first in the click handler, before any await. Firefox drops the user gesture once an await waits on another
 * task, and Chrome refuses a permission request without one (as requestLoopbackAccess in relay/account.ts).
 */
export function requestSiteAccess(): Promise<boolean> {
  try {
    return bx.permissions.request({ origins: [...SITE_ACCESS_ORIGINS] }).then((granted) => granted === true, () => false);
  } catch {
    return Promise.resolve(false);
  }
}

/**
 * Calls `listener` with the current state whenever the all-sites grant is added or removed; other origins are ignored.
 * @returns a disposer that removes both permission listeners
 */
export function onSiteAccessChanged(listener: (granted: boolean) => void): () => void {
  const changed = (permissions: { origins?: string[] }): void => {
    if (!permissions.origins?.some((origin) => SITE_ACCESS_ORIGINS.includes(origin))) return;
    // A failed read leaves the last state the listener saw; contains only fails on a malformed origin.
    void hasSiteAccess().then(listener, () => undefined);
  };
  bx.permissions.onAdded.addListener(changed);
  bx.permissions.onRemoved.addListener(changed);
  return () => {
    bx.permissions.onAdded.removeListener(changed);
    bx.permissions.onRemoved.removeListener(changed);
  };
}

const FIXED_HOST_PATTERN = /^https:\/\/([^/*]+)\/\*$/;

/** @returns whether `url` is an https address on a host the manifest grants at install (an exact "https://<host>/*" entry) */
export function isFixedApiUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  // The manifest is the single list of fixed hosts, so no copy here can drift from what the browser grants.
  const hosts = bx.runtime.getManifest().host_permissions ?? [];
  return hosts.some((pattern) => FIXED_HOST_PATTERN.exec(pattern)?.[1] === parsed.hostname);
}
