// Cloudflare sign-in: in the extension a watched tab (redirect match, cancellation, timeout); on the site a popup to /open/ that hands the
// code back on BroadcastChannel 'labshelf-oauth' (state check, exchange through /api/oauth/token, tokens through the secret store).
import { CloudflareOauthError, CLOUDFLARE_REDIRECT_URI, type ILogger, type RelayAccountStore, type StoredSecret } from "@labshelf/core";

type UpdatedListener = (tabId: number, change: { url?: string }, tab: { id?: number; url?: string }) => void;
type RemovedListener = (tabId: number) => void;

function fakeEvent<L>() {
  const listeners = new Set<L>();
  return {
    listeners,
    addListener: (listener: L) => { listeners.add(listener); },
    removeListener: (listener: L) => { listeners.delete(listener); },
  };
}

const TAB_ID = 7;
const mockUpdated = fakeEvent<UpdatedListener>();
const mockRemoved = fakeEvent<RemovedListener>();
let mockOpenedUrl = "";
const mockCreate = jest.fn(async ({ url }: { url: string }) => { mockOpenedUrl = url; return { id: TAB_ID, url }; });
const mockRemove = jest.fn(async (_tabId: number) => undefined);

const mockSecrets = new Map<string, unknown>();
const mockSecretWrites: string[] = [];
const mockTabs = {
  create: (options: { url: string }) => mockCreate(options),
  remove: (tabId: number) => mockRemove(tabId),
  onUpdated: mockUpdated,
  onRemoved: mockRemoved,
};

// What platform/extensionPort answers to runsOnSite: the extension's bx reports site: false, so the site cases switch it on here.
let mockOnSite = false;
jest.mock("../../src/platform/extensionPort", () => ({
  ...jest.requireActual("../../src/platform/extensionPort"),
  runsOnSite: () => mockOnSite,
}));

jest.mock("../../src/platform", () => ({
  bx: {
    tabs: mockTabs,
    secrets: {
      read: async (key: string) => mockSecrets.get(key),
      write: async (key: string, value: unknown) => { mockSecretWrites.push(key); mockSecrets.set(key, value); },
      remove: async (key: string) => { mockSecrets.delete(key); },
    },
  },
  createBrowserLogger: () => ({ log: async () => undefined, error: async () => undefined }),
}));

import { RelaySignInCancelledError, signIn, signInInPopup, signInInTab, type PopupSignInDeps } from "../../src/relay";
import { createRelayAccountSlot } from "../../src/relay/account";

const logger: ILogger = { log: async () => undefined, error: async () => undefined };

function memorySlot(): StoredSecret & { value?: string } {
  const slot: StoredSecret & { value?: string } = {
    get: async () => slot.value,
    store: async (value) => { slot.value = value; },
    delete: async () => { delete slot.value; },
  };
  return slot;
}

const tokenFetch = jest.fn(async (url: string) => {
  expect(url).toBe("https://dash.cloudflare.com/oauth2/token");
  return new Response(JSON.stringify({ access_token: "at", refresh_token: "rt", expires_in: 3600 }), { status: 200 });
});

let tokens: ReturnType<typeof memorySlot>;
const store = (): RelayAccountStore => ({ tokens } as unknown as RelayAccountStore);

/** Resolves once the sign-in watches its tab. */
async function watching(): Promise<void> {
  while (mockUpdated.listeners.size === 0) { await new Promise((r) => setImmediate(r)); }
}

const stateOf = () => new URL(mockOpenedUrl).searchParams.get("state") ?? "";
const navigate = (tabId: number, url: string) => { for (const l of [...mockUpdated.listeners]) { l(tabId, { url }, { id: tabId, url }); } };
const listenerCount = () => mockUpdated.listeners.size + mockRemoved.listeners.size;

