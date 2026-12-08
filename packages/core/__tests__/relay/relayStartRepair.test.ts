// Start-up repair of the owner's relay: an address turned off is turned on, a deleted relay Worker is rotated away, and a deleted
// share Worker is reported without any change.
import { repairOwnRelay, type RelayAccount, type RelayLock, type RotateRelayDeps } from "../../src/relay/index";
import { ACCOUNT } from "./fakeCloudflare";
import { accountWorld, connectedAccount, type World } from "./fakeRelayAccount";

const API = "https://api.cloudflare.com/client/v4";
const RELAY = connectedAccount.workerName;
const SHARE = connectedAccount.shareWorker.name;
const SCRIPT_SUBDOMAIN = new RegExp(`^${API}/accounts/${ACCOUNT}/workers/scripts/([^/]+)/subdomain$`);

/** Each listed Worker's workers.dev address: on, off, or the Worker is gone. Workers not listed are left to the fake world. */
type Scripts = Record<string, "on" | "off" | "missing">;

/** Wraps the world's fetch so the listed Workers answer their subdomain reads and, unless on, Cloudflare's 1042 page. */
function withScripts(world: World, scripts: Scripts): { fetch: typeof fetch; writes: string[] } {
  const writes: string[] = [];
  const inner = world.deps.fetch;
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.startsWith(API) && method !== "GET") { writes.push(`${method} ${url.slice(API.length)}`); }
    const name = SCRIPT_SUBDOMAIN.exec(url)?.[1];
    const state = name === undefined ? undefined : scripts[name];
    if (name !== undefined && state !== undefined) {
      if (state === "missing") {
        return new Response(JSON.stringify({ success: false, errors: [{ code: 10007, message: "workers.api.error.script_not_found" }] }), { status: 404 });
      }
      if (method === "POST") { scripts[name] = (JSON.parse(String(init?.body)) as { enabled: boolean }).enabled ? "on" : "off"; }
      return new Response(JSON.stringify({ success: true, errors: [], result: { enabled: scripts[name] === "on" } }), { status: 200 });
    }
    if (!url.startsWith(API)) {
      const host = new URL(url).hostname.split(".")[0]!;
      if (scripts[host] !== undefined && scripts[host] !== "on") { return new Response("error code: 1042", { status: 404 }); }
    }
    return inner(input, init);
  }) as typeof globalThis.fetch;
  return { fetch, writes };
}

function repairDeps(world: World, fetch: typeof globalThis.fetch): { deps: RotateRelayDeps; calls: string[] } {
  const calls: string[] = [];
  const withLock: RelayLock = async (run) => { calls.push("lock"); return run(); };
  const deps: RotateRelayDeps = {
    ...world.deps, fetch, withLock, script: "export default {}",
    offerToShares: async () => { calls.push("offer"); },
    withdrawFromShares: async (url) => { calls.push(`withdraw ${url}`); },
    updateRegistration: async ({ previousUrl, relayUrl }) => { calls.push(`registration ${previousUrl} -> ${relayUrl}`); },
  };
  return { deps, calls };
}

async function storeAccount(world: World, overrides: Partial<RelayAccount> = {}): Promise<RelayAccount> {
  const account: RelayAccount = { ...connectedAccount, credential: { kind: "token", token: "access-1" }, ...overrides };
  await world.store.save(account);
  return account;
}

const world = () => accountWorld({ existingKvNamespaces: [{ id: "kv-1", title: "labshelf-relay" }] });

