/**
 * Spec site-access-core, A1-A3 and core.a: the Chrome manifest asks only for the fixed API hosts and offers all sites as an
 * optional grant; platform/siteAccess.ts reads, requests and watches that grant and tells the fixed API hosts from the rest.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mockPermissions = {
  contains: jest.fn(),
  request: jest.fn(),
  onAdded: { addListener: jest.fn(), removeListener: jest.fn() },
  onRemoved: { addListener: jest.fn(), removeListener: jest.fn() },
};
let mockManifest: Record<string, unknown> = {};
jest.mock("webextension-polyfill", () => ({
  permissions: mockPermissions,
  runtime: { getManifest: () => mockManifest },
}));

import * as siteAccess from "../../src/platform/siteAccess";
import { hasSiteAccess, requestSiteAccess, onSiteAccessChanged, isFixedApiUrl } from "../../src/platform/siteAccess";

// SITE_ACCESS_ORIGINS is a const, not a function seam, so it is read through the namespace and reported as missing until it exists.
function siteAccessOrigins(): readonly string[] {
  const value = (siteAccess as unknown as Record<string, unknown>).SITE_ACCESS_ORIGINS;
  if (!Array.isArray(value)) throw new Error("not implemented: SITE_ACCESS_ORIGINS");
  return value;
}

const ALL_SITES = ["https://*/*", "http://*/*"];
const D1_HOSTS = [
  "api.crossref.org", "api.unpaywall.org", "api.openalex.org", "api.semanticscholar.org", "api.datacite.org", "www.ebi.ac.uk",
  "eutils.ncbi.nlm.nih.gov", "www.ncbi.nlm.nih.gov", "dblp.org", "openlibrary.org", "www.googleapis.com", "export.arxiv.org",
  "arxiv.org", "pmc-oa-opendata.s3.amazonaws.com", "api.cloudflare.com", "dash.cloudflare.com", "labshelf.org",
];
const D1_PERMISSIONS = D1_HOSTS.map((host) => `https://${host}/*`);

// The manifests are files, not a seam. Each read first asks isFixedApiUrl about a fixed host, so these checks are only reached once
// the platform module exists (the red gate then sees them as unimplemented rather than as stray manifest assertions).
const readManifest = (name: string) => {
  isFixedApiUrl("https://labshelf.org/");
  return JSON.parse(readFileSync(join(__dirname, "../..", name), "utf8")) as {
    permissions: string[];
    host_permissions: string[];
    optional_host_permissions?: string[];
    content_scripts: Array<{ matches: string[]; include_globs?: string[]; js: string[]; run_at: string }>;
  };
};

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeEach(() => {
  jest.clearAllMocks();
  mockManifest = { host_permissions: D1_PERMISSIONS };
});

