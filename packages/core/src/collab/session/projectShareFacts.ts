// Serves the project list what the connected shares record of their owner and last edit, and tells it when that changes.
import type { Doc, YMapEvent } from "yjs";
import { systemScheduler, type SessionScheduler } from "../channel.js";
import { readShareFacts, readShareIndexDocActivity, type ShareFacts } from "../shareActivity.js";
import type { ShareConnection } from "./shareConnection.js";

/** Long enough that a burst of index updates costs one list refresh. */
export const SHARE_FACTS_DEBOUNCE_MS = 2000;

export interface ProjectShareFactsOptions {
  /** The share's connection on this device, or undefined while it is not connected. */
  connection(shareId: string): Pick<ShareConnection, "session"> | undefined;
  connections(): readonly Pick<ShareConnection, "shareId" | "session">[];
  onConnectionsChange(listener: () => void): () => void;
  /** This user's name, the one the shares record. */
  self(): string;
  scheduler?: SessionScheduler;
  debounceMs?: number;
}

export interface ProjectShareFactsSource {
  /** Undefined while the share is not connected on this device. */
  facts(shareId: string): Promise<ShareFacts | undefined>;
  /** Fires, debounced, when a share connects or leaves, or its `share` or `activity` map changes. */
  onChange(listener: () => void): () => void;
  dispose(): void;
}

export function createProjectShareFacts(options: ProjectShareFactsOptions): ProjectShareFactsSource {
  const scheduler = options.scheduler ?? systemScheduler;
  const debounceMs = options.debounceMs ?? SHARE_FACTS_DEBOUNCE_MS;
  const listeners = new Set<() => void>();
  const watched = new Map<Doc, () => void>();
  let cancel: (() => void) | undefined;
  const fire = (): void => {
    cancel = undefined;
    [...listeners].forEach((listener) => listener());
  };
  const changed = (): void => { cancel ??= scheduler.after(debounceMs, fire); };
  const onMap = (event: YMapEvent<unknown>): void => { if (event.keysChanged.size > 0) { changed(); } };
  const follow = (): void => {
    const current = new Set(options.connections().map((connection) => connection.session.index));
    for (const [index, stop] of watched) { if (!current.has(index)) { stop(); watched.delete(index); } }
    for (const index of current) {
      if (watched.has(index)) { continue; }
      const maps = [index.getMap<unknown>("share"), readShareIndexDocActivity(index)];
      maps.forEach((map) => map.observe(onMap));
      watched.set(index, () => maps.forEach((map) => map.unobserve(onMap)));
    }
  };
  follow();
  const stopConnections = options.onConnectionsChange(() => { follow(); changed(); });
  return {
    facts: async (shareId) => {
      const connection = options.connection(shareId);
      return connection ? readShareFacts(connection.session.index, options.self()) : undefined;
    },
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    dispose: () => {
      stopConnections();
      cancel?.();
      watched.forEach((stop) => stop());
      watched.clear();
      listeners.clear();
    },
  };
}
