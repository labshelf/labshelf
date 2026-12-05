// The AI settings of one app: the connections to AI providers, the global local-only switch, and the settings of each feature that uses AI.
// Keys are never part of these settings: each app keeps them in its own secret store, by connection id, and never copies them to another app.

/** How LabShelf talks to a connection: a provider's own API, or any server that speaks the OpenAI Chat Completions format. */
export type AiProviderKind = "anthropic" | "openai" | "gemini" | "custom";

export const AI_PROVIDER_KINDS: readonly AiProviderKind[] = ["anthropic", "openai", "gemini", "custom"];

export const AI_PROVIDER_NAMES: Readonly<Record<AiProviderKind, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  gemini: "Gemini",
  custom: "Custom (OpenAI-compatible)",
};

/** The API base of each preset; a custom connection names its own. Gemini is reached through its OpenAI-compatible endpoint. */
export const AI_PRESET_BASE_URLS: Readonly<Record<Exclude<AiProviderKind, "custom">, string>> = {
  anthropic: "https://api.anthropic.com/v1",
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
};

export interface AiConnection {
  /** Stable id; the app's key store keeps the key under it. The ids `anthropic` and `openai` keep the keys stored before connections existed. */
  id: string;
  provider: AiProviderKind;
  /** What the pickers show, e.g. "Anthropic" or "Ollama on this Mac". */
  name: string;
  /** Custom connections only, e.g. `https://openrouter.ai/api/v1` or `http://localhost:11434/v1`. */
  baseUrl?: string;
}

/** Read equations and tables from images: each method has its switch, the order (source, pix2tex, AI) is fixed. */
export interface ReadImagesSettings {
  arxiv: boolean;
  pix2tex: boolean;
  ai: boolean;
  /** The connection the AI method uses; undefined uses the first connection that has a key. */
  connectionId?: string;
  /** The model the AI method asks; undefined uses the provider's default vision model. */
  model?: string;
}

export type SimilarMethod = "words" | "connection";

/** Similar papers: the built-in word matching, or an embedding model from a connection (a local server through a custom connection). */
export interface SimilarSettings {
  method: SimilarMethod;
  connectionId?: string;
  model?: string;
  /** How many papers the Related tab lists. */
  count: number;
}

export type GlossaryMode = "off" | "demand" | "auto";

/** AI help for the glossary: never, when the user asks, or on its own; an absent connection or model takes the defaults. */
export interface GlossarySettings {
  mode: GlossaryMode;
  connectionId?: string;
  model?: string;
}

export interface AiSettings {
  connections: AiConnection[];
  /** When on, no AI request leaves the machine: only connections to local servers stay usable. */
  localOnly: boolean;
  readImages: ReadImagesSettings;
  similar: SimilarSettings;
  glossary: GlossarySettings;
}

export const SIMILAR_COUNT_MIN = 1;
export const SIMILAR_COUNT_MAX = 50;
export const SIMILAR_COUNT_DEFAULT = 8;

export const DEFAULT_AI_SETTINGS: AiSettings = Object.freeze({
  connections: [],
  localOnly: false,
  readImages: { arxiv: true, pix2tex: true, ai: true },
  similar: { method: "words", count: SIMILAR_COUNT_DEFAULT },
  glossary: { mode: "demand" },
}) as AiSettings;

/** The vision model each preset uses when the user picks none, checked against the providers' model docs on 2026-11-09. */
export const AI_DEFAULT_VISION_MODELS: Readonly<Partial<Record<AiProviderKind, string>>> = Object.freeze({
  anthropic: "claude-sonnet-5-5",
  openai: "gpt-6.1-terra",
});

/** The embedding model each preset uses when the user picks none; Anthropic has no embedding API. */
export const AI_DEFAULT_EMBEDDING_MODELS: Readonly<Partial<Record<AiProviderKind, string>>> = Object.freeze({
  openai: "text-embedding-3-small",
});

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);
const flag = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);

function readConnection(raw: unknown): AiConnection | undefined {
  if (!isRecord(raw)) return undefined;
  const id = text(raw["id"]);
  const provider = AI_PROVIDER_KINDS.find((kind) => kind === raw["provider"]);
  if (!id || !provider) return undefined;
  const baseUrl = provider === "custom" ? text(raw["baseUrl"]) : undefined;
  if (provider === "custom" && !baseUrl) return undefined;
  return { id, provider, name: text(raw["name"]) ?? AI_PROVIDER_NAMES[provider], ...(baseUrl ? { baseUrl: baseUrl.replace(/\/+$/, "") } : {}) };
}