beforeEach(() => {
  jest.clearAllMocks();
  mockOnSite = false;
  mockUpdated.listeners.clear();
  mockRemoved.listeners.clear();
  tokens = memorySlot();
  mockSecrets.clear();
  mockSecretWrites.length = 0;
});

const start = (signal?: AbortSignal) => signInInTab({ store: store(), fetch: tokenFetch as unknown as typeof fetch, logger, signal });

it("stores the tokens, closes the tab and removes its listeners", async () => {
  const done = start();
  await watching();
  navigate(TAB_ID, `${CLOUDFLARE_REDIRECT_URI}?code=abc&state=${stateOf()}`);
  await done;
  expect(JSON.parse(tokens.value ?? "{}")).toMatchObject({ accessToken: "at", refreshToken: "rt" });
  expect(mockRemove).toHaveBeenCalledWith(TAB_ID);
  expect(listenerCount()).toBe(0);
});

it("rejects a redirect with another state before any token request", async () => {
  const done = start();
  await watching();
  navigate(TAB_ID, `${CLOUDFLARE_REDIRECT_URI}?code=abc&state=forged`);
  await expect(done).rejects.toMatchObject({ code: "state_mismatch" });
  expect(tokenFetch).not.toHaveBeenCalled();
  expect(tokens.value).toBeUndefined();
});

it("ignores the redirect in another tab and lookalike addresses", async () => {
  const done = start();
  await watching();
  const query = `?code=abc&state=${stateOf()}`;
  navigate(99, `${CLOUDFLARE_REDIRECT_URI}${query}`);
  navigate(TAB_ID, `http://127.0.0.1:8977/callback${query}`);
  navigate(TAB_ID, `${CLOUDFLARE_REDIRECT_URI}X${query}`);
  navigate(TAB_ID, "not a url");
  await new Promise((r) => setTimeout(r, 0));
  expect(tokenFetch).not.toHaveBeenCalled();
  navigate(TAB_ID, `${CLOUDFLARE_REDIRECT_URI}${query}`);
  await done;
  expect(tokenFetch).toHaveBeenCalledTimes(1);
});

it("reports a cancelled sign-in when the user closes the tab, without closing it again", async () => {
  const done = start();
  await watching();
  for (const l of [...mockRemoved.listeners]) { l(TAB_ID); }
  await expect(done).rejects.toBeInstanceOf(RelaySignInCancelledError);
  expect(mockRemove).not.toHaveBeenCalled();
  expect(listenerCount()).toBe(0);
});

it("reports a cancelled sign-in on abort and closes the tab", async () => {
  const controller = new AbortController();
  const done = start(controller.signal);
  await watching();
  controller.abort();
  await expect(done).rejects.toBeInstanceOf(RelaySignInCancelledError);
  expect(mockRemove).toHaveBeenCalledWith(TAB_ID);
});

