// The browser's relay account: the workflow (tab sign-in, deploy, one page at a time, restart, retry, disconnect), its IndexedDB store and the start-up relay update.
import "fake-indexeddb/auto";
import { CLOUDFLARE_REDIRECT_URI, type ILogger, type RelayAccount } from "@labshelf/core";
import { installFakeLocks } from "../support/fakeLocks";
import { fakeRelayCloud, isScriptUpload, RELAY_URL, type FakeRelayCloud } from "./fakeRelayCloud";

type UpdatedListener = (tabId: number, change: { url?: string }, tab: { id?: number; url?: string }) => void;
type RemovedListener = (tabId: number) => void;

const mockUpdated = new Set<UpdatedListener>();
const mockRemoved = new Set<RemovedListener>();
/** What the owner does in the sign-in tab once it opens. */
let mockTabAction: "allow" | "close" = "allow";
let mockTabs = 0;
const mockCreate = jest.fn(async ({ url }: { url: string }) => {
  mockTabs += 1;
  const tabId = mockTabs;
  setImmediate(() => {
    if (mockTabAction === "close") { for (const l of [...mockRemoved]) { l(tabId); } return; }
    const state = new URL(url).searchParams.get("state") ?? "";
    const redirect = `${CLOUDFLARE_REDIRECT_URI}?code=c${tabId}&state=${state}`;
    for (const l of [...mockUpdated]) { l(tabId, { url: redirect }, { id: tabId, url: redirect }); }
  });
  return { id: tabId, url };
});
const mockPermissionRequest = jest.fn(async (_request: { origins: string[] }) => true);

/** Whether the page under test runs on the website (it reads bx.site through platform/extensionPort). */
let mockOnSite = false;
jest.mock("../../src/platform/extensionPort", () => ({
  ...jest.requireActual("../../src/platform/extensionPort"),
  runsOnSite: () => mockOnSite,
}));

jest.mock("../../src/platform", () => ({
  bx: {
    secrets: (() => {
      const values = new Map<string, unknown>();
      return {
        read: async (key: string) => values.get(key),
        write: async (key: string, value: unknown) => { values.set(key, value); },
        remove: async (key: string) => { values.delete(key); },
      };
    })(),
    permissions: { request: (request: { origins: string[] }) => mockPermissionRequest(request) },
    tabs: {
      create: (options: { url: string }) => mockCreate(options),
      remove: async () => undefined,
      onUpdated: { addListener: (l: UpdatedListener) => mockUpdated.add(l), removeListener: (l: UpdatedListener) => mockUpdated.delete(l) },
      onRemoved: { addListener: (l: RemovedListener) => mockRemoved.add(l), removeListener: (l: RemovedListener) => mockRemoved.delete(l) },
    },
  },
}));

import { createBrowserRelayAccount, openBrowserRelayAccountStore, RelayAccountBusyError, RelaySignInCancelledError, updateOwnRelayOnStart } from "../../src/relay";
import { createRelayAccountSlot } from "../../src/relay/account";

beforeAll(() => {
  installFakeLocks();
  (globalThis as { RELAY_WORKER_SCRIPT?: string }).RELAY_WORKER_SCRIPT = "export default { fetch() {} }";
  (globalThis as { SHARE_WORKER_SCRIPT?: string }).SHARE_WORKER_SCRIPT = "export default { fetch() {} }";
});

