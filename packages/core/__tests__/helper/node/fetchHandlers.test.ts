// Pins the Helper fetchUrl for site sockets: the fixed host allowlist, GET over https only, no cookies, a timeout and the body cap.
import { describe, expect, it, jest } from "@jest/globals";

import { PROTOCOL_VERSION, type ToHelperMessage, type ToPageMessage } from "../../../src/helper/helperMessages.js";
import { parseHelperMessage } from "../../../src/helper/parseHelperMessage.js";
import { createFetchHandlers, MAX_FETCH_BYTES } from "../../../src/helper/node/fetchHandlers.js";
import { COMPANION_FETCH_HOSTS } from "../../../src/metadata/companionHosts.js";

const logger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) } as never;

function fetchUrl(url: string, method?: string): ToHelperMessage {
  return { v: PROTOCOL_VERSION, id: "f1", type: "fetchUrl", url, ...(method ? { method } : {}) } as ToHelperMessage;
}

async function run(message: ToHelperMessage, fetchFn: typeof fetch): Promise<Array<{ message: ToPageMessage; payload?: Uint8Array }>> {
  const sent: Array<{ message: ToPageMessage; payload?: Uint8Array }> = [];
  await createFetchHandlers({ fetch: fetchFn, logger }).fetchUrl!(message, (m, payload) => { sent.push({ message: m, payload }); });
  return sent;
}

describe("fetchHandlers", () => {
  it("8.3b refuses a host outside the allowlist, a non-GET method and an http URL without fetching", async () => {
    const fetchFn = jest.fn() as unknown as typeof fetch;
    for (const message of [fetchUrl("https://evil.example/x"), fetchUrl("https://export.arxiv.org/api/query", "POST"), fetchUrl("http://export.arxiv.org/api/query"), fetchUrl("https://api.openai.com/v1/models")]) {
      const [reply] = await run(message, fetchFn);
      expect(reply?.message).toMatchObject({ type: "error", id: "f1", code: "invalid-field" });
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("8.3b fetches a listed https host with GET, no cookies, and sends the body with its status", async () => {
    expect(COMPANION_FETCH_HOSTS.has("export.arxiv.org")).toBe(true);
    const fetchFn = jest.fn(async () => new Response("<feed/>", { status: 200, headers: { "content-type": "application/atom+xml" } })) as unknown as typeof fetch;
    const sent = await run(fetchUrl("https://export.arxiv.org/api/query?id_list=1706.03762"), fetchFn);
    const init = (fetchFn as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls[0]![1];
    expect(init).toMatchObject({ method: "GET", credentials: "omit" });
    expect(init.signal).toBeDefined();
    const last = sent.at(-1)!;
    expect(last.message).toMatchObject({ type: "fetchUrlResult", status: 200, contentType: "application/atom+xml", done: true });
    expect(new TextDecoder().decode(Buffer.concat(sent.map((s) => s.payload ?? new Uint8Array())))).toBe("<feed/>");
  });

  it("8.3b refuses a body over the cap", async () => {
    const big = new Uint8Array(MAX_FETCH_BYTES + 1);
    const fetchFn = jest.fn(async () => new Response(big, { status: 200 })) as unknown as typeof fetch;
    const sent = await run(fetchUrl("https://dblp.org/search/publ/api?q=x"), fetchFn);
    expect(sent.at(-1)?.message).toMatchObject({ type: "error", code: "limit" });
  });

  it("8.3b parses fetchUrl and fetchUrlResult strictly", () => {
    expect(parseHelperMessage({ v: PROTOCOL_VERSION, id: "a", type: "fetchUrl", url: "https://dblp.org/x" }, "toHelper").ok).toBe(true);
    expect(parseHelperMessage({ v: PROTOCOL_VERSION, id: "a", type: "fetchUrl", url: 3 }, "toHelper").ok).toBe(false);
    expect(parseHelperMessage({ v: PROTOCOL_VERSION, id: "a", type: "fetchUrlResult", status: 200, url: "https://dblp.org/x", bytes: 3, done: true }, "toPage").ok).toBe(true);
    expect(parseHelperMessage({ v: PROTOCOL_VERSION, id: "a", type: "fetchUrlResult", status: 200, url: "https://dblp.org/x", bytes: 3 }, "toPage").ok).toBe(false);
  });
});
