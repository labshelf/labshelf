// Pins the app's service worker (/app/): the shell is precached under the build hash and served cache-first, /api/, /busytex/, /runtimes/, /open/, /s/,
// any non-GET and the OAuth return (/app/?code=) are left to the network, a response marked no-store is never cached, and a new build
// hash replaces the old cache on activate.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE_PREFIX, cacheNameFor, createAppWorker, registerAppWorker, type WorkerBuild } from "../../src/app/serviceWorker";

const ORIGIN = "https://labshelf.org";
const SCOPE = `${ORIGIN}/app/`;
const BUILD: WorkerBuild = { hash: "aaa111", precache: ["index.html", "reader/index.html", "libraryPage/pageEntry.js", "vendor/pdfjs/web/pdf_viewer.mjs"] };

class FakeCache {
  readonly entries = new Map<string, Response>();
  async match(request: Request | string): Promise<Response | undefined> {
    const url = typeof request === "string" ? request : request.url;
    return this.entries.get(url)?.clone();
  }
  async put(request: Request | string, response: Response): Promise<void> {
    this.entries.set(typeof request === "string" ? request : request.url, response);
  }
}

class FakeCaches {
  readonly stores = new Map<string, FakeCache>();
  async open(name: string): Promise<FakeCache> {
    let store = this.stores.get(name);
    if (!store) { store = new FakeCache(); this.stores.set(name, store); }
    return store;
  }
  async keys(): Promise<string[]> { return [...this.stores.keys()]; }
  async delete(name: string): Promise<boolean> { return this.stores.delete(name); }
}

/**
 * A network that answers every URL with a body naming it, records what was asked, and can be told to fail or to send headers.
 * Like the site (html_handling auto-trailing-slash), `…/index.html` arrives through a followed redirect: its response says `redirected`.
 */
class FakeNetwork {
  readonly asked: string[] = [];
  offline = false;
  headers = new Map<string, Record<string, string>>();
  status = new Map<string, number>();
  fetch = async (input: Request | string): Promise<Response> => {
    const url = typeof input === "string" ? new URL(input, SCOPE).href : input.url;
    this.asked.push(url);
    if (this.offline) throw new TypeError("offline");
    const response = new Response(`net:${url}`, { status: this.status.get(url) ?? 200, headers: this.headers.get(url) ?? {} });
    if (url.endsWith("/index.html")) Object.defineProperty(response, "redirected", { value: true });
    return response;
  };
}

function setup(build: WorkerBuild = BUILD) {
  const caches = new FakeCaches();
  const network = new FakeNetwork();
  const worker = createAppWorker({ build, scopeUrl: SCOPE, caches: caches as unknown as CacheStorage, fetch: network.fetch as typeof fetch });
  return { caches, network, worker };
}

const get = (path: string, init: RequestInit = {}) => new Request(`${ORIGIN}${path}`, init);
const text = async (response: Promise<Response> | null) => (await response)?.text();

describe("precache on install", () => {
  it("stores every precache path in the cache named by the build hash", async () => {
    const { caches, network, worker } = setup();
    await worker.install();
    const store = caches.stores.get(cacheNameFor("aaa111"));
    expect([...(store?.entries.keys() ?? [])].sort()).toEqual(BUILD.precache.map((p) => `${SCOPE}${p}`).sort());
    expect(network.asked.sort()).toEqual(BUILD.precache.map((p) => `${SCOPE}${p.replace(/index\.html$/, "")}`).sort());
  });

  it("fetches a page from its folder and never stores a redirected response, which the browser refuses for a navigation", async () => {
    const { caches, worker } = setup({ hash: "aaa111", precache: ["index.html", "reader/index.html"] });
    await worker.install();
    const store = caches.stores.get(cacheNameFor("aaa111"));
    for (const response of store?.entries.values() ?? []) expect(response.redirected).toBe(false);
    const fresh = setup();
    const answer = await fresh.worker.handle(get("/app/reader/index.html?paper=1"));
    expect(answer?.redirected).toBe(false);
    expect([...(fresh.caches.stores.get(cacheNameFor("aaa111"))?.entries.values() ?? [])].every((r) => !r.redirected)).toBe(true);
  });

  it("fails the install when a shell file cannot be fetched, so a half-cached build never activates", async () => {
    const { network, worker } = setup();
    network.status.set(`${SCOPE}reader/`, 404);
    await expect(worker.install()).rejects.toThrow();
  });

  it("does not cache a precache file the server marks no-store, and still installs", async () => {
    const { caches, network, worker } = setup();
    network.headers.set(SCOPE, { "Cache-Control": "no-store" });
    await worker.install();
    expect(caches.stores.get(cacheNameFor("aaa111"))?.entries.has(`${SCOPE}index.html`)).toBe(false);
  });
});

