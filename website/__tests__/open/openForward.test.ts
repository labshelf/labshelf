// Pins the /open/ alias of the app: a popup sign-in return is handed back and closed, a Mirror code is exchanged and the page forwards to
// /app/ with the Mirror source (the token in sessionStorage, never the URL), and any other visit forwards to /app/.
import { beginSignIn } from "../../src/open/signIn";
import { APP_MIRROR_URL, APP_URL, MIRROR_TOKEN_KEY, forwardOpen } from "../../src/open/forward";

const REDIRECT = "https://labshelf.org/open/";
const ACCESS_TOKEN = "cf-access-token-0123456789";

class FakeStorage {
  private map = new Map<string, string>();
  get length(): number { return this.map.size; }
  key(index: number): string | null { return [...this.map.keys()][index] ?? null; }
  getItem(key: string): string | null { return this.map.get(key) ?? null; }
  setItem(key: string, value: string): void { this.map.set(key, String(value)); }
  removeItem(key: string): void { this.map.delete(key); }
  clear(): void { this.map.clear(); }
  values(): string[] { return [...this.map.values()]; }
}

/** A Location that records how the page was sent on: replace and assign apart. */
class FakeLocation {
  readonly replaced: string[] = [];
  readonly assigned: string[] = [];
  private current: URL;
  constructor(href: string) { this.current = new URL(href); }
  get href(): string { return this.current.href; }
  get origin(): string { return this.current.origin; }
  get pathname(): string { return this.current.pathname; }
  get search(): string { return this.current.search; }
  get hash(): string { return this.current.hash; }
  assign(url: string | URL): void { this.assigned.push(String(url)); }
  replace(url: string | URL): void { this.replaced.push(String(url)); }
}

const okFetch = (calls: string[] = []) => (async (input: RequestInfo | URL) => {
  calls.push(String(input));
  return new Response(JSON.stringify({ access_token: ACCESS_TOKEN, token_type: "bearer" }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

const noFetch = (async () => { throw new Error("no request expected"); }) as typeof fetch;

function setup(href: string, storage = new FakeStorage()) {
  const location = new FakeLocation(href);
  const posted: unknown[] = [];
  let closed = 0;
  const env = {
    location: location as unknown as Location,
    storage: storage as unknown as Storage,
    fetch: noFetch,
    close: () => { closed += 1; },
    channel: () => ({ postMessage: (message: unknown) => { posted.push(message); }, close: () => undefined }),
  };
  return { env, location, storage, posted, closed: () => closed };
}

/** A storage where a Mirror sign-in was begun, and the state it sent. */
async function begun(): Promise<{ storage: FakeStorage; state: string }> {
  const storage = new FakeStorage();
  const start = new FakeLocation(REDIRECT);
  await beginSignIn({ storage: storage as unknown as Storage, location: start as unknown as Location });
  return { storage, state: new URL(start.assigned[0]!).searchParams.get("state") ?? "" };
}

describe("forwardOpen", () => {
  it("9.2b forwards /open/ without parameters to /app/", async () => {
    const t = setup(REDIRECT);
    expect(await forwardOpen(t.env)).toBe("app");
    expect(t.location.replaced).toEqual([APP_URL]);
    expect(APP_URL).toBe("/app/");
    expect(t.closed()).toBe(0);
  });

  it("9.2b forwards with location.replace, so Back does not return to /open/", async () => {
    const t = setup(REDIRECT);
    await forwardOpen(t.env);
    expect(t.location.assigned).toEqual([]);
  });

  it("9.2b hands a popup state back on BroadcastChannel, closes and does not forward", async () => {
    const t = setup(`${REDIRECT}?code=c1&state=popup.abc`);
    expect(await forwardOpen(t.env)).toBe("popup");
    expect(t.posted).toEqual([{ code: "c1", state: "popup.abc" }]);
    expect(t.closed()).toBe(1);
    expect(t.location.replaced).toEqual([]);
    expect(t.storage.values()).toEqual([]);
  });

  it("9.2b exchanges a Mirror code and forwards to /app/ with the Mirror source", async () => {
    const { storage, state } = await begun();
    const calls: string[] = [];
    const t = setup(`${REDIRECT}?code=the-code&state=${encodeURIComponent(state)}`, storage);
    expect(await forwardOpen({ ...t.env, fetch: okFetch(calls) })).toBe("mirror");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("/api/oauth/token");
    expect(t.location.replaced).toEqual([APP_MIRROR_URL]);
    expect(APP_MIRROR_URL).toBe("/app/?source=mirror");
    expect(t.posted).toEqual([]);
  });

  it("9.2b hands the access token to /app/ in sessionStorage, never in the URL", async () => {
    const { storage, state } = await begun();
    const t = setup(`${REDIRECT}?code=the-code&state=${encodeURIComponent(state)}`, storage);
    await forwardOpen({ ...t.env, fetch: okFetch() });
    expect(storage.getItem(MIRROR_TOKEN_KEY)).toBe(ACCESS_TOKEN);
    expect(t.location.replaced.join("")).not.toContain(ACCESS_TOKEN);
    expect(t.location.replaced.join("")).not.toContain("the-code");
  });

  it("9.2b forgets the PKCE verifier and state once the code is exchanged", async () => {
    const { storage, state } = await begun();
    const t = setup(`${REDIRECT}?code=the-code&state=${encodeURIComponent(state)}`, storage);
    await forwardOpen({ ...t.env, fetch: okFetch() });
    expect(storage.values()).toEqual([ACCESS_TOKEN]);
  });

  it("9.2b a refused or unexpected return neither forwards nor stores a token", async () => {
    const { storage, state } = await begun();
    const t = setup(`${REDIRECT}?error=access_denied&state=${encodeURIComponent(state)}`, storage);
    await expect(forwardOpen({ ...t.env, fetch: okFetch() })).rejects.toThrow();
    expect(t.location.replaced).toEqual([]);
    expect(storage.getItem(MIRROR_TOKEN_KEY)).toBeNull();
  });

  it("9.2b a code with no sign-in begun in this tab is an error, not a forward", async () => {
    const t = setup(`${REDIRECT}?code=x&state=y`);
    await expect(forwardOpen({ ...t.env, fetch: okFetch() })).rejects.toThrow();
    expect(t.location.replaced).toEqual([]);
  });
});
