// Pins POST /api/relay/repair of documents/contracts/directory.md: the caller's own relay's workers.dev address is turned back on through the Cloudflare API, and only a state goes back.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { generateIdentity, publicKeys } from "@labshelf/core";

import { handleDirectoryRequest, type D1Database, type DirectoryDeps, type DirectoryEnv } from "../../src/directory/index";

const ORIGIN = "https://labshelf.org";
const PATH = "/api/relay/repair";
const T0 = Date.UTC(2026, 10, 2, 10, 0, 0);
const EMAIL = "alice@example.org";
const RELAY = "https://ls-abcdefghijkl.lab.workers.dev";
const WORKER = "ls-abcdefghijkl";

type Sqlite = typeof import("node:sqlite");

/** A D1 stand-in over an in-memory SQLite that runs the shipped migration. */
function fakeD1(): D1Database {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as Sqlite;
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(join(__dirname, "../../migrations/0001_directory.sql"), "utf8"));
  type Arg = string | number | null;
  const statement = (sql: string, args: Arg[]) => ({
    bind: (...next: Arg[]) => statement(sql, next),
    first: async <T>() => (db.prepare(sql).get(...args) ?? null) as T | null,
    all: async <T>() => ({ results: db.prepare(sql).all(...args) as T[] }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
  });
  return { prepare: (sql: string) => statement(sql, []) } as D1Database;
}

interface World {
  env: DirectoryEnv;
  deps: DirectoryDeps;
  /** The token that may administer Workers; any other known token is read-only. */
  admin: string;
  /** Whether the relay's address is on; undefined when the Worker does not exist. */
  enabled: boolean | undefined;
  calls: string[];
}

const envelope = (status: number, result: unknown) => Response.json({ success: status < 400, result, errors: [] }, { status });
const failure = (status: number) => Response.json({ success: false, result: null, errors: [{ code: 10000, message: "Authentication error" }] }, { status });

async function world(): Promise<World> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  const w: World = {
    env: { DB: fakeD1(), DIRECTORY_SECRET: "directory-secret-for-tests", DIRECTORY_SIGNING_KEY: pkcs8 },
    deps: undefined as unknown as DirectoryDeps,
    admin: "cf-admin",
    enabled: false,
    calls: [],
  };
  w.deps = {
    now: () => T0,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname.replace("/client/v4", "");
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
      w.calls.push(`${request.method} ${path}`);
      if (path === "/user") {
        return token === w.admin || token === "cf-readonly" ? envelope(200, { id: "u", email: EMAIL }) : failure(403);
      }
      if (token !== w.admin) { return failure(403); }
      if (path === "/accounts") { return envelope(200, [{ id: "acc", name: "acc" }]); }
      if (path === "/accounts/acc/workers/subdomain") { return envelope(200, { subdomain: "lab" }); }
      if (path === `/accounts/acc/workers/scripts/${WORKER}/subdomain`) {
        if (w.enabled === undefined) { return Response.json({ success: false, result: null, errors: [{ code: 10007, message: "script_not_found" }] }, { status: 404 }); }
        if (request.method === "POST") { w.enabled = (JSON.parse(await request.text()) as { enabled: boolean }).enabled; return envelope(200, null); }
        return envelope(200, { enabled: w.enabled, previews_enabled: false });
      }
      throw new Error(`unexpected fetch ${request.url}`);
    },
  };
  return w;
}

async function register(w: World): Promise<void> {
  const keys = await publicKeys(await generateIdentity());
  const request = new Request(`${ORIGIN}/api/directory/register`, {
    method: "POST",
    headers: { authorization: `Bearer ${w.admin}`, "content-type": "application/json" },
    body: JSON.stringify({ inboxUrl: RELAY, inboxToken: "inbox-token", ...keys }),
  });
  expect((await handleDirectoryRequest(request, w.env, w.deps)).status).toBe(200);
}

async function repair(w: World, token: string | undefined): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
  const headers: Record<string, string> = {};
  if (token !== undefined) { headers.authorization = `Bearer ${token}`; }
  const response = await handleDirectoryRequest(new Request(`${ORIGIN}${PATH}`, { method: "POST", headers }), w.env, w.deps);
  const text = await response.text();
  return { status: response.status, text, json: text ? JSON.parse(text) as Record<string, unknown> : {} };
}

describe("relay repair endpoint", () => {
  it("turns an off address on and answers reEnabled", async () => {
    const w = await world();
    await register(w);
    const answer = await repair(w, w.admin);
    expect(answer).toMatchObject({ status: 200, json: { state: "reEnabled" } });
    expect(w.enabled).toBe(true);
  });

  it("answers enabled and changes nothing when the address is already on", async () => {
    const w = await world();
    await register(w);
    w.enabled = true;
    expect((await repair(w, w.admin)).json).toEqual({ state: "enabled" });
    expect(w.calls.some((call) => call.startsWith("POST /accounts"))).toBe(false);
  });

  it("answers missing when the relay's Worker is gone, without naming the account", async () => {
    const w = await world();
    await register(w);
    w.enabled = undefined;
    const answer = await repair(w, w.admin);
    expect(answer.json).toEqual({ state: "missing" });
    expect(answer.text).not.toContain("acc");
    expect(answer.text).not.toContain(WORKER);
  });

  it("answers forbidden for a token that cannot administer Workers", async () => {
    const w = await world();
    await register(w);
    const answer = await repair(w, "cf-readonly");
    expect(answer).toMatchObject({ status: 200, json: { state: "forbidden" } });
    expect(w.enabled).toBe(false);
  });

  it("answers unauthorized for a refused token and without a token", async () => {
    const w = await world();
    expect((await repair(w, "cf-unknown")).status).toBe(401);
    expect((await repair(w, undefined)).status).toBe(401);
  });

  it("answers not_found for a caller without a registered relay", async () => {
    const w = await world();
    const answer = await repair(w, w.admin);
    expect(answer).toMatchObject({ status: 404, json: { error: "not_found" } });
    expect(w.calls.filter((call) => call !== "GET /user")).toEqual([]);
  });

  it("answers rate_limited after ten calls in an hour", async () => {
    const w = await world();
    await register(w);
    w.enabled = true;
    for (let i = 0; i < 10; i += 1) { expect((await repair(w, w.admin)).status).toBe(200); }
    expect(await repair(w, w.admin)).toMatchObject({ status: 429, json: { error: "rate_limited" } });
  });
});
