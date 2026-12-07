// The service worker of the app under /app/ (built to website/app/sw.js by build/build.mjs, which defines __APP_BUILD__).
// It precaches the app shell and the vendor files under a cache named by the build hash and serves /app/ cache-first.
// It never handles anything outside /app/ (/api/, /busytex/, /runtimes/, /open/, /s/ and the rest of the site; those paths stay the network's
// even under a wider scope, since the runtimes check their bytes against the manifest and answer immutable), any non-GET or range request,
// or the OAuth return (/app/?code=), and it never stores a response that is not a full 200 or that says Cache-Control: no-store.
// A new build changes the hash, hence this file's bytes: the browser installs it, and on activate every older build's cache is deleted.

/** What the build bakes in: the hash of the app's files and the shell and vendor paths to precache, relative to the scope (/app/). */
export interface WorkerBuild {
  hash: string;
  precache: readonly string[];
}

/** Site paths served by the Worker or other pages: never answered from this cache, whatever the scope. */
const NETWORK_ONLY_PREFIXES: readonly string[] = ["/api/", "/busytex/", "/runtimes/", "/open/", "/s/"];

/** Every cache this worker creates starts with this, so activate can tell its own from anyone else's. */
export const CACHE_PREFIX = "labshelf-app-";

export function cacheNameFor(hash: string): string {
  return `${CACHE_PREFIX}${hash}`;
}

export interface AppWorkerEnv {
  build: WorkerBuild;
  /** The absolute URL of the scope, ending in a slash (https://labshelf.org/app/). */
  scopeUrl: string;
  caches: CacheStorage;
  fetch: typeof fetch;
}

export interface AppWorker {
  /** Fetches every precache path into this build's cache; rejects when any cannot be fetched, so the build is not installed half cached. */
  install(): Promise<void>;
  /** Deletes the caches of every other build. */
  activate(): Promise<void>;
  /** The response for an app request, or null when the request is left to the network. */
  handle(request: Request): Promise<Response> | null;
}

/** The key a request is cached under: its URL without query or hash, a folder ending in `index.html`. */
function cacheKey(url: URL): string {
  const key = new URL(url.href);
  key.search = "";
  key.hash = "";
  if (key.pathname.endsWith("/")) key.pathname += "index.html";
  return key.href;
}

/**
 * The URL a precache path is fetched from: a page's folder, not its `index.html`. The site serves folders (html_handling auto-trailing-slash)
 * and answers `…/index.html` with a 307 to the folder; a followed redirect would be cached and refused by the browser for a navigation.
 */
function fetchUrlFor(path: string, scope: URL): URL {
  const url = new URL(path, scope);
  if (url.pathname.endsWith("/index.html")) url.pathname = url.pathname.slice(0, -"index.html".length);
  return url;
}

/**
 * The response as it may be stored: one that came through a redirect is copied into a fresh Response, since the browser refuses a
 * redirected response for a navigation (ERR_FAILED) and a stored one keeps that flag.
 */
function unredirected(response: Response): Response {
  if (!response.redirected) return response;
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

/** Whether the worker may keep this response: a complete 200 that does not forbid storing. */
function storable(response: Response): boolean {
  return response.status === 200 && !/\bno-store\b/i.test(response.headers.get("Cache-Control") ?? "");
}

export function createAppWorker(env: AppWorkerEnv): AppWorker {
  const scope = new URL(env.scopeUrl);
  const name = cacheNameFor(env.build.hash);

  /** Cache-first inside the scope; the network owns everything else. */
  function inScope(request: Request): URL | null {
    if (request.method !== "GET" || request.headers.has("Range")) return null;
    const url = new URL(request.url);
    if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return null;
    if (NETWORK_ONLY_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return null;
    // The OAuth return carries a one-time code the page must see fresh.
    if (url.searchParams.has("code")) return null;
    return url;
  }

  async function answer(request: Request, url: URL): Promise<Response> {
    const key = cacheKey(url);
    const cache = await env.caches.open(name);
    const hit = await cache.match(key);
    if (hit) return hit;
    const response = unredirected(await env.fetch(request));
    if (storable(response)) await cache.put(key, response.clone());
    return response;
  }

  return {
    async install() {
      const cache = await env.caches.open(name);
      await Promise.all(env.build.precache.map(async (path) => {
        const url = fetchUrlFor(path, scope);
        // `reload` skips the HTTP cache, so the shell is exactly this build's files.
        const response = unredirected(await env.fetch(url.href, { cache: "reload" }));
        if (!response.ok) throw new Error(`precache ${path}: HTTP ${response.status}`);
        if (storable(response)) await cache.put(cacheKey(url), response);
      }));
    },
    async activate() {
      for (const key of await env.caches.keys()) {
        if (key.startsWith(CACHE_PREFIX) && key !== name) await env.caches.delete(key);
      }
    },
    handle(request) {
      const url = inScope(request);
      return url ? answer(request, url) : null;
    },
  };
}

interface Waitable { waitUntil(promise: Promise<unknown>): void }
interface FetchEventLike extends Waitable { request: Request; respondWith(response: Promise<Response>): void }

/** The slice of ServiceWorkerGlobalScope this worker uses (the website compiles with the DOM lib, not the worker lib). */
export interface WorkerScope {
  addEventListener(type: "install" | "activate", listener: (event: Waitable) => void): void;
  addEventListener(type: "fetch", listener: (event: FetchEventLike) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  registration: { scope: string };
  caches: CacheStorage;
  fetch: typeof fetch;
}

/** Wires the worker to its scope's events: a new build takes over at once (skipWaiting, then claim on activate). */
export function registerAppWorker(scope: WorkerScope, build: WorkerBuild): void {
  const worker = createAppWorker({ build, scopeUrl: scope.registration.scope, caches: scope.caches, fetch: (input, init) => scope.fetch(input, init) });
  scope.addEventListener("install", (event) => { event.waitUntil(worker.install().then(() => scope.skipWaiting())); });
  scope.addEventListener("activate", (event) => { event.waitUntil(worker.activate().then(() => scope.clients.claim())); });
  scope.addEventListener("fetch", (event) => {
    const answer = worker.handle(event.request);
    if (answer) event.respondWith(answer);
  });
}

declare const __APP_BUILD__: WorkerBuild | undefined;
// The build defines __APP_BUILD__; imported by a test, it is undefined and nothing is registered.
if (typeof __APP_BUILD__ !== "undefined") registerAppWorker(self as unknown as WorkerScope, __APP_BUILD__);