it("gives up after 10 minutes", async () => {
  jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask"] });
  try {
    const done = start();
    await watching();
    jest.advanceTimersByTime(10 * 60_000);
    await expect(done).rejects.toThrow("the Cloudflare sign-in did not come back within 10 minutes");
    expect(mockRemove).toHaveBeenCalledWith(TAB_ID);
    expect(listenerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

it("surfaces Cloudflare's refusal with the right state", async () => {
  const done = start();
  await watching();
  navigate(TAB_ID, `${CLOUDFLARE_REDIRECT_URI}?error=access_denied&state=${stateOf()}`);
  const error = await done.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(CloudflareOauthError);
  expect(error).toMatchObject({ code: "access_denied" });
  expect(tokenFetch).not.toHaveBeenCalled();
});

// --- The site: a popup to https://labshelf.org/open/ and the BroadcastChannel hand-back ---

const SITE_REDIRECT = "https://labshelf.org/open/";
const PROXY_URL = "https://labshelf.org/api/oauth/token";

interface FakePopup { url: string; closed: boolean; close(): void }
interface FakeChannel { name: string; onmessage: ((event: { data: unknown }) => void) | null; closed: boolean; close(): void }

function popupHarness(options: { blocked?: number } = {}) {
  let blocked = options.blocked ?? 0;
  const popups: FakePopup[] = [];
  const channels: FakeChannel[] = [];
  const asked = jest.fn(async () => true);
  const proxyFetch = jest.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify({ access_token: "site-at", refresh_token: "site-rt", expires_in: 3600 }), { status: 200 }));
  const deps: PopupSignInDeps = {
    open: (url) => {
      if (blocked > 0) { blocked -= 1; return null; }
      const popup: FakePopup = { url, closed: false, close() { popup.closed = true; } };
      popups.push(popup);
      return popup;
    },
    channel: (name) => {
      const channel: FakeChannel = { name, onmessage: null, closed: false, close() { channel.closed = true; } };
      channels.push(channel);
      return channel;
    },
    askToOpen: asked,
  };
  const broadcast = (data: unknown) => { for (const c of channels) { if (!c.closed) { c.onmessage?.({ data }); } } };
  const popupState = () => new URL(popups[0]?.url ?? "https://x/").searchParams.get("state") ?? "";
  return { deps, popups, channels, asked, proxyFetch, broadcast, popupState };
}

async function popupOpened(h: ReturnType<typeof popupHarness>): Promise<void> {
  while (h.popups.length === 0 || h.channels.length === 0) { await new Promise((r) => setImmediate(r)); }
}

const startPopup = (h: ReturnType<typeof popupHarness>, extra: { signal?: AbortSignal; slot?: StoredSecret } = {}) =>
  signInInPopup({
    store: { tokens: extra.slot ?? tokens } as unknown as RelayAccountStore,
    fetch: h.proxyFetch as unknown as typeof fetch, logger, signal: extra.signal, popup: h.deps,
  });

it("6.3a opens a popup to Cloudflare with redirect_uri https://labshelf.org/open/, the relay scopes and a popup state", async () => {
  const h = popupHarness();
  const done = startPopup(h);
  await popupOpened(h);
  const consent = new URL(h.popups[0]!.url);
  expect(consent.origin + consent.pathname).toBe("https://dash.cloudflare.com/oauth2/auth");
  expect(consent.searchParams.get("redirect_uri")).toBe(SITE_REDIRECT);
  expect(consent.searchParams.get("scope")?.split(" ")).toEqual(expect.arrayContaining(["workers-scripts.admin", "offline_access"]));
  expect(h.popupState()).toMatch(/^popup\.[A-Za-z0-9_-]{16,}$/);
  expect(h.channels[0]!.name).toBe("labshelf-oauth");
  h.broadcast({ state: h.popupState(), code: "the-code" });
  await done;
});

it("6.3a exchanges the handed-back code once through /api/oauth/token with the verifier and stores the tokens through the secret store", async () => {
  const h = popupHarness();
  const done = startPopup(h, { slot: createRelayAccountSlot("tokens") });
  await popupOpened(h);
  const challenge = new URL(h.popups[0]!.url).searchParams.get("code_challenge");
  h.broadcast({ state: h.popupState(), code: "the-code" });
  await done;
  expect(h.proxyFetch).toHaveBeenCalledTimes(1);
  const [url, init] = h.proxyFetch.mock.calls[0]!;
  expect(url).toBe(PROXY_URL);
  expect(init?.method).toBe("POST");
  const form = new URLSearchParams(String(init?.body));
  expect(form.get("grant_type")).toBe("authorization_code");
  expect(form.get("code")).toBe("the-code");
  expect(form.get("redirect_uri")).toBe(SITE_REDIRECT);
  const verifier = form.get("code_verifier") ?? "";
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  expect(Buffer.from(digest).toString("base64url")).toBe(challenge);
  expect(mockSecretWrites.length).toBeGreaterThan(0);
  expect(JSON.parse((await createRelayAccountSlot("tokens").get()) ?? "{}")).toMatchObject({ accessToken: "site-at", refreshToken: "site-rt" });
  expect(h.popups[0]!.closed).toBe(true);
  expect(h.channels.every((c) => c.closed)).toBe(true);
});

it("6.3a signIn uses the popup on the site, where bx has no permissions API", async () => {
  mockOnSite = true;
  const h = popupHarness();
  const done = signIn({ store: store(), fetch: h.proxyFetch as unknown as typeof fetch, logger, popup: h.deps });
  await popupOpened(h);
  expect(mockCreate).not.toHaveBeenCalled();
  h.broadcast({ state: h.popupState(), code: "c" });
  await done;
  expect(JSON.parse(tokens.value ?? "{}")).toMatchObject({ accessToken: "site-at" });
});

it("6.3a a blocked popup asks for a click, then opens it from there", async () => {
  const h = popupHarness({ blocked: 1 });
  const done = startPopup(h);
  await popupOpened(h);
  expect(h.asked).toHaveBeenCalledTimes(1);
  h.broadcast({ state: h.popupState(), code: "c" });
  await done;
});

it("6.3b a blocked popup the owner declines to open rejects as cancelled", async () => {
  const h = popupHarness({ blocked: 1 });
  h.asked.mockResolvedValueOnce(false);
  await expect(startPopup(h)).rejects.toBeInstanceOf(RelaySignInCancelledError);
  expect(h.proxyFetch).not.toHaveBeenCalled();
});

it("6.3b ignores a message with a wrong state or no code", async () => {
  const h = popupHarness();
  const done = startPopup(h);
  await popupOpened(h);
  h.broadcast({ state: "popup.forged", code: "evil" });
  h.broadcast({ state: h.popupState().slice(6), code: "evil" });
  h.broadcast("not an object");
  h.broadcast({ state: h.popupState() });
  await new Promise((r) => setTimeout(r, 0));
  expect(h.proxyFetch).not.toHaveBeenCalled();
  h.broadcast({ state: h.popupState(), code: "good" });
  await done;
  expect(h.proxyFetch).toHaveBeenCalledTimes(1);
  expect(new URLSearchParams(String(h.proxyFetch.mock.calls[0]![1]?.body)).get("code")).toBe("good");
});

it("6.3b surfaces Cloudflare's refusal handed back with the right state", async () => {
  const h = popupHarness();
  const done = startPopup(h);
  await popupOpened(h);
  h.broadcast({ state: h.popupState(), error: "access_denied" });
  await expect(done).rejects.toMatchObject({ code: "access_denied" });
  expect(h.proxyFetch).not.toHaveBeenCalled();
});

it("6.3b keeps waiting when the popup reads as closed: Cloudflare's COOP cuts it off while the owner is still on the consent page", async () => {
  jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask"] });
  try {
    const h = popupHarness();
    const done = startPopup(h);
    await popupOpened(h);
    h.popups[0]!.closed = true;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(h.channels.some((c) => !c.closed)).toBe(true);
    h.broadcast({ state: h.popupState(), code: "the-code" });
    await expect(done).resolves.toBeUndefined();
    expect(h.proxyFetch).toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it("6.3b rejects after 10 minutes without a hand-back and closes the popup", async () => {
  jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask"] });
  try {
    const h = popupHarness();
    const settled = startPopup(h).catch((e: unknown) => e);
    await popupOpened(h);
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(String(await settled)).toContain("did not come back within 10 minutes");
    expect(h.popups[0]!.closed).toBe(true);
    expect(h.channels.every((c) => c.closed)).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

it("6.3b rejects as cancelled on abort and closes the popup", async () => {
  const h = popupHarness();
  const controller = new AbortController();
  const done = startPopup(h, { signal: controller.signal });
  await popupOpened(h);
  controller.abort();
  await expect(done).rejects.toBeInstanceOf(RelaySignInCancelledError);
  expect(h.popups[0]!.closed).toBe(true);
});