describe("browser relay account", () => {
  const logger: ILogger = { log: async () => undefined, error: async () => undefined };
  let cloud: FakeRelayCloud;
  let events: string[];

  function account() {
    return createBrowserRelayAccount({
      logger, fetch: cloud.fetch,
      chooseAccount: async () => { throw new Error("one account needs no choice"); },
      offerToShares: async () => { events.push("offer"); },
      withdrawFromShares: async () => undefined,
      confirmSignInAgain: async () => true,
    });
  }

  const slots = async () => [await createRelayAccountSlot("account").get(), await createRelayAccountSlot("tokens").get()];
  const kvCreations = () => cloud.requests.filter((r) => r.startsWith("POST ") && r.endsWith("/storage/kv/namespaces")).length;

  beforeEach(() => {
    jest.clearAllMocks();
    mockTabAction = "allow";
    mockOnSite = false;
    cloud = fakeRelayCloud();
    events = [];
  });

  afterEach(async () => {
    await createRelayAccountSlot("account").delete();
    await createRelayAccountSlot("tokens").delete();
  });

  it("signs in through a tab, deploys, stores the account and offers it to the shares once", async () => {
    const relay = account();
    expect(await relay.connect()).toBe(cloud.relayUrl());
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(cloud.requests.some(isScriptUpload)).toBe(true);
    expect(events).toEqual(["offer"]);
    expect(await relay.status()).toEqual({ relayUrl: cloud.relayUrl() });
  });

  const LOOPBACK_REFUSED = "LabShelf needs access to 127.0.0.1 to finish signing in to Cloudflare. "
    + "Allow it in the add-on's site access settings and try again.";

  it("asks for access to the loopback redirect before opening the sign-in tab", async () => {
    await account().connect();
    expect(mockPermissionRequest).toHaveBeenCalledWith({ origins: ["http://127.0.0.1/*"] });
    expect(mockPermissionRequest.mock.invocationCallOrder[0]).toBeLessThan(mockCreate.mock.invocationCallOrder[0] ?? 0);
  });

  it("fails at once without a tab when the owner refuses access to the loopback redirect", async () => {
    mockPermissionRequest.mockResolvedValueOnce(false);
    await expect(account().connect()).rejects.toThrow(LOOPBACK_REFUSED);
    expect(mockCreate).not.toHaveBeenCalled();
    expect(cloud.requests).toEqual([]);
  });

  it("refuses a second connect while another page holds the lifecycle lock", async () => {
    let release = (): void => undefined;
    const held = navigator.locks.request("labshelf:relay-account:lifecycle", {}, () => new Promise<void>((r) => { release = r; }));
    await expect(account().connect()).rejects.toBeInstanceOf(RelayAccountBusyError);
    expect(mockCreate).not.toHaveBeenCalled();
    expect(cloud.requests).toEqual([]);
    release();
    await held;
  });

  it("returns the stored relay without a sign-in when already connected", async () => {
    await account().connect();
    mockCreate.mockClear();
    cloud.requests.length = 0;
    expect(await account().connect()).toBe(cloud.relayUrl());
    expect(mockCreate).not.toHaveBeenCalled();
    expect(cloud.requests).toEqual([]);
  });

  it("leaves no tokens or account when the owner closes the sign-in tab", async () => {
    mockTabAction = "close";
    await expect(account().connect()).rejects.toBeInstanceOf(RelaySignInCancelledError);
    expect(await slots()).toEqual([undefined, undefined]);
    expect(cloud.requests).toEqual([]);
  });

  it("refreshes an expired access token once after a restart, then disconnects", async () => {
    await account().connect();
    const tokens = JSON.parse((await createRelayAccountSlot("tokens").get()) ?? "{}") as Record<string, unknown>;
    await createRelayAccountSlot("tokens").store(JSON.stringify({ ...tokens, expiresAt: 0 }));
    cloud.requests.length = 0;
    expect(await account().disconnect()).toEqual({ relayUrl: cloud.relayUrl() });
    expect(cloud.requests.filter((r) => r.endsWith("/oauth2/token"))).toHaveLength(1);
    expect(cloud.requests.some((r) => r.startsWith("DELETE "))).toBe(true);
  });

  it("refreshes through dash.cloudflare.com in the extension", async () => {
    await account().connect();
    const tokens = JSON.parse((await createRelayAccountSlot("tokens").get()) ?? "{}") as Record<string, unknown>;
    await createRelayAccountSlot("tokens").store(JSON.stringify({ ...tokens, expiresAt: 0 }));
    cloud.requests.length = 0;
    await account().disconnect();
    expect(cloud.requests.filter((r) => r.endsWith("/oauth2/token"))).toEqual(["POST https://dash.cloudflare.com/oauth2/token"]);
    expect(cloud.requests.some((r) => r.includes("labshelf.org"))).toBe(false);
  });

  it("refreshes through labshelf.org/api/oauth/token on the site, never dash.cloudflare.com", async () => {
    await account().connect();
    const tokens = JSON.parse((await createRelayAccountSlot("tokens").get()) ?? "{}") as Record<string, unknown>;
    await createRelayAccountSlot("tokens").store(JSON.stringify({ ...tokens, expiresAt: 0 }));
    mockOnSite = true;
    // The site's fetch: dash.cloudflare.com sends no CORS header, so a direct call fails; the proxy forwards to it.
    const forwarded: URLSearchParams[] = [];
    const siteFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://dash.cloudflare.com/oauth2/token") { throw new TypeError("blocked by CORS"); }
      if (url === "https://labshelf.org/api/oauth/token") {
        forwarded.push(new URLSearchParams(String(init?.body)));
        return cloud.fetch("https://dash.cloudflare.com/oauth2/token", init);
      }
      return cloud.fetch(input, init);
    }) as typeof fetch;
    const relay = createBrowserRelayAccount({
      logger, fetch: siteFetch, chooseAccount: async () => undefined, offerToShares: async () => undefined,
      withdrawFromShares: async () => undefined, confirmSignInAgain: async () => true,
    });
    expect(await relay.disconnect()).toEqual({ relayUrl: cloud.relayUrl() });
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0]?.get("grant_type")).toBe("refresh_token");
    expect(forwarded[0]?.get("refresh_token")).toBe(tokens.refreshToken);
  });

  it("reuses the KV namespace when a deploy that failed is retried", async () => {
    cloud.failScriptUpload = true;
    await expect(account().connect()).rejects.toThrow();
    expect(await slots()).toEqual([undefined, undefined]);
    cloud.failScriptUpload = false;
    expect(await account().connect()).toBe(cloud.relayUrl());
    // One namespace per title: the relay's from the failed attempt is reused, the share Worker's is new.
    expect(kvCreations()).toBe(2);
  });

  it("withdraws the relay from the shares before deleting it, then forgets the credentials", async () => {
    const relay = account();
    await relay.connect();
    cloud.requests.length = 0;
    const firstDelete = (): number => cloud.requests.findIndex((r) => r.startsWith("DELETE "));
    const withdrawnBefore: number[] = [];
    const watched = createBrowserRelayAccount({
      logger, fetch: cloud.fetch, chooseAccount: async () => undefined, offerToShares: async () => undefined, confirmSignInAgain: async () => true,
      withdrawFromShares: async () => { withdrawnBefore.push(firstDelete()); },
    });
    await watched.disconnect();
    expect(withdrawnBefore).toEqual([-1]);
    expect(firstDelete()).toBeGreaterThanOrEqual(0);
    expect(await relay.status()).toBeUndefined();
    expect(await slots()).toEqual([undefined, undefined]);
  });
});

