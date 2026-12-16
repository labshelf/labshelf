/** One GET over http or https to an address that was checked before: the host name is never resolved again for the connection. */
import type { LookupAddress } from "node:dns";
import * as http from "node:http";
import * as https from "node:https";
import type { LookupFunction } from "node:net";
import { PassThrough, Readable, pipeline } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

export interface PageAnswer {
  status: number;
  headers: Headers;
  /** Decompressed. */
  body: Response["body"];
}

interface PageRequestOptions {
  /** The only addresses the connection may use; TLS still checks the certificate against the name in the URL. */
  addresses: readonly LookupAddress[];
  signal: AbortSignal;
}

/** Follows no redirect and sends no cookie. Rejects when there is no answer. */
export type PageRequest = (url: string, options: PageRequestOptions) => Promise<PageAnswer>;

const REQUEST_HEADERS = { accept: "text/html,application/xhtml+xml,text/plain;q=0.8", "accept-language": "*", "accept-encoding": "gzip, deflate, br", "user-agent": "LabShelf" };
const KEPT_HEADERS = ["content-type", "location", "content-length"] as const;

const DECODERS: Readonly<Record<string, () => NodeJS.ReadWriteStream>> = { gzip: createGunzip, "x-gzip": createGunzip, deflate: createInflate, br: createBrotliDecompress };

function decodeBody(message: http.IncomingMessage): Readable {
  const decoder = DECODERS[(message.headers["content-encoding"] ?? "").trim().toLowerCase()]?.();
  // The callback is needed for pipeline to end both sides; the reader of the body sees the error itself.
  return decoder ? pipeline(message, decoder, new PassThrough(), () => undefined) : message;
}

/** Answers a connection's lookup with the checked addresses. */
const pinnedLookup = (addresses: readonly LookupAddress[]): LookupFunction => (_host, options, callback) => {
  if (options.all) { callback(null, [...addresses]); return; }
  const { address, family } = addresses[0]!;
  callback(null, address, family);
};

export const requestPage: PageRequest = (url, { addresses, signal }) => new Promise((resolve, reject) => {
  const { request } = url.startsWith("https:") ? https : http;
  // SECURITY: a kept-alive connection could belong to another lookup, so every request gets its own agent.
  request(url, { agent: false, lookup: pinnedLookup(addresses), signal, headers: REQUEST_HEADERS }, (message) => {
    const headers = new Headers();
    for (const name of KEPT_HEADERS) { const value = message.headers[name]; if (value !== undefined) { headers.set(name, value); } }
    resolve({ status: message.statusCode ?? 0, headers, body: Readable.toWeb(decodeBody(message)) as NonNullable<PageAnswer["body"]> });
  }).on("error", reject).end();
});
