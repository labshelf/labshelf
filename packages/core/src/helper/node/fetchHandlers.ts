/**
 * Answers the site socket's fetchUrl: a GET over https to a fixed list of metadata and PDF hosts that send no CORS headers, without
 * cookies, bounded in time and size, its body sent back in parts that fit the socket message.
 */
// CONTRACT: documents/contracts/helper.md#messages
import { formatError } from "../../errors/index.js";
import type { ILogger } from "../../ports/index.js";
import { MAX_SOCKET_MESSAGE_BYTES, PROTOCOL_VERSION, type ToHelperMessage } from "../helperMessages.js";
import type { HelperHandlers, HelperSend } from "./helperHandlers.js";
import { isCompanionFetchUrl } from "../../metadata/companionHosts.js";

const MODULE = "helper-fetch";
const FETCH_TIMEOUT_MS = 30_000;
export const MAX_FETCH_BYTES = 50 * 1024 * 1024;
/** Each fetchUrlResult part carries at most this much of the body, well under the socket message. */
const PART_BYTES = Math.min(8 * 1024 * 1024, MAX_SOCKET_MESSAGE_BYTES - 64 * 1024);

class FetchRefused extends Error {
  constructor(readonly code: "invalid-field" | "limit" | "failed", message: string) { super(message); }
}

async function readCapped(response: Response): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_FETCH_BYTES) throw new FetchRefused("limit", `The response is over ${MAX_FETCH_BYTES / (1024 * 1024)} MB`);
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_FETCH_BYTES) {
      void reader.cancel();
      throw new FetchRefused("limit", `The response is over ${MAX_FETCH_BYTES / (1024 * 1024)} MB`);
    }
    parts.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { body.set(part, offset); offset += part.length; }
  return body;
}

async function answerFetchUrl(message: Extract<ToHelperMessage, { type: "fetchUrl" }>, send: HelperSend, fetchFn: typeof fetch): Promise<void> {
  const method = (message.method ?? "GET").toUpperCase();
  if (method !== "GET") throw new FetchRefused("invalid-field", `fetchUrl allows GET only, not ${method}`);
  if (!isCompanionFetchUrl(message.url)) throw new FetchRefused("invalid-field", "fetchUrl allows https URLs on its host list only");
  let response: Response;
  try {
    response = await fetchFn(message.url, { method: "GET", credentials: "omit", redirect: "follow", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (error) {
    throw new FetchRefused("failed", `The fetch failed: ${formatError(error)}`);
  }
  const finalUrl = response.url || message.url;
  if (!isCompanionFetchUrl(finalUrl)) throw new FetchRefused("invalid-field", "fetchUrl was redirected off its host list");
  const body = await readCapped(response);
  const contentType = response.headers.get("content-type") ?? undefined;
  const head = { v: PROTOCOL_VERSION, id: message.id, type: "fetchUrlResult" as const, status: response.status, url: finalUrl, ...(contentType ? { contentType } : {}) };
  let offset = 0;
  do {
    const part = body.subarray(offset, offset + PART_BYTES);
    offset += part.length;
    send({ ...head, bytes: part.length, done: offset >= body.length }, part);
  } while (offset < body.length);
}

export function createFetchHandlers(deps: { fetch?: typeof fetch; logger: ILogger }): HelperHandlers {
  const fetchFn = deps.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  return {
    fetchUrl: async (message, send) => {
      if (message.type !== "fetchUrl") return;
      try {
        await answerFetchUrl(message, send, fetchFn);
      } catch (error) {
        if (!(error instanceof FetchRefused)) throw error;
        void deps.logger.log("WARN", MODULE, "fetchUrl refused", { id: message.id, code: error.code, reason: error.message });
        send({ v: PROTOCOL_VERSION, id: message.id, type: "error", code: error.code, message: error.message });
      }
    },
  };
}