describe("browser relay account store", () => {
  const logger: ILogger = { log: async () => undefined, error: async () => undefined };
  const account: RelayAccount = {
    accountId: "acc", relayUrl: "https://labshelf-relay.example.workers.dev", ownerSecret: "secret", kvNamespaceId: "kv",
    workerName: "ls-abcdefgh2345", shareWorker: { name: "ls-sharewrkr234", url: "https://ls-sharewrkr234.example.workers.dev", ownerSecret: "share", kvNamespaceId: "kv-2" },
    credential: { kind: "oauth" },
  } as RelayAccount;

  afterEach(async () => { await openBrowserRelayAccountStore(logger).forget(); });

  it("reads back the saved account", async () => {
    const store = openBrowserRelayAccountStore(logger);
    await store.save(account);
    expect(await store.get()).toEqual(account);
  });

  it("ignores account text that does not parse", async () => {
    const store = openBrowserRelayAccountStore(logger);
    await store.save(account);
    await createRelayAccountSlot("account").store("{");
    expect(await store.get()).toBeUndefined();
  });

  it("forgets the account and the tokens", async () => {
    const store = openBrowserRelayAccountStore(logger);
    await store.save(account);
    await store.tokens.store("{\"accessToken\":\"at\"}");
    await store.forget();
    expect(await store.get()).toBeUndefined();
    expect(await store.tokens.get()).toBeUndefined();
  });

  it("shares the data between two pages' stores", async () => {
    await openBrowserRelayAccountStore(logger).save(account);
    await openBrowserRelayAccountStore(logger).tokens.store("t");
    const other = openBrowserRelayAccountStore(logger);
    expect(await other.get()).toEqual(account);
    expect(await other.tokens.get()).toBe("t");
  });

  it("runs refreshes one at a time", async () => {
    const store = openBrowserRelayAccountStore(logger);
    const order: string[] = [];
    let release!: () => void;
    const first = store.refreshLock.run(async () => { order.push("a"); await new Promise<void>((r) => { release = r; }); order.push("a done"); });
    const second = openBrowserRelayAccountStore(logger).refreshLock.run(async () => { order.push("b"); });
    await new Promise((r) => setTimeout(r, 0));
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["a", "a done", "b"]);
  });
});

