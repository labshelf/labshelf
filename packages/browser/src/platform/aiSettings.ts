// The browser's AI settings (connections, local-only switch, each function's settings) in bx.storage.local, apart from the keys, and the
// machine's key records read and written through LabShelf Helper. Keys stay in this browser: a record says only provider, app and date.
import {
  AI_PROVIDER_NAMES, newConnectionId, normalizeAiSettings, recordAiKeyAdded, withLegacyConnections,
  type AiConnection, type AiKeyRecords, type AiProviderKind, type AiSettings,
} from "@labshelf/core";
import { helperCanKeepAiKeyRecords, type ILatexHelper } from "@labshelf/core/helper";
import { bx } from "./bx";
import { createAiCredentialStore, readAiKeys } from "./settings";

export const AI_SETTINGS_STORAGE_KEY = "labshelf.aiSettings";

/** The stored settings, with a connection for each key kept before connections existed, so those keys keep working. */
export async function readAiSettings(): Promise<AiSettings> {
  const raw = ((await bx.storage.local.get(AI_SETTINGS_STORAGE_KEY)) as Record<string, unknown>)[AI_SETTINGS_STORAGE_KEY];
  const keys = await readAiKeys();
  return withLegacyConnections(normalizeAiSettings(raw), { anthropic: keys["anthropic"] !== undefined, openai: keys["openai"] !== undefined });
}

export async function writeAiSettings(settings: AiSettings): Promise<void> {
  await bx.storage.local.set({ [AI_SETTINGS_STORAGE_KEY]: normalizeAiSettings(settings) });
}

/** Today as `YYYY-MM-DD`, the date a key record carries. */
export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** The machine's key records through a ready helper that keeps them; undefined without one. */
export async function readAiKeyRecords(helper: ILatexHelper | undefined): Promise<AiKeyRecords | undefined> {
  if (!helper || !helperCanKeepAiKeyRecords(helper.status())) return undefined;
  return helper.aiKeyRecordsRead();
}

/** Applies `change` to the machine's key records through the helper; does nothing without a ready helper that keeps them. */
export async function updateAiKeyRecords(helper: ILatexHelper | undefined, change: (records: AiKeyRecords) => AiKeyRecords): Promise<void> {
  const current = await readAiKeyRecords(helper);
  if (current === undefined || !helper) return;
  await helper.aiKeyRecordsWrite(change(current));
}

/**
 * Stores a key for a provider pasted outside Settings (the reader's inline form): into the provider's first connection, created when there
 * is none, then records on this machine that the browser has a key for the provider.
 */
export async function saveProviderKey(provider: Exclude<AiProviderKind, "custom">, key: string, helper: ILatexHelper | undefined): Promise<AiConnection> {
  const settings = await readAiSettings();
  let connection = settings.connections.find((c) => c.provider === provider);
  if (!connection) {
    connection = { id: newConnectionId(settings, provider), provider, name: AI_PROVIDER_NAMES[provider] };
    await writeAiSettings({ ...settings, connections: [...settings.connections, connection] });
  }
  await createAiCredentialStore().set(connection.id, key);
  await updateAiKeyRecords(helper, (records) => recordAiKeyAdded(records, provider, "browser", todayIso()));
  return connection;
}
