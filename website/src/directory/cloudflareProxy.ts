// /api/cloudflare/<path> (documents/contracts/directory.md#endpoints): a narrow pass-through to https://api.cloudflare.com/client/v4/<path> for the signed-in owner's account setup, since the Cloudflare API sends no CORS header for labshelf.org.
import { CORS, errorResponse, Refusal, type DirectoryDeps } from "./common";

export const CLOUDFLARE_PREFIX = "/api/cloudflare/";

const UPSTREAM = "https://api.cloudflare.com/client/v4";
const BODY_MAX_BYTES = 256 * 1024;
const NAME = "[A-Za-z0-9_-]+";
const ACCOUNT = `/accounts/${NAME}`;
const SCRIPT = `${ACCOUNT}/workers/scripts/${NAME}`;

/** Method and path of every call the proxy forwards; anything else is refused before Cloudflare is reached. */
const ALLOWED: readonly (readonly [readonly string[], RegExp])[] = [
  [["GET"], /^\/(accounts|user|user\/tokens\/verify)$/],
  [["GET", "POST"], new RegExp(`^${ACCOUNT}/storage/kv/namespaces$`)],
  [["DELETE"], new RegExp(`^${ACCOUNT}/storage/kv/namespaces/${NAME}$`)],
  [["GET", "PUT"], new RegExp(`^${ACCOUNT}/workers/subdomain$`)],
  [["GET"], new RegExp(`^${ACCOUNT}/workers/scripts$`)],
  [["PUT", "DELETE"], new RegExp(`^${SCRIPT}$`)],
  [["GET"], new RegExp(`^${SCRIPT}/settings$`)],
  [["PUT"], new RegExp(`^${SCRIPT}/secrets$`)],
  [["GET", "POST"], new RegExp(`^${SCRIPT}/subdomain$`)],
];

const METHODS = "GET, POST, PUT, DELETE, OPTIONS";
const proxyCors = { ...CORS, "access-control-allow-methods": METHODS };

/** The validated query to forward ("" or "?per_page=N" / "?force=true" and the like), or undefined for any other parameter. */
function forwardQuery(params: URLSearchParams): string | undefined {
  const seen = new Set<string>();
  const kept = new URLSearchParams();
  for (const [name, value] of params) {
    const valid = name === "per_page" ? /^\d{1,6}$/.test(value) : name === "force" && value === "true";
    if (!valid || seen.has(name)) { return undefined; }
    seen.add(name);
    kept.set(name, value);
  }
  const text = kept.toString();
  return text ? `?${text}` : "";
}

/** The Cloudflare path and query for a request the allow-list accepts, or undefined. */
function allowedTarget(request: Request): string | undefined {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(CLOUDFLARE_PREFIX)) { return undefined; }
  const path = `/${url.pathname.slice(CLOUDFLARE_PREFIX.length)}`;
  if (path.includes("..") || !ALLOWED.some(([methods, pattern]) => methods.includes(request.method) && pattern.test(path))) { return undefined; }
  const query = forwardQuery(url.searchParams);
  return query === undefined ? undefined : `${path}${query}`;
}

/** The raw body bytes, at most BODY_MAX_BYTES; a stream is cut off as soon as it passes the cap. */
async function readBytes(request: Request): Promise<Uint8Array> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > BODY_MAX_BYTES) { throw new Refusal("too_large"); }
  if (!request.body) { return new Uint8Array(0); }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) { break; }
    size += value.length;
    if (size > BODY_MAX_BYTES) { await reader.cancel(); throw new Refusal("too_large"); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

/** The CORS preflight answer for the proxy's methods. */
export function cloudflarePreflight(): Response {
  return new Response(null, { status: 204, headers: proxyCors });
}

/** Forwards one allow-listed call with the caller's bearer token and raw body; it logs nothing, as the token, bodies and answers are secrets. */
export async function proxyCloudflare(request: Request, deps: DirectoryDeps): Promise<Response> {
  try {
    const target = allowedTarget(request);
    if (target === undefined) { return Response.json({ error: "forbidden" }, { status: 403, headers: proxyCors }); }
    const authorization = request.headers.get("authorization") ?? "";
    if (!/^Bearer\s+\S+$/.test(authorization)) { throw new Refusal("unauthorized"); }
    const headers: Record<string, string> = { authorization, accept: "application/json" };
    const contentType = request.headers.get("content-type");
    let body: Uint8Array | undefined;
    if (request.method === "POST" || request.method === "PUT") {
      body = await readBytes(request);
      if (contentType) { headers["content-type"] = contentType; }
    }
    let upstream: Response;
    try {
      upstream = await deps.fetch(`${UPSTREAM}${target}`, { method: request.method, headers, ...(body ? { body: body as BodyInit } : {}) });
    } catch {
      throw new Refusal("unavailable");
    }
    const answer = new Uint8Array(await upstream.arrayBuffer());
    const response = new Response(answer.length > 0 ? answer : null, {
      status: upstream.status,
      headers: { ...proxyCors, "cache-control": "no-store" },
    });
    const type = upstream.headers.get("content-type");
    if (type) { response.headers.set("content-type", type); }
    return response;
  } catch (error) {
    const response = errorResponse(error);
    for (const [name, value] of Object.entries(proxyCors)) { response.headers.set(name, value); }
    return response;
  }
}