/** Settings as stored by an app, with every missing or malformed part replaced by its default; duplicate connection ids keep the first. */
export function normalizeAiSettings(raw: unknown): AiSettings {
  const source = isRecord(raw) ? raw : {};
  const seen = new Set<string>();
  const connections = (Array.isArray(source["connections"]) ? source["connections"] : [])
    .map(readConnection)
    .filter((connection): connection is AiConnection => connection !== undefined && !seen.has(connection.id) && Boolean(seen.add(connection.id)));
  const images = isRecord(source["readImages"]) ? source["readImages"] : {};
  const similar = isRecord(source["similar"]) ? source["similar"] : {};
  const glossary = isRecord(source["glossary"]) ? source["glossary"] : {};
  const glossaryConnection = text(glossary["connectionId"]);
  const glossaryModel = text(glossary["model"]);
  const imagesConnection = text(images["connectionId"]);
  const imagesModel = text(images["model"]);
  const similarConnection = text(similar["connectionId"]);
  const similarModel = text(similar["model"]);
  const count = typeof similar["count"] === "number" && Number.isFinite(similar["count"])
    ? Math.min(SIMILAR_COUNT_MAX, Math.max(SIMILAR_COUNT_MIN, Math.round(similar["count"])))
    : SIMILAR_COUNT_DEFAULT;
  return {
    connections,
    localOnly: flag(source["localOnly"], false),
    readImages: {
      arxiv: flag(images["arxiv"], true),
      pix2tex: flag(images["pix2tex"], true),
      ai: flag(images["ai"], true),
      ...(imagesConnection ? { connectionId: imagesConnection } : {}),
      ...(imagesModel ? { model: imagesModel } : {}),
    },
    similar: {
      method: similar["method"] === "connection" ? "connection" : "words",
      ...(similarConnection ? { connectionId: similarConnection } : {}),
      ...(similarModel ? { model: similarModel } : {}),
      count,
    },
    glossary: {
      mode: glossary["mode"] === "off" || glossary["mode"] === "auto" ? glossary["mode"] : "demand",
      ...(glossaryConnection && seen.has(glossaryConnection) ? { connectionId: glossaryConnection } : {}),
      ...(glossaryModel ? { model: glossaryModel } : {}),
    },
  };
}

/**
 * The settings with a connection for each key stored before connections existed (ids `anthropic` and `openai`), so an app that had keys keeps
 * them working without asking again. A connection already present is left as it is.
 */
export function withLegacyConnections(settings: AiSettings, legacyKeys: Readonly<Partial<Record<"anthropic" | "openai", boolean>>>): AiSettings {
  const missing = (["anthropic", "openai"] as const).filter((id) => legacyKeys[id] === true && !settings.connections.some((c) => c.id === id));
  if (missing.length === 0) return settings;
  return { ...settings, connections: [...settings.connections, ...missing.map((id) => ({ id, provider: id, name: AI_PROVIDER_NAMES[id] }))] };
}

/** The provider a pasted key most likely belongs to, from its prefix; undefined when the prefix says nothing. */
export function guessAiProvider(key: string): AiProviderKind | undefined {
  const trimmed = key.trim();
  if (trimmed.startsWith("sk-ant-")) return "anthropic";
  if (trimmed.startsWith("AIza")) return "gemini";
  if (trimmed.startsWith("sk-or-")) return "custom";
  if (trimmed.startsWith("sk-")) return "openai";
  return undefined;
}

/** The API base a connection is reached at. */
export function connectionBaseUrl(connection: AiConnection): string {
  return connection.provider === "custom" ? (connection.baseUrl ?? "") : AI_PRESET_BASE_URLS[connection.provider];
}

/** Whether a URL points at this machine or the local network (localhost, loopback, private ranges, `.local` names). */
export function isLocalUrl(url: string): boolean {
  let host: string;
  try { host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, ""); } catch { return false; }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "::1" || host === "0.0.0.0") return true;
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:");
  const [a, b] = parts as [number, number, number, number];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

/** Whether requests to this connection stay on this machine or its network. */
export function isLocalConnection(connection: AiConnection): boolean {
  return connection.provider === "custom" && isLocalUrl(connectionBaseUrl(connection));
}

/** Whether a connection may be used under the local-only switch. */
export function isConnectionAllowed(settings: Pick<AiSettings, "localOnly">, connection: AiConnection): boolean {
  return !settings.localOnly || isLocalConnection(connection);
}

/** Why a feature cannot use AI right now, in words the settings card shows; undefined when it can. */
export type AiUnusableReason = "noConnection" | "noKey" | "localOnly" | "noModel";

export interface ResolvedAiUse {
  connection: AiConnection;
  model: string;
}

/**
 * The connection and model a feature uses: the one it picked, else the first connection that has a key (a local custom connection needs none).
 * Never falls back to another connection when the picked one is unusable, so a request never goes somewhere the user did not choose.
 */
export function resolveAiUse(
  settings: AiSettings,
  pick: { connectionId?: string; model?: string },
  hasKey: (connectionId: string) => boolean,
  defaultModels: Readonly<Partial<Record<AiProviderKind, string>>>,
): ResolvedAiUse | AiUnusableReason {
  const usable = (connection: AiConnection): boolean => hasKey(connection.id) || isLocalConnection(connection);
  const connection = pick.connectionId !== undefined
    ? settings.connections.find((c) => c.id === pick.connectionId)
    : settings.connections.find((c) => usable(c) && isConnectionAllowed(settings, c)) ?? settings.connections.find(usable);
  if (!connection) return settings.connections.length === 0 ? "noConnection" : "noKey";
  if (!usable(connection)) return "noKey";
  if (!isConnectionAllowed(settings, connection)) return "localOnly";
  const model = pick.model ?? defaultModels[connection.provider];
  if (!model) return "noModel";
  return { connection, model };
}

