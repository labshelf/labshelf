// Pins website/_headers (specs 10.1 and 10.4 of the website-app plan): the strict CSP of /app/*, /open/* and /s/* (connect-src exactly the
// fixed origins the app's code reaches, read from the constants that code fetches), the site-wide baseline headers,
// the service worker's caching, and the pages and build steps that must stay free of inline script and style for that CSP to hold.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { AI_PRESET_BASE_URLS } from "../../../packages/core/src/ai/aiSettings";
import { COMPANION_FETCH_HOSTS, CORS_METADATA_HOSTS } from "../../../packages/core/src/metadata/companionHosts";
import { SITE_ORIGIN } from "../../../packages/core/src/helper/siteMessages";
import { DIRECTORY_URL } from "../../../packages/core/src/share/directoryClient";
import { UNIVERSE_INDEX_URL } from "../../../packages/core/src/templates/universeSource";

const SITE = join(__dirname, "../..");
const REPO = join(SITE, "..");
const HELPER_PORTS = [27183, 27184, 27185, 27186, 27187, 27188, 27189, 27190];

/** The _headers rules in file order: each path pattern with its header names (lower case) and values. */
function parseHeaders(text: string): Map<string, Map<string, string>> {
  const rules = new Map<string, Map<string, string>>();
  let current: Map<string, string> | null = null;
  for (const raw of text.split("\n")) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    if (!/^\s/.test(raw)) {
      current = new Map();
      rules.set(raw.trim(), current);
      continue;
    }
    if (!current) throw new Error(`header line before any path: ${raw}`);
    const colon = raw.indexOf(":");
    current.set(raw.slice(0, colon).trim().toLowerCase(), raw.slice(colon + 1).trim());
  }
  return rules;
}

/** A CSP as directive name to its source list. */
function parseCsp(value: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of value.split(";").map((p) => p.trim()).filter(Boolean)) {
    const [name, ...sources] = part.split(/\s+/);
    if (name) out.set(name, sources);
  }
  return out;
}

/** The origin of a fixed URL the app fetches. */
const originOf = (url: string): string => new URL(url).origin;

/** Every https origin literal in a source file: the catalogs build their URLs from module constants that are not exported. */
function originsIn(file: string): string[] {
  const text = readFileSync(join(REPO, file), "utf8");
  return [...text.matchAll(/https:\/\/[a-z0-9.-]+\.[a-z]+/gi)].map((m) => originOf(m[0]));
}

/** Whether a connect-src source list lets the page reach `origin` (exact match, or a `https://*.domain` wildcard). */
function allows(sources: readonly string[], origin: string): boolean {
  if (sources.includes(origin)) return true;
  const url = new URL(origin);
  return sources.some((source) => {
    const wildcard = /^(https?|wss?):\/\/\*\.(.+)$/.exec(source);
    return !!wildcard && `${wildcard[1]}:` === url.protocol && url.hostname.endsWith(`.${wildcard[2]}`);
  });
}

const manifest = JSON.parse(readFileSync(join(REPO, "packages/browser/manifest.chrome.json"), "utf8")) as { host_permissions: string[] };

/** Every fixed origin the app on /app/ reaches, from the constants of the code that fetches it. */
const APP_ORIGINS: string[] = [...new Set([
  // Metadata APIs: the extension's fixed hosts, and the hosts the site fetches directly or through the companion broker.
  ...manifest.host_permissions.map((pattern) => pattern.replace(/\/\*$/, "")),
  ...[...CORS_METADATA_HOSTS, ...COMPANION_FETCH_HOSTS].map((host) => `https://${host}`),
  // AI providers called directly from the page (D9).
  ...Object.values(AI_PRESET_BASE_URLS).map(originOf),
  // Template catalogs (community on jsDelivr, its download stats, Typst Universe) and the GitHub publish flow.
  originOf(UNIVERSE_INDEX_URL),
  ...originsIn("packages/core/src/templates/communitySource.ts"),
  ...originsIn("packages/core/src/templates/templateCatalog.ts"),
  ...originsIn("packages/core/src/templates/githubClient.ts"),
  // Proofing dictionaries and word lists on jsDelivr.
  ...originsIn("packages/core/src/writing/proofing/catalog.ts"),
  // The site's own API under its production origin (the directory, OAuth token exchange), also from a staging host.
  originOf(SITE_ORIGIN),
  originOf(DIRECTORY_URL),
  // Cloudflare sign-in and API, and the owner's Mirror and relay Workers.
  "https://api.cloudflare.com",
  "https://dash.cloudflare.com",
  "https://*.workers.dev",
  // The loopback Helper.
  ...HELPER_PORTS.map((port) => `ws://127.0.0.1:${port}`),
  ...HELPER_PORTS.map((port) => `ws://localhost:${port}`),
])];

const rules = parseHeaders(readFileSync(join(SITE, "_headers"), "utf8"));
const STRICT_PATHS = ["/app/*", "/open/*", "/s/*"];

function cspOf(path: string): Map<string, string[]> {
  const value = rules.get(path)?.get("content-security-policy");
  if (!value) throw new Error(`${path} has no Content-Security-Policy`);
  return parseCsp(value);
}

