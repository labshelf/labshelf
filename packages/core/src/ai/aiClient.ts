// Calls an AI connection: lists its models, asks a text or a vision model (a PNG) and embeds texts, in the Anthropic or the OpenAI format; one request, no retry, key redacted.
// INVARIANT: the key never reaches a URL, an error message or a log; every error text passes through `redactAiKey`.
import { bytesToBase64 } from "../encoding/base64.js";
import type { AiCredentialStore } from "./credentials.js";
import type { IEmbeddingProvider } from "./embedding.js";
import { connectionBaseUrl, isConnectionAllowed, resolveAiUse, type AiConnection, type AiProviderKind, type AiSettings, type AiUnusableReason, type ResolvedAiUse } from "./aiSettings.js";

/** The fetch an AI call goes through; hosts pass `globalThis.fetch` or a relay that keeps the request out of a page. */
export type AiFetch = (
  url: string,
  init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<Response>;

/** What a vision request asks: the fixed prompt and the reply's token budget. */
export interface AiAsk { prompt: string; maxTokens: number }

const AI_REQUEST_TIMEOUT_MS = 30_000;
const ERROR_BODY_CHARS = 200;
const ANTHROPIC_VERSION = "2023-06-01";
/** OpenAI's embeddings endpoint takes up to 2048 inputs; 64 keeps one request small for local servers. */
const AI_EMBEDDING_BATCH = 64;

/** A failed AI request; `status` is the HTTP status when the server answered, `detail` the start of its error body, both redacted. */
export class AiRequestError extends Error {
  constructor(message: string, readonly status?: number, readonly detail?: string) {
    super(message);
    this.name = "AiRequestError";
  }
}

/** Removes every occurrence of the key from text that may reach an error or a log. */
export function redactAiKey(text: string, key: string | undefined): string {
  return key === undefined || key.length === 0 ? text : text.split(key).join("[redacted]");
}

function authHeaders(connection: AiConnection, key: string | undefined): Record<string, string> {
  if (connection.provider === "anthropic") return { ...(key ? { "x-api-key": key } : {}), "anthropic-version": ANTHROPIC_VERSION };
  return key ? { authorization: `Bearer ${key}` } : {};
}

interface Request { what: string; url: string; method: "GET" | "POST"; headers: Record<string, string>; body?: unknown }

/** Sends one request and returns its JSON; a timeout, a network failure or a non-2xx reply throws an `AiRequestError` with the key redacted. */
async function send(connection: AiConnection, key: string | undefined, request: Request, fetch: AiFetch, outer: AbortSignal | undefined, timeoutMs: number): Promise<unknown> {
  const target = `${request.what} to ${connection.name}`;
  const controller = new AbortController();
  const onOuterAbort = (): void => controller.abort();
  if (outer?.aborted) { controller.abort(); } else { outer?.addEventListener("abort", onOuterAbort); }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      // Rejects first so the race reports the timeout, not the aborted fetch.
      reject(new AiRequestError(`${target} timed out after ${timeoutMs} ms`));
      controller.abort();
    }, timeoutMs);
  });
  try {
    const headers = { ...request.headers, ...(request.body !== undefined ? { "content-type": "application/json" } : {}) };
    const response = await Promise.race([
      fetch(request.url, {
        method: request.method,
        headers,
        ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
        signal: controller.signal,
      }),
      timedOut,
    ]);
    if (!response.ok) {
      const detail = redactAiKey((await response.text().catch(() => "")).slice(0, ERROR_BODY_CHARS), key).trim();
      throw new AiRequestError(`${target} failed with HTTP ${response.status}${detail ? `: ${detail}` : ""}`, response.status, detail || undefined);
    }
    return await Promise.race([response.json() as Promise<unknown>, timedOut]);
  } catch (error) {
    if (error instanceof AiRequestError) { throw error; }
    // The platform's error may quote the request; keep only a redacted message.
    const message = redactAiKey(error instanceof Error ? error.message : String(error), key);
    throw new AiRequestError(`${target} failed: ${message}`, undefined, message);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onOuterAbort);
  }
}

// ---- models

/**
 * The model ids a connection offers (`data[].id` of GET {base}/models); Gemini's `models/` prefix is dropped so the ids work in requests.
 * @throws AiRequestError when the request fails
 */
export async function listAiModels(
  connection: AiConnection,
  key: string | undefined,
  fetch: AiFetch,
  opts: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<string[]> {
  const base = connectionBaseUrl(connection);
  // Anthropic pages its list, 20 by default; 1000 is its maximum page.
  const url = connection.provider === "anthropic" ? `${base}/models?limit=1000` : `${base}/models`;
  const json = await send(connection, key, { what: "Listing models", url, method: "GET", headers: authHeaders(connection, key) }, fetch, opts.signal, opts.timeoutMs ?? AI_REQUEST_TIMEOUT_MS);
  const data = (json as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  return data
    .map((entry) => (typeof entry === "object" && entry !== null ? (entry as { id?: unknown }).id : undefined))
    .filter((id): id is string => typeof id === "string" && id !== "")
    .map((id) => id.replace(/^models\//, ""));
}

// ---- vision

function anthropicVision(model: string, data: string, ask: AiAsk): { path: string; body: unknown; reply(json: unknown): string } {
  return {
    path: "/messages",
    body: {
      model,
      max_tokens: ask.maxTokens,
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: "image/png", data } },
        { type: "text", text: ask.prompt },
      ] }],
    },
    reply(json) {
      const content = (json as { content?: unknown }).content;
      if (!Array.isArray(content)) { return ""; }
      return content
        .filter((block): block is { type: "text"; text: string } => typeof block === "object" && block !== null && (block as { type?: unknown }).type === "text" && typeof (block as { text?: unknown }).text === "string")
        .map((block) => block.text)
        .join("");
    },
  };
}