describe("update own relay on start", () => {
  const logger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) } satisfies ILogger;
  const account: RelayAccount = {
    credential: { kind: "oauth" }, accountId: "acc", relayUrl: RELAY_URL, ownerSecret: "secret", kvNamespaceId: "kv-1",
    workerName: "ls-abcdefgh2345", shareWorker: { name: "ls-sharewrkr234", url: "https://ls-sharewrkr234.example.workers.dev", ownerSecret: "share", kvNamespaceId: "kv-2" },
  };
  let cloud: FakeRelayCloud;
  const realFetch = globalThis.fetch;

  const shares = { offerToShares: async () => undefined, withdrawFromShares: async () => undefined };

  async function connectedWith(refreshToken: string): Promise<void> {
    await openBrowserRelayAccountStore(logger).save(account);
    await createRelayAccountSlot("tokens").store(JSON.stringify({ accessToken: "at-old", refreshToken, expiresAt: 0 }));
  }

  beforeEach(() => {
    jest.clearAllMocks();
    cloud = fakeRelayCloud();
    globalThis.fetch = cloud.fetch;
  });

  afterEach(async () => {
    globalThis.fetch = realFetch;
    await openBrowserRelayAccountStore(logger).forget();
  });

  it("makes no request when no account is connected", async () => {
    await updateOwnRelayOnStart(logger, shares);
    expect(cloud.requests).toEqual([]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("uploads the bundled Worker over an older relay build", async () => {
    cloud.liveRefreshToken = "rt-live";
    await connectedWith("rt-live");
    cloud.workerBuild = "0.0.1";
    await updateOwnRelayOnStart(logger, shares);
    expect(cloud.requests.some(isScriptUpload)).toBe(true);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("opens no sign-in tab when Cloudflare refuses the refresh, and logs the failure", async () => {
    cloud.liveRefreshToken = "rt-live";
    await connectedWith("rt-revoked");
    cloud.workerBuild = "0.0.1";
    await updateOwnRelayOnStart(logger, shares);
    expect(mockCreate).not.toHaveBeenCalled();
    expect(cloud.requests.some(isScriptUpload)).toBe(false);
    expect(logger.error).toHaveBeenCalledWith("relay", expect.objectContaining({ code: "invalid_grant" }), expect.anything());
  });
});
