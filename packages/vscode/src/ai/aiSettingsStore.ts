// The AI settings of this VS Code: the settings in global state (per app, never synced) and the keys in SecretStorage by connection id.
import * as vscode from "vscode";
import { normalizeAiSettings, withLegacyConnections, type AiCredentialStore, type AiSettings } from "@labshelf/core";

/** Where the settings live in global state; not in setKeysForSync, so they stay on this machine. */
export const AI_SETTINGS_KEY = "labshelf.ai.settings";

const SECRET_PREFIX = "labshelf.ai.";

/** The secret a connection's key is stored under: the ids `anthropic` and `openai` keep the names used before connections existed. */
export function aiSecretName(connectionId: string): string {
  return connectionId === "anthropic" || connectionId === "openai" ? `${SECRET_PREFIX}${connectionId}Key` : `${SECRET_PREFIX}key.${connectionId}`;
}

/** The settings and which connections have a key, as last read. */
interface AiSettingsView { settings: AiSettings; keys: string[] }

export interface AiSettingsStore {
  credentials: AiCredentialStore;
  read(): Promise<AiSettings>;
  write(settings: AiSettings): Promise<void>;
  /** The settings and the connection ids with a stored key, read now. */
  view(): Promise<AiSettingsView>;
  /** The last view read, for callers that must answer at once; empty settings until the first read ends. */
  cached(): AiSettingsView;
  /** Fires after the settings or an AI key change. */
  onDidChange: vscode.Event<void>;
  dispose(): void;
}

type StoreContext = Pick<vscode.ExtensionContext, "globalState" | "secrets">;

/** Builds the store; `createAiSettingsStoreOnce` keeps one per extension. */
export function createAiSettingsStore(context: StoreContext): AiSettingsStore {
  const { globalState, secrets } = context;
  const changed = new vscode.EventEmitter<void>();
  let last: AiSettingsView = { settings: normalizeAiSettings(undefined), keys: [] };
  const credentials: AiCredentialStore = {
    get: async (id) => (await secrets.get(aiSecretName(id)))?.trim() || undefined,
    set: async (id, key) => { await secrets.store(aiSecretName(id), key); },
    delete: async (id) => { await secrets.delete(aiSecretName(id)); },
  };
  const read = async (): Promise<AiSettings> => {
    const legacy = { anthropic: Boolean(await credentials.get("anthropic")), openai: Boolean(await credentials.get("openai")) };
    return withLegacyConnections(normalizeAiSettings(globalState.get<unknown>(AI_SETTINGS_KEY)), legacy);
  };
  const view = async (): Promise<AiSettingsView> => {
    const settings = await read();
    const keyed = await Promise.all(settings.connections.map(async (c) => ((await credentials.get(c.id)) ? c.id : undefined)));
    last = { settings, keys: keyed.filter((id): id is string => id !== undefined) };
    return last;
  };
  const fire = (): void => { void view().finally(() => changed.fire()); };
  const subscription = secrets.onDidChange((event) => { if (event.key.startsWith(SECRET_PREFIX)) fire(); });
  void view();
  return {
    credentials,
    read,
    write: async (settings) => {
      await globalState.update(AI_SETTINGS_KEY, normalizeAiSettings(settings));
      await view();
      changed.fire();
    },
    view,
    cached: () => last,
    onDidChange: changed.event,
    dispose: () => { subscription.dispose(); changed.dispose(); },
  };
}

const stores = new WeakMap<object, AiSettingsStore>();

/** The one store of this extension, built on the first call and disposed with it. */
export function createAiSettingsStoreOnce(context: vscode.ExtensionContext): AiSettingsStore {
  let store = stores.get(context);
  if (!store) {
    store = createAiSettingsStore(context);
    stores.set(context, store);
    context.subscriptions.push(store);
  }
  return store;
}
