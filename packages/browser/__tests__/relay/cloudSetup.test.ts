// The cloud setup from labshelf.org/app: the order of its steps over fakes, the identity kept once, the Cloudflare proxy the site's fetch
// routes through, and the stored site account forgotten when a computer adopted the Cloudflare account.
import { fingerprint, inboxToken, type ILogger, type RelayAccount, type RelayAccountStore } from "@labshelf/core";
import { forgetAdoptedSiteAccount, siteCloudflareUrl, tokenFetch } from "../../src/relay/account";
import { loadOrCreateIdentity, setUpCloudLibrary, type CloudSetupDeps } from "../../src/relay/cloudSetup";

jest.mock("../../src/platform", () => ({ bx: { secrets: {} }, createBrowserLogger: () => ({}) }));
jest.mock("../../src/platform/extensionPort", () => ({ runsOnSite: () => true }));

const ACCOUNT = { relayUrl: "https://labshelf-relay-a.owner.workers.dev", ownerSecret: "secret-1", credential: { kind: "oauth" } } as RelayAccount;

function logger(): ILogger & { lines: string[] } {
  const lines: string[] = [];
  return { lines, log: async (_level: string, _module: string, message: string, data?: unknown) => { lines.push(`${message} ${JSON.stringify(data ?? {})}`); }, error: async () => undefined } as unknown as ILogger & { lines: string[] };
}

function memorySlot() {
  let value: string | undefined;
  return { get: async () => value, store: async (next: string) => { value = next; }, read: () => value };
}

function fakeDeps(overrides: Partial<CloudSetupDeps> = {}) {
  const calls: string[] = [];
  const registered: unknown[] = [];
  const log = logger();
  const identitySlot = memorySlot();
  const deps: CloudSetupDeps = {
    logger: log,
    progress: (step) => calls.push(`progress:${step}`),
    account: async (publishing) => { calls.push("account"); publishing(); return ACCOUNT; },
    accessToken: async () => "access-1",
    readEmail: async (token) => { calls.push(`email:${token}`); return "owner@example.com"; },
    mirror: () => ({
      putOwner: async (email) => { calls.push(`owner:${email}`); },
      setSettings: async (settings) => { calls.push(`settings:${JSON.stringify(settings)}`); return {} as never; },
    }),
    identity: () => loadOrCreateIdentity(identitySlot),
    directory: (token) => ({ register: async (row) => { calls.push(`register:${token}`); registered.push(row); } }),
    ...overrides,
  };
  return { deps, calls, registered, log, identitySlot };
}

describe("setUpCloudLibrary", () => {
  it("creates, waits, stores the owner, turns cloud-primary on and registers the relay with the identity's keys", async () => {
    const { deps, calls, registered, log } = fakeDeps();
    await expect(setUpCloudLibrary(deps)).resolves.toBe(ACCOUNT.relayUrl);
    expect(calls).toEqual([
      "progress:creating", "account", "progress:publishing", "email:access-1", "progress:registering",
      "owner:owner@example.com", 'settings:{"cloudPrimary":true}', "register:access-1",
    ]);
    const row = registered[0] as { inboxUrl: string; inboxToken: string; encryptionKey: string; signingKey: string };
    expect(row.inboxUrl).toBe(ACCOUNT.relayUrl);
    expect(row.inboxToken).toBe(await inboxToken(ACCOUNT.ownerSecret, await fingerprint(row.encryptionKey, row.signingKey)));
    expect(log.lines.join("\n")).not.toMatch(/secret-1|access-1/);
  });

  it("stops without a write when the owner cancels at the account choice", async () => {
    const { deps, calls } = fakeDeps({ account: async () => undefined });
    await expect(setUpCloudLibrary(deps)).resolves.toBeUndefined();
    expect(calls).toEqual(["progress:creating"]);
  });

  it("fails readably when Cloudflare gives no email, before anything is stored in the relay", async () => {
    const { deps, calls } = fakeDeps({ readEmail: async () => undefined });
    await expect(setUpCloudLibrary(deps)).rejects.toThrow(/email/);
    expect(calls.some((call) => call.startsWith("owner:"))).toBe(false);
  });

  it("a retry after a failed step registers the same identity again", async () => {
    let fail = true;
    const { deps, registered } = fakeDeps();
    const failing: CloudSetupDeps = { ...deps, directory: (token) => ({
      register: async (row) => { if (fail) { fail = false; throw new Error("directory down"); } await deps.directory(token).register(row); },
    }) };
    await expect(setUpCloudLibrary(failing)).rejects.toThrow("directory down");
    await setUpCloudLibrary(failing);
    await setUpCloudLibrary(deps);
    expect((registered[0] as { signingKey: string }).signingKey).toBe((registered[1] as { signingKey: string }).signingKey);
  });
});

