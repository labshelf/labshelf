// Pins GET/HEAD /runtimes/<name>/<version>/<path>: the self-hosted runtimes from R2, typed and cached for a year, 404 for anything else.
import { handleRuntimeRequest, runtimeAsset, type AssetBucket, type AssetObjectBody, type RuntimeDeps } from "../../src/directory/runtimeAssets";

const ORIGIN = "https://labshelf.org";

function fake(objects: Record<string, string>) {
  const reads: string[] = [];
  const object = (key: string): AssetObjectBody | null => {
    const text = objects[key];
    if (text === undefined) { return null; }
    const bytes = new TextEncoder().encode(text);
    return { httpEtag: `"etag-${key}"`, size: bytes.length, body: new Response(bytes).body! };
  };
  const bucket: AssetBucket = {
    get: async (key) => { reads.push(key); return object(key); },
    head: async (key) => { const found = object(key); return found && { httpEtag: found.httpEtag, size: found.size }; },
  };
  const deps: RuntimeDeps = { bucket };
  return { deps, reads };
}

const get = (path: string, init?: RequestInit) => new Request(`${ORIGIN}${path}`, init);

describe("runtimeAsset", () => {
  it("maps each served file type, nested paths included, to its key and content type", () => {
    expect(runtimeAsset("/runtimes/typst/0.7.0/typst_ts_web_compiler_bg.wasm")).toEqual({ key: "runtimes/typst/0.7.0/typst_ts_web_compiler_bg.wasm", contentType: "application/wasm" });
    expect(runtimeAsset("/runtimes/typst/0.7.0/fonts/NewCM10-Bold.otf")?.contentType).toBe("font/otf");
    expect(runtimeAsset("/runtimes/pyodide/314.0.7/pyodide.mjs")?.contentType).toBe("text/javascript; charset=utf-8");
    expect(runtimeAsset("/runtimes/pyodide/314.0.7/pyodide-lock.json")?.contentType).toBe("application/json; charset=utf-8");
    expect(runtimeAsset("/runtimes/pyodide/314.0.7/numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl")?.contentType).toBe("application/octet-stream");
    expect(runtimeAsset("/runtimes/webr/0.6.1/vfs/usr/share/proj.data.gz")?.key).toBe("runtimes/webr/0.6.1/vfs/usr/share/proj.data.gz");
  });

  it("refuses other prefixes, a missing file, traversal and empty segments", () => {
    for (const path of ["/runtimes/", "/runtimes/webr/0.6.1/", "/runtimes/webr/R.js", "/runtimes/../x/y/z.js", "/runtimes/webr/0.6.1/../R.js", "/runtimes/webr/0.6.1//R.js", "/api/runtimes/webr/0.6.1/R.js", "/busytex/1.4.1/busytex.js"]) {
      expect(runtimeAsset(path)).toBeNull();
    }
  });
});

describe("handleRuntimeRequest", () => {
  const objects = { "runtimes/webr/0.6.1/R.wasm": "wasm-bytes", "runtimes/webr/0.6.1/vfs/etc/ssl/cert.pem": "pem" };

  it("answers GET from R2 with type, length, immutable caching and ETag", async () => {
    const f = fake(objects);
    const response = await handleRuntimeRequest(get("/runtimes/webr/0.6.1/R.wasm"), f.deps);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/wasm");
    expect(response.headers.get("content-length")).toBe("10");
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(response.headers.get("etag")).toBe('"etag-runtimes/webr/0.6.1/R.wasm"');
    expect(await response.text()).toBe("wasm-bytes");
    expect(f.reads).toEqual(["runtimes/webr/0.6.1/R.wasm"]);
  });

  it("says a LaTeX bundle, format or index is stored gzipped, and does not put it in the edge cache", async () => {
    const cache = { match: jest.fn(async () => undefined), put: jest.fn(async () => undefined) };
    const f = fake({ "runtimes/latex/abc/bundles/b/00/core.tar": "gz", "runtimes/latex/abc/pdftex.wasm": "wasm" });
    const bundle = await handleRuntimeRequest(get("/runtimes/latex/abc/bundles/b/00/core.tar"), { ...f.deps, cache });
    expect(bundle.headers.get("content-encoding")).toBe("gzip");
    expect(cache.put).not.toHaveBeenCalled();
    const engine = await handleRuntimeRequest(get("/runtimes/latex/abc/pdftex.wasm"), { ...f.deps, cache });
    expect(engine.headers.get("content-encoding")).toBeNull();
    expect(cache.put).toHaveBeenCalledTimes(1);
  });

  it("serves a nested file", async () => {
    const response = await handleRuntimeRequest(get("/runtimes/webr/0.6.1/vfs/etc/ssl/cert.pem"), fake(objects).deps);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("pem");
  });

  it("answers 404 for a key R2 does not hold and for a path outside the layout", async () => {
    const f = fake(objects);
    expect((await handleRuntimeRequest(get("/runtimes/webr/0.6.1/missing.js"), f.deps)).status).toBe(404);
    expect((await handleRuntimeRequest(get("/runtimes/webr/missing.js"), f.deps)).status).toBe(404);
    expect(f.reads).toEqual(["runtimes/webr/0.6.1/missing.js"]);
  });

  it("answers HEAD without a body and 304 for a matching ETag, and refuses other methods", async () => {
    const f = fake(objects);
    const head = await handleRuntimeRequest(get("/runtimes/webr/0.6.1/R.wasm", { method: "HEAD" }), f.deps);
    expect(head.status).toBe(200);
    expect(head.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await head.text()).toBe("");
    const cached = await handleRuntimeRequest(get("/runtimes/webr/0.6.1/R.wasm", { headers: { "if-none-match": '"etag-runtimes/webr/0.6.1/R.wasm"' } }), f.deps);
    expect(cached.status).toBe(304);
    const post = await handleRuntimeRequest(get("/runtimes/webr/0.6.1/R.wasm", { method: "POST" }), f.deps);
    expect(post.status).toBe(405);
  });

  it("reads the edge cache first and fills it after an R2 read", async () => {
    const cached = new Map<string, Response>();
    const cache = {
      match: async (request: RequestInfo | URL) => cached.get(new Request(request).url)?.clone(),
      put: async (request: RequestInfo | URL, response: Response) => { cached.set(new Request(request).url, new Response(await response.arrayBuffer(), { headers: response.headers })); },
    } as Pick<Cache, "match" | "put">;
    const f = fake(objects);
    await (await handleRuntimeRequest(get("/runtimes/webr/0.6.1/R.wasm?x=1"), { ...f.deps, cache })).text();
    expect(await (await handleRuntimeRequest(get("/runtimes/webr/0.6.1/R.wasm"), { ...f.deps, cache })).text()).toBe("wasm-bytes");
    expect(f.reads).toHaveLength(1);
  });
});