describe("fetch: app shell", () => {
  it("answers a precached file from the cache without touching the network", async () => {
    const { network, worker } = setup();
    await worker.install();
    network.asked.length = 0;
    expect(await text(worker.handle(get("/app/libraryPage/pageEntry.js")))).toBe(`net:${SCOPE}libraryPage/pageEntry.js`);
    expect(network.asked).toEqual([]);
  });

  it("answers the app root and a page folder with their index.html, with or without a query", async () => {
    const { network, worker } = setup();
    await worker.install();
    network.asked.length = 0;
    expect(await text(worker.handle(get("/app/")))).toBe(`net:${SCOPE}`);
    expect(await text(worker.handle(get("/app/?source=mirror")))).toBe(`net:${SCOPE}`);
    expect(await text(worker.handle(get("/app/reader/")))).toBe(`net:${SCOPE}reader/`);
    expect(await text(worker.handle(get("/app/reader/index.html?paper=1")))).toBe(`net:${SCOPE}reader/`);
    expect(network.asked).toEqual([]);
  });

  it("fetches a file that is not precached once, stores it, and serves it from the cache afterwards (offline too)", async () => {
    const { network, worker } = setup();
    await worker.install();
    network.asked.length = 0;
    expect(await text(worker.handle(get("/app/chunks/chunk-ABC.js")))).toBe(`net:${SCOPE}chunks/chunk-ABC.js`);
    network.offline = true;
    expect(await text(worker.handle(get("/app/chunks/chunk-ABC.js")))).toBe(`net:${SCOPE}chunks/chunk-ABC.js`);
    expect(network.asked).toEqual([`${SCOPE}chunks/chunk-ABC.js`]);
  });

  it("does not store a failed response or one marked no-store", async () => {
    const { caches, network, worker } = setup();
    await worker.install();
    network.status.set(`${SCOPE}chunks/missing.js`, 404);
    network.headers.set(`${SCOPE}chunks/private.js`, { "Cache-Control": "private, no-store" });
    expect((await worker.handle(get("/app/chunks/missing.js")))?.status).toBe(404);
    expect(await text(worker.handle(get("/app/chunks/private.js")))).toBe(`net:${SCOPE}chunks/private.js`);
    const entries = caches.stores.get(cacheNameFor("aaa111"))!.entries;
    expect(entries.has(`${SCOPE}chunks/missing.js`)).toBe(false);
    expect(entries.has(`${SCOPE}chunks/private.js`)).toBe(false);
  });
});

describe("fetch: passed through to the network", () => {
  it.each([
    "/api/directory/spaces",
    "/busytex/busytex.wasm",
    "/runtimes/pyodide/0.27.7/pyodide.asm.wasm",
    "/runtimes/webr/0.5.4/webr.mjs",
    "/open/",
    "/open/?code=abc&state=xyz",
    "/s/abc123",
    "/index.html",
    "/application/x.js",
    "/app",
  ])("leaves %s alone", async (path) => {
    const { worker } = setup();
    await worker.install();
    expect(worker.handle(get(path))).toBeNull();
  });

  it.each(["/runtimes/typst/0.13.1/typst.wasm", "/runtimes/pyodide/0.27.7/pyodide.js", "/busytex/busytex.wasm", "/api/directory/spaces"])(
    "leaves %s alone even when the worker is registered with the site root as its scope",
    async (path) => {
      const caches = new FakeCaches();
      const network = new FakeNetwork();
      const worker = createAppWorker({ build: BUILD, scopeUrl: `${ORIGIN}/`, caches: caches as unknown as CacheStorage, fetch: network.fetch as typeof fetch });
      expect(worker.handle(get(path))).toBeNull();
    },
  );

  it("leaves a cross-origin request alone", async () => {
    const { worker } = setup();
    await worker.install();
    expect(worker.handle(new Request("https://fonts.googleapis.com/app/index.html"))).toBeNull();
  });

  it.each(["POST", "PUT", "PATCH", "DELETE", "HEAD"])("leaves a %s to the network even inside /app/", async (method) => {
    const { worker } = setup();
    await worker.install();
    const init: RequestInit = method === "HEAD" ? { method } : { method, body: "x" };
    expect(worker.handle(get("/app/index.html", init))).toBeNull();
  });

  it("leaves the OAuth return /app/?code= to the network even when /app/ is cached", async () => {
    const { worker } = setup();
    await worker.install();
    expect(worker.handle(get("/app/?code=abc&state=xyz"))).toBeNull();
    expect(worker.handle(get("/app/?source=mirror&code=abc"))).toBeNull();
  });

  it("leaves a range request to the network (a partial response is never cached)", async () => {
    const { worker } = setup();
    await worker.install();
    expect(worker.handle(get("/app/vendor/pdfjs/web/pdf_viewer.mjs", { headers: { Range: "bytes=0-10" } }))).toBeNull();
  });
});

