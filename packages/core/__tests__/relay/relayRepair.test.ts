/** Pins the relay's address repair: a workers.dev address turned off is turned on again, a deleted Worker and a foreign address are named. */
import { CloudflareApiError, createCloudflareClient, parseWorkersDevUrl, repairRelayAddress } from "../../src/relay/index";
import { recordingLogger } from "./fakeCloudflare";

const RELAY_URL = "https://ls-abcdefghijkl.lab.workers.dev";

interface FakeState { accounts: { id: string; subdomain?: string }[]; scripts: Record<string, boolean>; calls: string[] }

function fakeApi(state: FakeState): typeof fetch {
  const envelope = (status: number, result: unknown) => new Response(JSON.stringify({ success: status < 400, result, errors: [] }), { status });
  const failure = (status: number, code: number, message: string) =>
    new Response(JSON.stringify({ success: false, result: null, errors: [{ code, message }] }), { status });
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace("/client/v4", "");
    const method = init?.method ?? "GET";
    state.calls.push(`${method} ${path}`);
    if (method === "GET" && path === "/accounts") return envelope(200, state.accounts.map(({ id }) => ({ id, name: id })));
    const subdomain = /^\/accounts\/([^/]+)\/workers\/subdomain$/.exec(path);
    if (subdomain) {
      const account = state.accounts.find(({ id }) => id === subdomain[1]);
      return account?.subdomain ? envelope(200, { subdomain: account.subdomain }) : failure(404, 10007, "no subdomain");
    }
    const script = /^\/accounts\/[^/]+\/workers\/scripts\/([^/]+)\/subdomain$/.exec(path);
    if (script) {
      const name = script[1]!;
      if (!(name in state.scripts)) return failure(404, 10007, "workers.api.error.script_not_found");
      if (method === "POST") { state.scripts[name] = (JSON.parse(String(init?.body)) as { enabled: boolean }).enabled; return envelope(200, null); }
      return envelope(200, { enabled: state.scripts[name], previews_enabled: false });
    }
    return failure(403, 10000, "Authentication error");
  }) as typeof fetch;
}

const clientOf = (state: FakeState) => createCloudflareClient({ token: "tok", fetch: fakeApi(state), logger: recordingLogger() });

describe("relay address repair", () => {
  it("reads the Worker and the account subdomain of a workers.dev address, and nothing else", () => {
    expect(parseWorkersDevUrl(RELAY_URL)).toEqual({ workerName: "ls-abcdefghijkl", subdomain: "lab" });
    expect(parseWorkersDevUrl("https://labshelf.org/")).toBeUndefined();
    expect(parseWorkersDevUrl("http://ls-a.lab.workers.dev")).toBeUndefined();
    expect(parseWorkersDevUrl("https://a.b.lab.workers.dev")).toBeUndefined();
  });

  it("turns the address back on when it is off, in the account that owns the subdomain", async () => {
    const state: FakeState = { accounts: [{ id: "other" }, { id: "acc", subdomain: "lab" }], scripts: { "ls-abcdefghijkl": false }, calls: [] };
    await expect(repairRelayAddress(clientOf(state), RELAY_URL)).resolves.toEqual({ kind: "reEnabled", accountId: "acc", workerName: "ls-abcdefghijkl" });
    expect(state.scripts["ls-abcdefghijkl"]).toBe(true);
    expect(state.calls).toContain("POST /accounts/acc/workers/scripts/ls-abcdefghijkl/subdomain");
  });

  it("changes nothing when the address is already on", async () => {
    const state: FakeState = { accounts: [{ id: "acc", subdomain: "lab" }], scripts: { "ls-abcdefghijkl": true }, calls: [] };
    await expect(repairRelayAddress(clientOf(state), RELAY_URL, "acc")).resolves.toMatchObject({ kind: "enabled" });
    expect(state.calls.some((call) => call.startsWith("POST"))).toBe(false);
    expect(state.calls).not.toContain("GET /accounts");
  });

  it("names a deleted Worker as missing", async () => {
    const state: FakeState = { accounts: [{ id: "acc", subdomain: "lab" }], scripts: {}, calls: [] };
    await expect(repairRelayAddress(clientOf(state), RELAY_URL)).resolves.toEqual({ kind: "missing", accountId: "acc", workerName: "ls-abcdefghijkl" });
  });

  it("answers notOwned when no account of the token serves the subdomain, or for another address", async () => {
    const state: FakeState = { accounts: [{ id: "acc", subdomain: "elsewhere" }], scripts: { "ls-abcdefghijkl": false }, calls: [] };
    await expect(repairRelayAddress(clientOf(state), RELAY_URL)).resolves.toEqual({ kind: "notOwned" });
    await expect(repairRelayAddress(clientOf(state), "https://relay.example.org/")).resolves.toEqual({ kind: "notOwned" });
  });

  it("throws the API refusal when the token cannot list the accounts", async () => {
    const refusing = createCloudflareClient({ token: "tok", logger: recordingLogger(), fetch: (async () =>
      new Response(JSON.stringify({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }), { status: 403 })) as typeof fetch });
    await expect(repairRelayAddress(refusing, RELAY_URL)).rejects.toBeInstanceOf(CloudflareApiError);
  });
});