function openaiVision(model: string, data: string, ask: AiAsk): { path: string; body: unknown; reply(json: unknown): string } {
  return {
    path: "/chat/completions",
    body: {
      model,
      max_tokens: ask.maxTokens,
      messages: [{ role: "user", content: [
        { type: "text", text: ask.prompt },
        { type: "image_url", image_url: { url: `data:image/png;base64,${data}` } },
      ] }],
    },
    reply(json) {
      const content = (json as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0]?.message?.content;
      return typeof content === "string" ? content : "";
    },
  };
}

/** One chat call (a body builder's path, body and reply reader) sent with the connection's auth; the vision and text requests share it. */
async function sendChatCall(
  connection: AiConnection,
  key: string | undefined,
  what: string,
  call: { path: string; body: unknown; reply(json: unknown): string },
  fetch: AiFetch,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<string> {
  const json = await send(connection, key, {
    what,
    url: `${connectionBaseUrl(connection)}${call.path}`,
    method: "POST",
    headers: authHeaders(connection, key),
    body: call.body,
  }, fetch, signal, timeoutMs);
  return call.reply(json);
}

/**
 * Asks a vision model about one PNG: the Anthropic Messages API, or Chat Completions at {base}/chat/completions for every other provider.
 * @returns the reply's text as the model wrote it ("" when it holds none)
 * @throws AiRequestError on a timeout (30 s by default), a network failure or a non-2xx reply; never retries
 */
export async function askAiVision(
  connection: AiConnection,
  key: string | undefined,
  model: string,
  png: Uint8Array,
  ask: AiAsk,
  fetch: AiFetch,
  signal?: AbortSignal,
  timeoutMs: number = AI_REQUEST_TIMEOUT_MS,
): Promise<string> {
  const data = bytesToBase64(png);
  const call = connection.provider === "anthropic" ? anthropicVision(model, data, ask) : openaiVision(model, data, ask);
  return sendChatCall(connection, key, "AI vision request", call, fetch, signal, timeoutMs);
}

// ---- text

/** What a text request asks: the prompt, an optional system instruction and the reply's token budget. */
export interface AiTextAsk { readonly prompt: string; readonly system?: string; readonly maxTokens: number }

function anthropicText(model: string, ask: AiTextAsk): { path: string; body: unknown; reply(json: unknown): string } {
  const vision = anthropicVision(model, "", { prompt: ask.prompt, maxTokens: ask.maxTokens });
  return {
    path: vision.path,
    body: {
      model,
      max_tokens: ask.maxTokens,
      ...(ask.system ? { system: ask.system } : {}),
      messages: [{ role: "user", content: ask.prompt }],
    },
    reply: vision.reply,
  };
}

function openaiText(model: string, ask: AiTextAsk): { path: string; body: unknown; reply(json: unknown): string } {
  const vision = openaiVision(model, "", { prompt: ask.prompt, maxTokens: ask.maxTokens });
  return {
    path: vision.path,
    body: {
      model,
      max_tokens: ask.maxTokens,
      messages: [...(ask.system ? [{ role: "system", content: ask.system }] : []), { role: "user", content: ask.prompt }],
    },
    reply: vision.reply,
  };
}

/**
 * Asks a model a text question: the Anthropic Messages API, or Chat Completions at {base}/chat/completions for every other provider.
 * @returns the reply's text as the model wrote it ("" when it holds none)
 * @throws AiRequestError on a timeout (30 s by default), a network failure or a non-2xx reply; never retries
 */
export async function askAiText(
  connection: AiConnection,
  key: string | undefined,
  model: string,
  ask: AiTextAsk,
  fetch: AiFetch,
  signal?: AbortSignal,
  timeoutMs: number = AI_REQUEST_TIMEOUT_MS,
): Promise<string> {
  const call = connection.provider === "anthropic" ? anthropicText(model, ask) : openaiText(model, ask);
  return sendChatCall(connection, key, "AI text request", call, fetch, signal, timeoutMs);
}

// ---- embeddings

/**
 * Embeds texts with POST {base}/embeddings in the OpenAI format, one vector per text in input order.
 * @throws Error for Anthropic, which has no embedding API; AiRequestError when the request fails or the reply lacks a vector
 */
export async function embedAiTexts(
  connection: AiConnection,
  key: string | undefined,
  model: string,
  texts: string[],
  fetch: AiFetch,
  opts: { dimensions?: number; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<Float32Array[]> {
  if (connection.provider === "anthropic") throw new Error("Anthropic has no embedding API; pick an OpenAI, Gemini or custom connection.");
  if (texts.length === 0) return [];
  const json = await send(connection, key, {
    what: "Embedding request",
    url: `${connectionBaseUrl(connection)}/embeddings`,
    method: "POST",
    headers: authHeaders(connection, key),
    body: { model, input: texts, ...(opts.dimensions !== undefined ? { dimensions: opts.dimensions } : {}) },
  }, fetch, opts.signal, opts.timeoutMs ?? AI_REQUEST_TIMEOUT_MS);
  const data = (json as { data?: unknown }).data;
  const rows = Array.isArray(data) ? (data as Array<{ embedding?: unknown; index?: unknown }>) : [];
  const vectors: Array<Float32Array | undefined> = new Array(texts.length);
  rows.forEach((row, position) => {
    const index = typeof row?.index === "number" ? row.index : position;
    if (Array.isArray(row?.embedding) && index >= 0 && index < texts.length) vectors[index] = Float32Array.from(row.embedding as number[]);
  });
  const missing = vectors.findIndex((vector) => vector === undefined || vector.length === 0);
  if (vectors.length !== texts.length || missing !== -1) {
    throw new AiRequestError(`Embedding request to ${connection.name} returned ${rows.length} vectors for ${texts.length} texts`);
  }
  return vectors as Float32Array[];
}

/** The model id the vector store keys rows by: the connection's API base and model, so another server or model means a full reindex. */
function connectionEmbeddingModelId(connection: AiConnection, model: string, dimensions?: number): string {
  return `${connection.provider}:${connectionBaseUrl(connection)}/${model}${dimensions !== undefined ? `@${dimensions}` : ""}`;
}

export interface ConnectionEmbeddingOptions {
  connection: AiConnection;
  key: string | undefined;
  model: string;
  fetch: AiFetch;
  /** Asks the model for vectors of this size (OpenAI's `dimensions`); absent takes the model's own size. */
  dimensions?: number;
}

/**
 * An embedding provider over a connection. `dimensions` is the requested size when one is given; otherwise it reads 0 until the first
 * reply and then the length of the vectors that reply carried. Texts go out in batches of at most 64.
 * @throws from `embed` when a reply's vectors differ in length from the ones before
 */
export function createConnectionEmbeddingProvider(options: ConnectionEmbeddingOptions): IEmbeddingProvider {
  let learned = options.dimensions ?? 0;
  return {
    modelId: connectionEmbeddingModelId(options.connection, options.model, options.dimensions),
    get dimensions() { return learned; },
    async embed(texts) {
      const out: Float32Array[] = [];
      for (let start = 0; start < texts.length; start += AI_EMBEDDING_BATCH) {
        const batch = await embedAiTexts(options.connection, options.key, options.model, texts.slice(start, start + AI_EMBEDDING_BATCH), options.fetch,
          options.dimensions !== undefined ? { dimensions: options.dimensions } : {});
        for (const vector of batch) {
          if (learned === 0) learned = vector.length;
          if (vector.length !== learned) throw new Error(`Embedding model ${options.model} returned ${vector.length} dimensions, expected ${learned}`);
          out.push(vector);
        }
      }
      return out;
    },
  };
}

// ---- resolving a feature's connection with its key

/** A resolved use with the connection's key; `key` is undefined for a local server that needs none. */
export interface KeyedAiUse extends ResolvedAiUse { key: string | undefined }

/**
 * `resolveAiUse` with the keys read from the credential store, one read per connection.
 * @returns the connection, model and key, or why the feature cannot use AI
 */
export async function resolveAiUseWithKeys(
  settings: AiSettings,
  pick: { connectionId?: string; model?: string },
  credentials: AiCredentialStore,
  defaultModels: Readonly<Partial<Record<AiProviderKind, string>>>,
): Promise<KeyedAiUse | AiUnusableReason> {
  const keys = new Map<string, string>();
  for (const connection of settings.connections) {
    const key = (await credentials.get(connection.id))?.trim();
    if (key) keys.set(connection.id, key);
  }
  const use = resolveAiUse(settings, pick, (id) => keys.has(id), defaultModels);
  return typeof use === "string" ? use : { ...use, key: keys.get(use.connection.id) };
}

/** The words a settings card shows for why a feature cannot use AI. */
export const AI_UNUSABLE_TEXT: Readonly<Record<AiUnusableReason, string>> = {
  noConnection: "Add a connection first",
  noKey: "This connection has no key",
  localOnly: "Local only is on and this connection is not on this machine",
  noModel: "Pick a model",
};

/** The connections that have a saved key and may be used under `localOnly`, in settings order; one credential read per connection. */
export async function listKeyedConnections(settings: AiSettings, credentials: AiCredentialStore): Promise<readonly AiConnection[]> {
  const keyed: AiConnection[] = [];
  for (const connection of settings.connections) {
    if (!isConnectionAllowed(settings, connection)) continue;
    if ((await credentials.get(connection.id))?.trim()) keyed.push(connection);
  }
  return keyed;
}
