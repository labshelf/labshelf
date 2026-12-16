// The self-hosted browser runtimes (Typst wasm and fonts, Pyodide, WebR, the LaTeX engines) served same-origin from R2: GET and HEAD
// /runtimes/<name>/<version>/<path> answer the object at key runtimes/<name>/<version>/<path> (uploaded by tools/uploadRuntimes.mjs and
// tools/uploadLatex.mjs), cacheable for a year and immutable.

/** The part of an R2 object the handler reads. */
interface AssetObject { httpEtag: string; size: number }
export interface AssetObjectBody extends AssetObject { body: ReadableStream<Uint8Array> }

/** The part of the R2 bucket binding the handler uses. */
export interface AssetBucket {
  get(key: string): Promise<AssetObjectBody | null>;
  head(key: string): Promise<AssetObject | null>;
}

export interface RuntimeDeps {
  bucket: AssetBucket;
  /** The edge cache (caches.default in the Worker); absent, every request reads R2. */
  cache?: Pick<Cache, "match" | "put">;
  /** Keeps the cache write alive after the response is returned (ctx.waitUntil in the Worker). */
  waitUntil?: (promise: Promise<unknown>) => void;
}

export const RUNTIME_PREFIX = "/runtimes/";

const SEGMENT = /^[A-Za-z0-9_][\w.+-]*$/;

const CONTENT_TYPES: Record<string, string> = {
  wasm: "application/wasm",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  otf: "font/otf",
  ttf: "font/ttf",
  pem: "text/plain; charset=utf-8",
  conf: "text/plain; charset=utf-8",
};

/** LaTeX files whose type the edge never compresses (package bundles, formats, the index): tools/uploadLatex.mjs stores them gzipped. */
const STORED_GZIPPED = /^\/runtimes\/latex\/.*\.(?:tar|fmt|data|json)$/;

/** The R2 key and content type of a /runtimes/<name>/<version>/<path...> path; null for any other path, traversal or empty segment. */
export function runtimeAsset(pathname: string): { key: string; contentType: string } | null {
  if (!pathname.startsWith(RUNTIME_PREFIX)) { return null; }
  const segments = pathname.slice(RUNTIME_PREFIX.length).split("/");
  if (segments.length < 3 || !segments.every((segment) => SEGMENT.test(segment) && !segment.includes(".."))) { return null; }
  const file = segments[segments.length - 1]!;
  return { key: `runtimes/${segments.join("/")}`, contentType: CONTENT_TYPES[file.slice(file.lastIndexOf(".") + 1)] ?? "application/octet-stream" };
}

function headers(contentType: string, object: AssetObject, gzipped: boolean): Headers {
  return new Headers({
    ...(gzipped ? { "content-encoding": "gzip" } : {}),
    "content-type": contentType,
    "content-length": String(object.size),
    "cache-control": "public, max-age=31536000, immutable",
    etag: object.httpEtag,
  });
}

const notFound = (): Response => new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });

/** Answers one /runtimes/ request: from the edge cache when it holds the file, else from R2 (then cached); 404 for unknown paths and missing objects. */
export async function handleRuntimeRequest(request: Request, deps: RuntimeDeps): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const url = new URL(request.url);
  const asset = runtimeAsset(url.pathname);
  if (!asset) { return notFound(); }
  const gzipped = STORED_GZIPPED.test(url.pathname);
  if (request.method === "HEAD") {
    const object = await deps.bucket.head(asset.key);
    return object ? new Response(null, { status: 200, headers: headers(asset.contentType, object, gzipped) }) : notFound();
  }
  const cacheKey = new Request(`${url.origin}${url.pathname}`, { method: "GET" });
  const cached = await deps.cache?.match(cacheKey);
  if (cached) { return cached; }
  const object = await deps.bucket.get(asset.key);
  if (!object) { return notFound(); }
  const objectHeaders = headers(asset.contentType, object, gzipped);
  if (request.headers.get("if-none-match") === object.httpEtag) {
    void object.body.cancel();
    return new Response(null, { status: 304, headers: objectHeaders });
  }
  // PLATFORM: "manual" sends the stored bytes as they are; by default the Workers runtime would gzip them again.
  if (gzipped) { return new Response(object.body, { status: 200, headers: objectHeaders, encodeBody: "manual" } as ResponseInit); }
  const response = new Response(object.body, { status: 200, headers: objectHeaders });
  if (deps.cache) {
    const put = deps.cache.put(cacheKey, response.clone());
    if (deps.waitUntil) { deps.waitUntil(put); } else { await put; }
  }
  return response;
}
