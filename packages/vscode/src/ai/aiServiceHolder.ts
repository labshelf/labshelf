// The one Similar papers service of the extension, swapped when labshelf.ai.enabled or the embedding settings change; every caller reads it here.
import * as vscode from "vscode";
import {
  AI_DEFAULT_EMBEDDING_MODELS, AI_UNUSABLE_TEXT, createConnectionEmbeddingProvider, formatError, resolveAiUseWithKeys,
  type AiCredentialStore, type AiFetch, type AiService, type AiSettings, type IEmbeddingProvider, type SettingsTabStatus,
} from "@labshelf/core";
import type { ActiveServices } from "../command/index.js";
import type { StartedAiService } from "../activation/startAiService.js";

/** The embedding model Similar papers uses, and why it fell back to word matching when the settings asked for a connection. */
export interface EmbedderChoice { embedder?: IEmbeddingProvider; fallback?: SettingsTabStatus }

/**
 * The embedder of the Similar papers settings: word matching (none) or the picked connection's model. A connection that cannot be used
 * (no key, local only, Anthropic) falls back to word matching and says why; text never goes to a connection that was not chosen.
 */
export async function chooseEmbedder(settings: AiSettings, credentials: AiCredentialStore, fetch: AiFetch): Promise<EmbedderChoice> {
  if (settings.similar.method === "words") return {};
  const use = await resolveAiUseWithKeys(settings, settings.similar, credentials, AI_DEFAULT_EMBEDDING_MODELS);
  const fallback = (why: string): EmbedderChoice => ({ fallback: { text: `Uses word matching instead: ${why}`, tone: "error" } });
  if (typeof use === "string") return fallback(AI_UNUSABLE_TEXT[use]);
  if (use.connection.provider === "anthropic") return fallback("Anthropic has no embedding API");
  return { embedder: createConnectionEmbeddingProvider({ connection: use.connection, key: use.key, model: use.model, fetch }) };
}

export interface AiServiceHolder {
  current(): AiService | null;
  rebuilding(): boolean;
  /** Why the index uses word matching although a connection was picked; undefined otherwise. */
  fallback(): SettingsTabStatus | undefined;
  /** Stops the running service and starts one over the open library with the current settings; `rebuild` then reindexes every paper. */
  restart(options?: { rebuild?: boolean }): Promise<void>;
  /** Reindexes every paper; does nothing while the index is off. */
  rebuild(): Promise<void>;
  onDidChange: vscode.Event<void>;
  dispose(): void;
}

export interface AiServiceHolderDeps {
  enabled(): boolean;
  services(): ActiveServices | null;
  settings(): Promise<AiSettings>;
  credentials: AiCredentialStore;
  fetch: AiFetch;
  start(services: ActiveServices, embedder: IEmbeddingProvider | undefined): Promise<StartedAiService | null>;
}

export function createAiServiceHolder(deps: AiServiceHolderDeps): AiServiceHolder {
  const changed = new vscode.EventEmitter<void>();
  let running: StartedAiService | null = null;
  let fallback: SettingsTabStatus | undefined;
  let rebuilding = false;
  // Restarts run one after another, so two quick changes never leave two indexers attached.
  let queue: Promise<void> = Promise.resolve();

  const rebuild = async (): Promise<void> => {
    const service = running?.service;
    if (!service) return;
    rebuilding = true;
    changed.fire();
    try {
      await service.rebuildAll({ force: true });
    } catch (error) {
      void deps.services()?.logger.log("WARN", "extension", "Rebuilding the AI index failed", { message: formatError(error) });
    } finally {
      rebuilding = false;
      changed.fire();
    }
  };

  const swap = async (rebuildAfter: boolean): Promise<void> => {
    running?.dispose();
    running = null;
    fallback = undefined;
    const services = deps.services();
    if (deps.enabled() && services) {
      const choice = await chooseEmbedder(await deps.settings(), deps.credentials, deps.fetch);
      fallback = choice.fallback;
      running = await deps.start(services, choice.embedder);
    }
    changed.fire();
    if (rebuildAfter) void rebuild();
  };

  return {
    current: () => running?.service ?? null,
    rebuilding: () => rebuilding,
    fallback: () => fallback,
    restart: (options = {}) => (queue = queue.then(() => swap(options.rebuild === true))),
    rebuild,
    onDidChange: changed.event,
    dispose: () => { running?.dispose(); running = null; changed.dispose(); },
  };
}

/** What a change of the settings must restart: the method, connection and model, local only, the connections and their keys (only "words" for word matching). */
export function embedderSignature(settings: AiSettings, keys: readonly string[]): string {
  if (settings.similar.method === "words") return "words";
  const { count: _count, ...similar } = settings.similar;
  return JSON.stringify({ similar, localOnly: settings.localOnly, connections: settings.connections, keys: [...keys].sort() });
}

/**
 * Keeps the holder in step: labshelf.ai.enabled starts or stops the service, and a change of the embedding settings restarts it with the new
 * model and reindexes every paper (the store clears itself on a model change).
 */
export function followAiSettings(holder: AiServiceHolder, store: { onDidChange: vscode.Event<void>; view(): Promise<{ settings: AiSettings; keys: string[] }> }): vscode.Disposable {
  let signature: string | undefined;
  void store.view().then((view) => { signature ??= embedderSignature(view.settings, view.keys); });
  return vscode.Disposable.from(
    vscode.workspace.onDidChangeConfiguration((event) => { if (event.affectsConfiguration("labshelf.ai.enabled")) void holder.restart(); }),
    store.onDidChange(() => {
      void store.view().then((view) => {
        const next = embedderSignature(view.settings, view.keys);
        if (signature !== undefined && next !== signature) void holder.restart({ rebuild: true });
        signature = next;
      });
    }),
  );
}