describe("repairOwnRelay", () => {
  it("makes no Cloudflare API call when the relay answers", async () => {
    const w = world();
    const account = await storeAccount(w);
    const { fetch, writes } = withScripts(w, { [RELAY]: "on", [SHARE]: "on" });
    const { deps, calls } = repairDeps(w, fetch);

    await expect(repairOwnRelay(deps)).resolves.toBe("healthy");

    expect(writes).toEqual([]);
    expect(w.cloudflare.requests.some((request) => request.path.startsWith("/"))).toBe(false);
    expect(await w.store.get()).toEqual(account);
    expect(calls).toEqual(["lock"]);
  });

  it("turns the relay's address back on, and the relay answers afterwards", async () => {
    const w = world();
    const account = await storeAccount(w);
    const scripts: Scripts = { [RELAY]: "off", [SHARE]: "on" };
    const { fetch, writes } = withScripts(w, scripts);
    const { deps, calls } = repairDeps(w, fetch);

    await expect(repairOwnRelay(deps)).resolves.toBe("reEnabled");

    expect(scripts[RELAY]).toBe("on");
    expect(writes).toEqual([`POST /accounts/${ACCOUNT}/workers/scripts/${RELAY}/subdomain`]);
    expect(await w.store.get()).toEqual(account);
    expect(calls).toEqual(["lock"]);
    await expect(repairOwnRelay(deps)).resolves.toBe("healthy");
  });

  it("rotates to a new relay when Cloudflare no longer has the relay Worker, and moves the registration", async () => {
    const w = world();
    await storeAccount(w);
    const { fetch } = withScripts(w, { [RELAY]: "missing", [SHARE]: "on" });
    const { deps, calls } = repairDeps(w, fetch);

    await expect(repairOwnRelay(deps)).resolves.toBe("rotated");

    const account = (await w.store.get())!;
    expect(account.relayUrl).not.toBe(connectedAccount.relayUrl);
    expect(account.shareWorker).toEqual(connectedAccount.shareWorker);
    expect(account.retiring).toMatchObject({ workerName: RELAY, relayUrl: connectedAccount.relayUrl });
    expect(calls).toEqual(["lock", "offer", `withdraw ${connectedAccount.relayUrl}`, `registration ${connectedAccount.relayUrl} -> ${account.relayUrl}`]);
  });

  it("deletes a pending rotation's relay first, so only the dead relay is left retiring", async () => {
    const w = world();
    const pending = { workerName: "ls-pendingrly23", relayUrl: "https://ls-pendingrly23.lab.workers.dev", ownerSecret: "old-SECRET", kvNamespaceId: "kv-1", retireAfter: w.clock.now() + 1_000 };
    await storeAccount(w, { retiring: pending });
    const { fetch, writes } = withScripts(w, { [RELAY]: "missing", [SHARE]: "on" });
    const { deps } = repairDeps(w, fetch);

    await expect(repairOwnRelay(deps)).resolves.toBe("rotated");

    expect(writes).toContain(`DELETE /accounts/${ACCOUNT}/workers/scripts/${pending.workerName}?force=true`);
    expect((await w.store.get())!.retiring).toMatchObject({ workerName: RELAY, relayUrl: connectedAccount.relayUrl });
  });

  it("reports a deleted share Worker without rotating or deleting anything", async () => {
    const w = world();
    const account = await storeAccount(w);
    const { fetch, writes } = withScripts(w, { [RELAY]: "missing", [SHARE]: "missing" });
    const { deps, calls } = repairDeps(w, fetch);

    await expect(repairOwnRelay(deps)).resolves.toBe("shareWorkerMissing");

    expect(writes).toEqual([]);
    expect(await w.store.get()).toEqual(account);
    expect(calls).toEqual(["lock"]);
  });

  it("leaves a relay whose address is on but which does not answer", async () => {
    const w = world();
    await storeAccount(w);
    const { fetch: base, writes } = withScripts(w, { [SHARE]: "on" });
    const down = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input).startsWith(connectedAccount.relayUrl) ? new Response("bad gateway", { status: 502 }) : base(input, init)) as typeof globalThis.fetch;
    const scripts: Scripts = { [RELAY]: "on" };
    const { fetch } = withScripts({ ...w, deps: { ...w.deps, fetch: down } }, scripts);
    const { deps } = repairDeps(w, fetch);

    await expect(repairOwnRelay(deps)).resolves.toBe("unreachable");
    expect(writes).toEqual([]);
  });

  it("resolves undefined without an account", async () => {
    const w = world();
    const { deps } = repairDeps(w, w.deps.fetch);
    await expect(repairOwnRelay(deps)).resolves.toBeUndefined();
  });
});
