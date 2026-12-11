// Pins /api/cloudflare/* of documents/contracts/directory.md#endpoints: an allow-listed pass-through to the Cloudflare API with the caller's bearer token.
import { handleDirectoryRequest, type D1Database, type DirectoryDeps, type DirectoryEnv } from "../../src/directory/index";

const ORIGIN = "https://labshelf.org/api/cloudflare";
const UPSTREAM = "https://api.cloudflare.com/client/v4";
const BEARER = "Bearer cf-token-123";

interface Sent { url: string; method: string; authorization: string | null; contentType: string | null; body: Uint8Array }

function fakeD1(): D1Database {
  const statement = { bind: () => statement, first: async () => ({ requests: 2 }), run: async () => undefined };
  return { prepare: () => statement as never };
}

function world() {
  const w = {
    sent: [] as Sent[],
    answer: () => new Response(JSON.stringify({ success: true, result: [] }), { status: 200, headers: { "content-type": "application/json" } }),
    deps: undefined as unknown as DirectoryDeps,
    env: { DB: fakeD1(), DIRECTORY_SECRET: "s", DIRECTORY_SIGNING_KEY: "k" } as DirectoryEnv,
  };
  w.deps = {
    now: () => Date.UTC(2026, 10, 2, 10, 0, 0),
    fetch: async (input, init) => {
      const request = new Request(input, init);
      w.sent.push({
        url: request.url, method: request.method, authorization: request.headers.get("authorization"),
        contentType: request.headers.get("content-type"), body: new Uint8Array(await request.arrayBuffer()),
      });
      return w.answer();
    },
  };
  return w;
}

function call(w: ReturnType<typeof world>, method: string, path: string, init: { auth?: string | null; body?: BodyInit; contentType?: string } = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (init.auth !== null) { headers.authorization = init.auth ?? BEARER; }
  if (init.contentType) { headers["content-type"] = init.contentType; }
  return handleDirectoryRequest(new Request(`${ORIGIN}${path}`, { method, headers, ...(init.body === undefined ? {} : { body: init.body }) }), w.env, w.deps);
}

describe("cloudflare proxy forwards allow-listed calls", () => {
  const allowed: [string, string][] = [
    ["GET", "/accounts"], ["GET", "/accounts?per_page=50"], ["GET", "/user"], ["GET", "/user/tokens/verify"],
    ["GET", "/accounts/a1/storage/kv/namespaces"], ["GET", "/accounts/a1/storage/kv/namespaces?per_page=100"], ["POST", "/accounts/a1/storage/kv/namespaces"], ["DELETE", "/accounts/a1/storage/kv/namespaces/ns_1"],
    ["GET", "/accounts/a1/workers/subdomain"], ["PUT", "/accounts/a1/workers/subdomain"],
    ["GET", "/accounts/a1/workers/scripts"], ["PUT", "/accounts/a1/workers/scripts/my-relay"], ["DELETE", "/accounts/a1/workers/scripts/my-relay?force=true"],
    ["GET", "/accounts/a1/workers/scripts/my-relay/settings"], ["PUT", "/accounts/a1/workers/scripts/my-relay/secrets"],
    ["GET", "/accounts/a1/workers/scripts/my-relay/subdomain"], ["POST", "/accounts/a1/workers/scripts/my-relay/subdomain"],
  ];

  it.each(allowed)("forwards %s %s with the same method and bearer", async (method, path) => {
    const w = world();
    const response = await call(w, method, path);
    expect(response.status).toBe(200);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]?.url).toBe(`${UPSTREAM}${path}`);
    expect(w.sent[0]?.method).toBe(method);
    expect(w.sent[0]?.authorization).toBe(BEARER);
  });

  it("forwards the raw body bytes and content-type of a script upload", async () => {
    const w = world();
    const type = "multipart/form-data; boundary=----xyz";
    const bytes = new Uint8Array([0, 255, 13, 10, 45, 45, 200, 1]);
    await call(w, "PUT", "/accounts/a1/workers/scripts/my-relay", { body: bytes, contentType: type });
    expect(w.sent[0]?.contentType).toBe(type);
    expect(Array.from(w.sent[0]?.body ?? [])).toEqual(Array.from(bytes));
  });

  it("answers the upstream status, body and content-type with CORS and no-store", async () => {
    const w = world();
    w.answer = () => new Response("{\"success\":false}", { status: 409, headers: { "content-type": "application/json; charset=utf-8" } });
    const response = await call(w, "POST", "/accounts/a1/storage/kv/namespaces", { body: "{\"title\":\"t\"}", contentType: "application/json" });
    expect(response.status).toBe(409);
    expect(await response.text()).toBe("{\"success\":false}");
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("matches a dot-dot path after the URL parser resolved it, so it can only reach an allow-listed path", async () => {
    const w = world();
    await call(w, "GET", "/accounts/../user");
    expect(w.sent.map((sent) => sent.url)).toEqual([`${UPSTREAM}/user`]);
  });

  it("logs nothing", async () => {
    const w = world();
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) => jest.spyOn(console, name).mockImplementation(() => undefined));
    try {
      await call(w, "GET", "/user");
      await call(w, "GET", "/nope");
      await call(w, "GET", "/user", { auth: null });
      for (const spy of spies) { expect(spy).not.toHaveBeenCalled(); }
    } finally {
      for (const spy of spies) { spy.mockRestore(); }
    }
  });
});