describe("activate: a new build replaces the old cache", () => {
  it("deletes the caches of other builds and keeps the current one", async () => {
    const { caches, worker } = setup({ ...BUILD, hash: "bbb222" });
    await caches.open(cacheNameFor("aaa111"));
    await caches.open(cacheNameFor("old000"));
    await worker.install();
    await worker.activate();
    expect(await caches.keys()).toEqual([cacheNameFor("bbb222")]);
  });

  it("does not delete caches that are not the app's", async () => {
    const { caches, worker } = setup({ ...BUILD, hash: "bbb222" });
    await caches.open("someone-else");
    await caches.open(cacheNameFor("aaa111"));
    await worker.install();
    await worker.activate();
    expect((await caches.keys()).sort()).toEqual([cacheNameFor("bbb222"), "someone-else"].sort());
  });

  it("serves the new build's files after the swap, not the old build's", async () => {
    const caches = new FakeCaches();
    const old = await caches.open(cacheNameFor("aaa111"));
    await old.put(`${SCOPE}index.html`, new Response("old shell"));
    const network = new FakeNetwork();
    const worker = createAppWorker({ build: { ...BUILD, hash: "bbb222" }, scopeUrl: SCOPE, caches: caches as unknown as CacheStorage, fetch: network.fetch as typeof fetch });
    await worker.install();
    await worker.activate();
    expect(await text(worker.handle(get("/app/")))).toBe(`net:${SCOPE}`);
  });

  it("names cache by prefix and hash", () => {
    expect(cacheNameFor("aaa111")).toBe(`${CACHE_PREFIX}aaa111`);
  });
});

describe("registerAppWorker", () => {
  type Listener = (event: unknown) => void;
  function fakeScope() {
    const listeners = new Map<string, Listener>();
    const log: string[] = [];
    const caches = new FakeCaches();
    const network = new FakeNetwork();
    return {
      listeners, log, caches, network,
      scope: {
        addEventListener: (type: string, listener: Listener) => { listeners.set(type, listener); },
        skipWaiting: async () => { log.push("skipWaiting"); },
        clients: { claim: async () => { log.push("claim"); } },
        registration: { scope: SCOPE },
        caches,
        fetch: network.fetch,
      },
    };
  }

  it("installs, then skips waiting; activates, then claims; and answers app requests through respondWith", async () => {
    const { listeners, log, scope, network } = fakeScope();
    registerAppWorker(scope as never, BUILD);
    const waits: Promise<unknown>[] = [];
    listeners.get("install")!({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect(log).toEqual(["skipWaiting"]);
    waits.length = 0;
    listeners.get("activate")!({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect(log).toEqual(["skipWaiting", "claim"]);

    network.asked.length = 0;
    let answered: Promise<Response> | undefined;
    listeners.get("fetch")!({ request: get("/app/"), respondWith: (p: Promise<Response>) => { answered = p; } });
    expect(await (await answered)?.text()).toBe(`net:${SCOPE}`);
    expect(network.asked).toEqual([]);

    let passed = true;
    listeners.get("fetch")!({ request: get("/api/x"), respondWith: () => { passed = false; } });
    expect(passed).toBe(true);
  });
});

describe("the manifest", () => {
  const manifest = JSON.parse(readFileSync(join(__dirname, "../../src/app/manifest.webmanifest"), "utf8"));

  it("scopes the app to /app/ and starts there", () => {
    expect(manifest.scope).toBe("/app/");
    expect(manifest.start_url).toBe("/app/");
    expect(manifest.display).toBe("standalone");
  });

  it("reuses icons that exist in the website media", () => {
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith("/media/")).toBe(true);
      expect(() => readFileSync(join(__dirname, "../..", icon.src))).not.toThrow();
    }
  });
});