/** A fresh connection id that no connection of `settings` has. */
export function newConnectionId(settings: Pick<AiSettings, "connections">, provider: AiProviderKind): string {
  const taken = new Set(settings.connections.map((c) => c.id));
  if (!taken.has(provider) && provider !== "custom") return provider;
  for (let n = 2; ; n += 1) if (!taken.has(`${provider}-${n}`)) return `${provider}-${n}`;
}

// ---- Notice of a key added in another app

/** The apps that keep AI keys. */
export type AiApp = "vscode" | "browser";

export const AI_APP_NAMES: Readonly<Record<AiApp, string>> = { vscode: "VS Code", browser: "the browser" };

/** That a key for a provider was added in an app: no key, no part of it, no hash. */
export interface AiKeyRecord {
  provider: AiProviderKind;
  app: AiApp;
  /** ISO date, `YYYY-MM-DD`. */
  addedOn: string;
}

/** The records file, kept per machine and never synced; `hidden` lists the providers this app was told not to use here (Don't use here). */
export interface AiKeyRecords {
  records: AiKeyRecord[];
  hidden?: Partial<Record<AiApp, AiProviderKind[]>>;
}

export const AI_KEY_RECORDS_FILE = "ai-key-records.json";

/** The records file's content, with what is malformed dropped. */
export function normalizeAiKeyRecords(raw: unknown): AiKeyRecords {
  if (!isRecord(raw)) return { records: [] };
  const records = (Array.isArray(raw["records"]) ? raw["records"] : []).flatMap((entry): AiKeyRecord[] => {
    if (!isRecord(entry)) return [];
    const provider = AI_PROVIDER_KINDS.find((kind) => kind === entry["provider"]);
    const app = entry["app"] === "vscode" || entry["app"] === "browser" ? entry["app"] : undefined;
    const addedOn = text(entry["addedOn"]);
    return provider && app && addedOn ? [{ provider, app, addedOn }] : [];
  });
  const hidden: Partial<Record<AiApp, AiProviderKind[]>> = {};
  if (isRecord(raw["hidden"])) {
    for (const app of ["vscode", "browser"] as const) {
      const list = raw["hidden"][app];
      if (Array.isArray(list)) hidden[app] = AI_PROVIDER_KINDS.filter((kind) => list.includes(kind));
    }
  }
  return { records, ...(Object.keys(hidden).length > 0 ? { hidden } : {}) };
}

/** The records after `app` added a key for `provider` on `addedOn`: one record per provider and app, the newest date kept. */
export function recordAiKeyAdded(current: AiKeyRecords, provider: AiProviderKind, app: AiApp, addedOn: string): AiKeyRecords {
  const others = current.records.filter((record) => !(record.provider === provider && record.app === app));
  return { ...current, records: [...others, { provider, app, addedOn }] };
}

/** The records after `app` hid the notice for `provider`. */
export function hideAiKeyNotice(current: AiKeyRecords, provider: AiProviderKind, app: AiApp): AiKeyRecords {
  const list = current.hidden?.[app] ?? [];
  if (list.includes(provider)) return current;
  return { ...current, hidden: { ...current.hidden, [app]: [...list, provider] } };
}

/** A key another app has for a provider this app has no key for. */
export interface AiKeyNotice {
  provider: AiProviderKind;
  app: AiApp;
  addedOn: string;
}

/** The notices `app` shows: providers another app has a key for, that no connection of this app with a key uses, and that were not hidden here. */
export function deriveAiKeyNotices(records: AiKeyRecords, app: AiApp, keyedProviders: ReadonlySet<AiProviderKind>): AiKeyNotice[] {
  const hidden = new Set(records.hidden?.[app] ?? []);
  const shown = new Map<AiProviderKind, AiKeyNotice>();
  for (const record of records.records) {
    if (record.app === app || keyedProviders.has(record.provider) || hidden.has(record.provider)) continue;
    const previous = shown.get(record.provider);
    if (!previous || previous.addedOn < record.addedOn) shown.set(record.provider, { ...record });
  }
  return [...shown.values()];
}

/** The notice's sentence, e.g. "An Anthropic key was added in VS Code. For security, keys are not shared between apps. To use it here, add it again." */
export function describeAiKeyNotice(notice: AiKeyNotice): string {
  const name = AI_PROVIDER_NAMES[notice.provider];
  const article = /^[AEIOU]/i.test(name) ? "An" : "A";
  return `${article} ${name} key was added in ${AI_APP_NAMES[notice.app]}. For security, keys are not shared between apps. To use it here, add it again.`;
}
