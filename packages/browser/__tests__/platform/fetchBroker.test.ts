/**
 * The site's fetch broker: CORS hosts go to the page's fetch, the no-CORS hosts through the extension port when it is available,
 * else the Helper's fetchUrl, else the request fails with CompanionNeeded.
 */
import type { ExtensionPort } from "../../src/platform/extensionPort";
import { COMPANION_FETCH_HOSTS, CORS_METADATA_HOSTS } from "@labshelf/core";
import { CompanionNeeded, createFetchBroker } from "../../src/platform/fetchBroker";
import { encodeBase64 } from "../../src/platform/siteIndex";
import type { SiteHelper } from "../../src/helper/siteHelper";

jest.mock("../../src/platform/bx", () => ({ bx: { site: true }, sendRuntime: jest.fn() }));

function port(available: boolean, request = jest.fn()): ExtensionPort {
  return { available: () => available, request, onCapture: () => () => undefined, ack: () => undefined, pushIndex: () => undefined };
}

function helper(ready: boolean, request = jest.fn()): SiteHelper {
  return { client: { status: ready ? "ready" : "absent", capabilities: ready ? ["fetch"] : [], request } } as unknown as SiteHelper;
}

const ARXIV = "https://export.arxiv.org/api/query?id_list=1706.03762";

describe("createFetchBroker", () => {
  const direct = jest.fn(async () => new Response("direct"));
  const deps = (extension: ExtensionPort, site?: SiteHelper) => ({ fetch: direct as unknown as typeof fetch, extension, helper: site, corsHosts: CORS_METADATA_HOSTS, proxiedHosts: COMPANION_FETCH_HOSTS });
  beforeEach(() => direct.mockClear());

  it("8.3a sends a Crossref URL to the direct fetch, even with the extension there", async () => {
    const request = jest.fn();
    const response = await createFetchBroker(deps(port(true, request), helper(true)))("https://api.crossref.org/works/10.1000/x");
    expect(await response.text()).toBe("direct");
    expect(direct).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  it("8.3a sends an export.arxiv.org URL to the extension when it is available", async () => {
    const request = jest.fn(async () => ({ ok: true, status: 200, url: ARXIV, contentType: "application/atom+xml", body: encodeBase64(new TextEncoder().encode("<feed/>")) }));
    const response = await createFetchBroker(deps(port(true, request), helper(true)))(ARXIV);
    expect(request).toHaveBeenCalledWith({ type: "fetch", url: ARXIV, method: "GET" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/atom+xml");
    expect(await response.text()).toBe("<feed/>");
    expect(direct).not.toHaveBeenCalled();
  });

  it("8.3a sends an export.arxiv.org URL to the Helper when the extension is not there", async () => {
    const helperRequest = jest.fn(async (_body: unknown, step: (m: unknown, p: Uint8Array) => { done: unknown } | undefined) => {
      const head = { type: "fetchUrlResult", status: 200, url: ARXIV, contentType: "text/xml" };
      expect(step({ ...head, bytes: 2, done: false }, new TextEncoder().encode("<f"))).toBeUndefined();
      return step({ ...head, bytes: 3, done: true }, new TextEncoder().encode("ed>"))!.done;
    });
    const response = await createFetchBroker(deps(port(false), helper(true, helperRequest)))(ARXIV);
    expect(helperRequest.mock.calls[0]![0]).toEqual({ type: "fetchUrl", url: ARXIV });
    expect(await response.text()).toBe("<fed>");
    expect(response.headers.get("content-type")).toBe("text/xml");
    expect(direct).not.toHaveBeenCalled();
  });

  it("8.3a rejects with CompanionNeeded when neither companion is there", async () => {
    await expect(createFetchBroker(deps(port(false), helper(false)))(ARXIV)).rejects.toBeInstanceOf(CompanionNeeded);
    await expect(createFetchBroker(deps(port(false)))(new Request("https://dblp.org/search/publ/api?q=x"))).rejects.toBeInstanceOf(CompanionNeeded);
    expect(direct).not.toHaveBeenCalled();
  });

  it("8.3a sends any other host direct", async () => {
    await createFetchBroker(deps(port(false)))("https://example.org/x");
    expect(direct).toHaveBeenCalledTimes(1);
  });
});