describe("loadOrCreateIdentity", () => {
  it("makes the identity once and replaces a malformed record", async () => {
    const slot = memorySlot();
    await loadOrCreateIdentity(slot);
    const first = slot.read();
    await loadOrCreateIdentity(slot);
    expect(slot.read()).toBe(first);
    await slot.store("not json");
    await loadOrCreateIdentity(slot);
    expect(slot.read()).not.toBe("not json");
  });
});

describe("the site's Cloudflare fetch", () => {
  it("sends the API and the token refresh through labshelf.org and leaves other URLs alone", async () => {
    expect(siteCloudflareUrl("https://api.cloudflare.com/client/v4/accounts?page=1")).toBe("https://labshelf.org/api/cloudflare/accounts?page=1");
    expect(siteCloudflareUrl("https://dash.cloudflare.com/oauth2/token")).toBe("https://labshelf.org/api/oauth/token");
    expect(siteCloudflareUrl("https://labshelf-relay-a.owner.workers.dev/mirror/status")).toBe("https://labshelf-relay-a.owner.workers.dev/mirror/status");
    const seen: string[] = [];
    const base = (async (input: RequestInfo | URL) => { seen.push(String(input instanceof Request ? input.url : input)); return new Response("{}"); }) as typeof fetch;
    await tokenFetch(base, () => true)("https://api.cloudflare.com/client/v4/user");
    await tokenFetch(base, () => false)("https://api.cloudflare.com/client/v4/user");
    expect(seen).toEqual(["https://labshelf.org/api/cloudflare/user", "https://api.cloudflare.com/client/v4/user"]);
  });
});

describe("forgetAdoptedSiteAccount", () => {
  const storeWith = (account: RelayAccount | undefined) => {
    const state = { account, forgot: 0 };
    const store = { get: async () => state.account, forget: async () => { state.forgot += 1; state.account = undefined; } } as unknown as RelayAccountStore;
    return { store, state };
  };
  const answering = (status: number, seen: { auth?: string } = {}) => (async (_input: RequestInfo | URL, init?: RequestInit) => {
    seen.auth = new Headers(init?.headers).get("authorization") ?? "";
    return new Response("{}", { status });
  }) as typeof fetch;

  it("forgets the stored account silently when the relay refuses its owner secret", async () => {
    const { store, state } = storeWith(ACCOUNT);
    const seen: { auth?: string } = {};
    const log = logger();
    await expect(forgetAdoptedSiteAccount({ store, fetch: answering(401, seen), logger: log })).resolves.toBe(true);
    expect(seen.auth).toBe("Bearer secret-1");
    expect(state.forgot).toBe(1);
    expect(log.lines.join("\n")).not.toContain("secret-1");
  });

  it("keeps it on any other answer or no answer", async () => {
    for (const doFetch of [answering(200), answering(503), (async () => { throw new TypeError("offline"); }) as typeof fetch]) {
      const { store, state } = storeWith(ACCOUNT);
      await expect(forgetAdoptedSiteAccount({ store, fetch: doFetch, logger: logger() })).resolves.toBe(false);
      expect(state.forgot).toBe(0);
    }
  });
});
