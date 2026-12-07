// The fetch the site injects into core import and AI calls: hosts that send CORS headers are fetched by the page itself, the few
// that do not go through the extension port's `fetch`, else the Helper's `fetchUrl`, else the request fails with CompanionNeeded.
// CONTRACT: documents/contracts/helper.md#messages
import { joinBytes } from "@labshelf/core";

import type { FetchReply } from "./messages";
import type { ExtensionPort } from "./extensionPort";
import { decodeBase64 } from "./siteIndex";
import type { SiteHelper } from "../helper/siteHelper";

/** Thrown for a no-CORS host when neither the extension nor the Helper is reachable; the import UI says so with links to both. */
export class CompanionNeeded extends Error {
  constructor(readonly url: string) {
    super("Some sources need the LabShelf extension or the Helper");
    this.name = "CompanionNeeded";
  }
}

/** The Helper capability its site socket's ready announces when it answers fetchUrl. */
const HELPER_FETCH_CAPABILITY = "fetch";

interface FetchPart { type: string; status?: number; url?: string; contentType?: string; done?: boolean }

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function hostOf(url: string): string | undefined {
  try { return new URL(url).hostname; } catch { return undefined; }
}

function toResponse(body: Uint8Array, status: number, contentType: string | null | undefined): Response {
  const nullBody = status === 204 || status === 304;
  return new Response(nullBody ? null : (body as BlobPart), { status, headers: contentType ? { "content-type": contentType } : {} });
}

async function viaExtension(extension: ExtensionPort, url: string): Promise<Response> {
  const reply = await extension.request<FetchReply>({ type: "fetch", url, method: "GET" });
  return toResponse(decodeBase64(reply.body), reply.status, reply.contentType);
}

async function viaHelper(helper: SiteHelper, url: string): Promise<Response> {
  const parts: Uint8Array[] = [];
  const head = await helper.client.request<FetchPart>({ type: "fetchUrl", url }, (message, payload) => {
    const part = message as FetchPart;
    if (part.type !== "fetchUrlResult") return undefined;
    parts.push(payload);
    return part.done ? { done: part } : undefined;
  });
  return toResponse(joinBytes(parts), head.status ?? 200, head.contentType);
}

function helperFetches(helper: SiteHelper | undefined): helper is SiteHelper {
  return !!helper && helper.client.status === "ready" && helper.client.capabilities.includes(HELPER_FETCH_CAPABILITY);
}

export function createFetchBroker(deps: { fetch: typeof fetch; extension: ExtensionPort; helper?: SiteHelper; corsHosts: ReadonlySet<string>; proxiedHosts: ReadonlySet<string> }): typeof fetch {
  return async (input, init) => {
    const url = requestUrl(input);
    const host = hostOf(url);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    // CORS hosts, and any host on neither list, go direct: a CORS error there surfaces as it does without the broker.
    if (!host || deps.corsHosts.has(host) || !deps.proxiedHosts.has(host) || method !== "GET") return deps.fetch(input, init);
    if (deps.extension.available()) return viaExtension(deps.extension, url);
    if (helperFetches(deps.helper)) return viaHelper(deps.helper, url);
    throw new CompanionNeeded(url);
  };
}