describe("manifest.chrome.json", () => {
  it("A1 has no all-sites pattern in host_permissions or in any content script, and no include_globs", () => {
    const manifest = readManifest("manifest.chrome.json");
    const broad = (value: string) => value === "https://*/*" || value === "http://*/*" || value === "<all_urls>";
    expect(manifest.host_permissions.filter(broad)).toEqual([]);
    for (const script of manifest.content_scripts) {
      expect(script.matches.filter(broad)).toEqual([]);
      expect(script.include_globs).toBeUndefined();
    }
  });

  it("A1 offers all sites as optional_host_permissions", () => {
    expect(readManifest("manifest.chrome.json").optional_host_permissions).toEqual(ALL_SITES);
  });

  it("A2 lists the 17 fixed API hosts in the decided order", () => {
    const hosts = readManifest("manifest.chrome.json").host_permissions;
    expect(hosts).toHaveLength(17);
    expect(hosts).toEqual(D1_PERMISSIONS);
  });

  it("A2 matches the Google results script on Scholar and Search of every Google domain, google.com first, keeping js and run_at", () => {
    const [script] = readManifest("manifest.chrome.json").content_scripts;
    expect(script.matches).toHaveLength(374);
    expect(script.matches.slice(0, 2)).toEqual(["https://scholar.google.com/scholar*", "https://www.google.com/search*"]);
    expect(script.matches).toEqual(expect.arrayContaining([
      "https://scholar.google.com.br/scholar*",
      "https://www.google.co.uk/search*",
    ]));
    expect(new Set(script.matches).size).toBe(script.matches.length);
    expect(script.matches.filter((m) => /^https:\/\/\*\/|<all_urls>|^http:/.test(m))).toEqual([]);
    expect(script.matches.filter((m) => /\.google\.vg\//.test(m))).toEqual([]);
    for (let i = 0; i < script.matches.length; i += 2) {
      const domain = /^https:\/\/scholar\.google\.(.+)\/scholar\*$/.exec(script.matches[i])?.[1];
      expect(domain).toBeDefined();
      expect(script.matches[i + 1]).toBe(`https://www.google.${domain}/search*`);
    }
    expect(script.js).toEqual(["content/searchResults.js"]);
    expect(script.run_at).toBe("document_idle");
  });

  it("A2 leaves permissions unchanged", () => {
    expect(readManifest("manifest.chrome.json").permissions).toEqual(
      ["storage", "activeTab", "scripting", "downloads", "offscreen", "nativeMessaging"],
    );
  });

  it("A2 leaves manifest.firefox.json with https://*/* in host_permissions", () => {
    expect(readManifest("manifest.firefox.json").host_permissions).toContain("https://*/*");
  });
});

describe("hasSiteAccess", () => {
  it("A3 exports both all-sites origins", () => {
    expect([...siteAccessOrigins()]).toEqual(ALL_SITES);
  });

  it("A3 is true when permissions.contains answers true for the all-sites origins", async () => {
    mockPermissions.contains.mockResolvedValue(true);
    await expect(hasSiteAccess()).resolves.toBe(true);
    expect(mockPermissions.contains).toHaveBeenCalledWith({ origins: ALL_SITES });
  });

  it("A3 is false when permissions.contains answers false", async () => {
    mockPermissions.contains.mockResolvedValue(false);
    await expect(hasSiteAccess()).resolves.toBe(false);
  });
});

describe("requestSiteAccess", () => {
  it("A3 calls permissions.request with the all-sites origins before the returned promise is awaited", async () => {
    mockPermissions.request.mockResolvedValue(true);
    const pending = requestSiteAccess();
    expect(mockPermissions.request).toHaveBeenCalledTimes(1);
    expect(mockPermissions.request).toHaveBeenCalledWith({ origins: ALL_SITES });
    await pending;
  });

  it("A3 resolves true when the grant is accepted", async () => {
    mockPermissions.request.mockResolvedValue(true);
    await expect(requestSiteAccess()).resolves.toBe(true);
  });

  it("A3 resolves false when the grant is refused", async () => {
    mockPermissions.request.mockResolvedValue(false);
    await expect(requestSiteAccess()).resolves.toBe(false);
  });

  it("A3 resolves false, without throwing, when the request rejects", async () => {
    mockPermissions.request.mockRejectedValue(new Error("This function must be called during a user gesture"));
    await expect(requestSiteAccess()).resolves.toBe(false);
  });
});

describe("onSiteAccessChanged", () => {
  function listeners() {
    const added = mockPermissions.onAdded.addListener.mock.calls[0]?.[0] as (p: { origins?: string[] }) => unknown;
    const removed = mockPermissions.onRemoved.addListener.mock.calls[0]?.[0] as (p: { origins?: string[] }) => unknown;
    return { added, removed };
  }

  it("A3 adds one listener to onAdded and one to onRemoved", () => {
    onSiteAccessChanged(jest.fn());
    expect(mockPermissions.onAdded.addListener).toHaveBeenCalledTimes(1);
    expect(mockPermissions.onRemoved.addListener).toHaveBeenCalledTimes(1);
  });

  it("A3 calls the listener with true when the all-sites origins are added and now held", async () => {
    const listener = jest.fn();
    onSiteAccessChanged(listener);
    mockPermissions.contains.mockResolvedValue(true);
    void listeners().added({ origins: ALL_SITES });
    await flush();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(true);
  });

  it("A3 calls the listener with false when the all-sites origins are removed", async () => {
    const listener = jest.fn();
    onSiteAccessChanged(listener);
    mockPermissions.contains.mockResolvedValue(false);
    void listeners().removed({ origins: ALL_SITES });
    await flush();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(false);
  });

  it("A3 calls the listener when only one of the two all-sites origins changes", async () => {
    const listener = jest.fn();
    onSiteAccessChanged(listener);
    mockPermissions.contains.mockResolvedValue(false);
    void listeners().removed({ origins: ["http://*/*"] });
    await flush();
    expect(listener).toHaveBeenCalledWith(false);
  });

  it("A3 ignores the loopback origin on add and on remove", async () => {
    const listener = jest.fn();
    onSiteAccessChanged(listener);
    mockPermissions.contains.mockResolvedValue(true);
    void listeners().added({ origins: ["http://127.0.0.1/*"] });
    void listeners().removed({ origins: ["http://127.0.0.1/*"] });
    await flush();
    expect(listener).not.toHaveBeenCalled();
  });

  it("A3 ignores an event that carries no origins", async () => {
    const listener = jest.fn();
    onSiteAccessChanged(listener);
    mockPermissions.contains.mockResolvedValue(true);
    void listeners().added({});
    await flush();
    expect(listener).not.toHaveBeenCalled();
  });

  it("A3 disposer removes both listeners it added", () => {
    const dispose = onSiteAccessChanged(jest.fn());
    const { added, removed } = listeners();
    expect(mockPermissions.onAdded.removeListener).not.toHaveBeenCalled();
    dispose();
    expect(mockPermissions.onAdded.removeListener).toHaveBeenCalledWith(added);
    expect(mockPermissions.onRemoved.removeListener).toHaveBeenCalledWith(removed);
  });
});

describe("isFixedApiUrl", () => {
  it.each(D1_HOSTS)("core.a is true for a URL on %s", (host) => {
    expect(isFixedApiUrl(`https://${host}/some/path?q=1`)).toBe(true);
  });

  it.each([
    ["a DOI resolver", "https://doi.org/10.1/x"],
    ["a publisher PDF", "https://www.nature.com/a.pdf"],
    ["a fixed host over plain http", "http://api.crossref.org/works"],
    ["a sub-domain of a fixed host", "https://evil.api.crossref.org/works"],
    ["a sub-domain of a bare fixed host", "https://www.arxiv.org/abs/1"],
    ["a look-alike host", "https://api.crossref.org.evil.example/works"],
    ["text that is not a URL", "not a url"],
    ["an empty string", ""],
  ])("core.a is false for %s", (_label, url) => {
    expect(isFixedApiUrl(url)).toBe(false);
  });

  it("core.a reads the fixed hosts from the manifest, not from a copy in code", () => {
    mockManifest = { host_permissions: ["https://only.example/*", "https://*/*"] };
    expect(isFixedApiUrl("https://only.example/x")).toBe(true);
    expect(isFixedApiUrl("https://api.crossref.org/works")).toBe(false);
    expect(isFixedApiUrl("https://anything.example/x")).toBe(false);
  });
});