describe("cloudflare proxy refuses everything else", () => {
  const refused: [string, string][] = [
    ["GET", "/"], ["GET", "/zones"], ["GET", "/accounts/a1"], ["GET", "/accounts/a1/workers/scripts/"], ["GET", "/accounts/a1/workers/scripts/x/versions"],
    ["POST", "/accounts"], ["DELETE", "/user"], ["PATCH", "/accounts/a1/workers/subdomain"], ["DELETE", "/accounts/a1/workers/subdomain"],
    ["GET", "/accounts/a1/workers/scripts/my-relay"], ["POST", "/accounts/a1/workers/scripts/my-relay/secrets"],
    ["GET", "/accounts/../zones"], ["GET", "/accounts/%2e%2e/zones"], ["GET", "/accounts/a1/workers/scripts/../../../../x"], ["GET", "/accounts/a.b/workers/scripts"], ["GET", "/accounts/a%2F1/workers/scripts"],
    ["GET", "/accounts?foo=1"], ["GET", "/accounts?per_page=abc"], ["GET", "/accounts?per_page=5&per_page=6"], ["DELETE", "/accounts/a1/workers/scripts/x?force=false"],
    ["GET", "/accounts?per_page=5&x=1"], ["POST", "/graphql"],
  ];

  it.each(refused)("answers 403 forbidden for %s %s without calling Cloudflare", async (method, path) => {
    const w = world();
    const response = await call(w, method, path);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(w.sent).toEqual([]);
  });

  it.each([null, "Basic abc", "Bearer"])("answers 401 for the authorization %s", async (auth) => {
    const w = world();
    const response = await call(w, "GET", "/user", { auth });
    expect(response.status).toBe(401);
    expect(w.sent).toEqual([]);
  });

  it("answers 413 for a body over 256 KiB", async () => {
    const w = world();
    const response = await call(w, "PUT", "/accounts/a1/workers/scripts/x", { body: new Uint8Array(256 * 1024 + 1), contentType: "application/octet-stream" });
    expect(response.status).toBe(413);
    expect(w.sent).toEqual([]);
  });

  it("accepts a body of exactly 256 KiB", async () => {
    const w = world();
    const response = await call(w, "PUT", "/accounts/a1/workers/scripts/x", { body: new Uint8Array(256 * 1024), contentType: "application/octet-stream" });
    expect(response.status).toBe(200);
    expect(w.sent[0]?.body.length).toBe(256 * 1024);
  });

  it("answers 503 when Cloudflare cannot be reached", async () => {
    const w = world();
    w.deps = { ...w.deps, fetch: async () => { throw new Error("down"); } };
    expect((await call(w, "GET", "/user")).status).toBe(503);
  });
});

describe("cloudflare proxy preflight", () => {
  it("answers OPTIONS with the proxy's methods and headers, without a bearer or upstream call", async () => {
    const w = world();
    const response = await call(w, "OPTIONS", "/accounts/a1/workers/scripts/x", { auth: null });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    const methods = response.headers.get("access-control-allow-methods") ?? "";
    for (const method of ["GET", "POST", "PUT", "DELETE"]) { expect(methods).toContain(method); }
    expect(response.headers.get("access-control-allow-headers")).toBe("authorization, content-type");
    expect(w.sent).toEqual([]);
  });
});