describe("_headers", () => {
  test("every path gets the baseline headers", () => {
    const all = rules.get("/*");
    expect(all?.get("x-content-type-options")).toBe("nosniff");
    expect(all?.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(all?.get("permissions-policy")).toMatch(/camera=\(\)/);
    expect(all?.get("permissions-policy")).toMatch(/microphone=\(\)/);
    expect(all?.get("permissions-policy")).toMatch(/geolocation=\(\)/);
    expect(all?.has("content-security-policy")).toBe(false);
  });

  test.each(STRICT_PATHS)("%s has the strict CSP", (path) => {
    const csp = cspOf(path);
    expect(csp.get("default-src")).toEqual(["'self'"]);
    expect(csp.get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(csp.get("worker-src")).toEqual(["'self'", "blob:"]);
    expect(csp.get("style-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(csp.get("img-src")).toEqual(["'self'", "data:", "blob:"]);
    expect(csp.get("font-src")).toEqual(["'self'"]);
    expect(csp.get("manifest-src")).toEqual(["'self'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'self'"]);
    expect(csp.get("frame-src")).toEqual(["'self'", "blob:"]);
    expect(csp.get("base-uri")).toEqual(["'self'"]);
    expect(csp.get("form-action")).toEqual(["'self'"]);
    expect(csp.has("upgrade-insecure-requests")).toBe(false);
    expect(csp.has("report-uri")).toBe(false);
    expect(csp.has("report-to")).toBe(false);
    expect([...csp.values()].flat()).not.toContain("'unsafe-eval'");
  });

  test.each(STRICT_PATHS)("%s never allows inline or eval script", (path) => {
    const script = cspOf(path).get("script-src") ?? [];
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
  });

  test.each(STRICT_PATHS)("%s connects only to itself and the fixed origins the app's code reaches", (path) => {
    const connect = cspOf(path).get("connect-src") ?? [];
    expect(connect[0]).toBe("'self'");
    // The app's preview fetches the PDF its page built.
    const built = path === "/app/*" ? ["blob:"] : [];
    expect([...connect].sort()).toEqual([...new Set(["'self'", ...built, ...APP_ORIGINS])].sort());
  });

  test.each(STRICT_PATHS)("%s allows every fixed network origin the app's code uses", (path) => {
    const connect = cspOf(path).get("connect-src") ?? [];
    expect(APP_ORIGINS.filter((origin) => !allows(connect, origin))).toEqual([]);
  });

  test.each(STRICT_PATHS)("%s lists no catch-all connect source (custom AI endpoints go through the extension or the Helper)", (path) => {
    const connect = cspOf(path).get("connect-src") ?? [];
    expect(connect.filter((source) => /^(\*|https?:|wss?:|data:)$/.test(source) || /^https?:\/\/\*$/.test(source))).toEqual([]);
    expect(allows(connect, "https://openrouter.ai")).toBe(false);
    expect(allows(connect, "http://localhost:11434")).toBe(false);
  });

  test("the strict pages load scripts from no third-party origin", () => {
    for (const path of STRICT_PATHS) {
      const csp = cspOf(path);
      for (const directive of ["script-src", "worker-src", "style-src", "font-src", "default-src"]) {
        expect((csp.get(directive) ?? []).filter((s) => /^https?:|^\*/.test(s))).toEqual([]);
      }
    }
  });

  test("the service worker is revalidated on every load and keeps its default scope", () => {
    const sw = rules.get("/app/sw.js");
    expect(sw?.get("cache-control")).toBe("no-cache");
    expect(sw?.has("service-worker-allowed")).toBe(false);
  });
});

/** Script elements without src, style elements, and style or on* attributes. */
function inlineCode(html: string): string[] {
  const found: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) if (!/\bsrc\s*=/.test(m[1] ?? "")) found.push(m[0]);
  for (const m of html.matchAll(/<style\b[^>]*>/gi)) found.push(m[0]);
  for (const m of html.matchAll(/<[a-z][^>]*\s(style|on[a-z]+)\s*=[^>]*>/gi)) found.push(m[0]);
  return found;
}

describe("pages under the strict CSP", () => {
  const PAGES = [
    "packages/browser/src/libraryPage/index.html",
    "packages/browser/src/reader/index.html",
    "packages/browser/src/options/index.html",
    "website/open/index.html",
    "website/s/index.html",
  ];

  test.each(PAGES)("%s has no inline script or style", (page) => {
    expect(inlineCode(readFileSync(join(REPO, page), "utf8"))).toEqual([]);
  });

  test("the site build registers the service worker from an external script", () => {
    const build = readFileSync(join(SITE, "build/build.mjs"), "utf8");
    expect(inlineCode(build)).toEqual([]);
    expect(build).toMatch(/<script src=\\?"registerWorker\.js\\?"/);
    expect(existsSync(join(SITE, "src/app/registerWorker.ts"))).toBe(true);
    const register = readFileSync(join(SITE, "src/app/registerWorker.ts"), "utf8");
    expect(register).toMatch(/serviceWorker\.register\("sw\.js"/);
  });
});

describe("installShareStyles", () => {
  test("adopts core's sheets, then the page's layout sheet so it still wins, without a <style> element", async () => {
    const replaced: string[] = [];
    class FakeSheet { replaceSync(text: string): void { replaced.push(text); } }
    const createElement = jest.fn();
    const layoutSheet = { disabled: false, cssRules: [{ cssText: ".share-bar { display: flex; }" }] };
    const layout = { sheet: layoutSheet, before: jest.fn() };
    const doc = { adoptedStyleSheets: [] as unknown[], createElement, getElementById: (id: string) => (id === "share-layout" ? layout : null), head: { append: jest.fn() } };
    const g = globalThis as unknown as Record<string, unknown>;
    g.document = doc;
    g.CSSStyleSheet = FakeSheet;
    try {
      const { installShareStyles } = await import("../../src/share/shareStyles");
      installShareStyles("reader");
      expect(createElement).not.toHaveBeenCalled();
      expect(layout.before).not.toHaveBeenCalled();
      expect(doc.adoptedStyleSheets).toHaveLength(2);
      expect(replaced[1]).toBe(".share-bar { display: flex; }");
      expect(layoutSheet.disabled).toBe(true);
    } finally {
      delete g.document;
      delete g.CSSStyleSheet;
    }
  });
});
