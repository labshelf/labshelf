// The website's stand-in for a chrome.storage area: one IndexedDB object store, structured-cloned values, and an onChanged
// event for local writes and for writes made by another tab of the same origin (announced over a BroadcastChannel).

/** What changed under one key; both are undefined-able like chrome.storage.StorageChange. */
interface WebStorageChange { oldValue?: unknown; newValue?: unknown }
export type WebStorageChanges = Record<string, WebStorageChange>;
type ChangeListener = (changes: WebStorageChanges) => void;

export interface WebStorageArea {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  clear(): Promise<void>;
  onChanged: {
    addListener(listener: ChangeListener): void;
    removeListener(listener: ChangeListener): void;
    hasListener(listener: ChangeListener): boolean;
  };
}

const STORE = "items";

/** Resolves with an IndexedDB request's result. */
export const request = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

/** Resolves when an IndexedDB transaction completes, rejects when it fails or aborts. */
export const finished = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("storage transaction aborted"));
  });

/** Values are read from `globalThis` at call time, so a test or a polyfill installed later is honoured. */
const cloneValue = <T>(value: T): T => (value === undefined ? value : structuredClone(value));

export function createWebStorageArea(options: { dbName: string; channelName: string; indexedDB?: IDBFactory }): WebStorageArea {
  const { dbName, channelName } = options;
  const listeners = new Set<ChangeListener>();
  let dbPromise: Promise<IDBDatabase> | undefined;
  let channel: BroadcastChannel | undefined;

  const openDb = (): Promise<IDBDatabase> => {
    dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
      const factory = options.indexedDB ?? globalThis.indexedDB;
      const req = factory.open(dbName, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  };

  const emit = (changes: WebStorageChanges): void => {
    for (const listener of [...listeners]) queueMicrotask(() => listener(changes));
  };

  /** One channel per area: a channel never hears its own messages, so a write is announced once to its writer. */
  const openChannel = (): BroadcastChannel | undefined => {
    if (channel || typeof globalThis.BroadcastChannel === "undefined") return channel;
    channel = new globalThis.BroadcastChannel(channelName);
    channel.onmessage = (event: MessageEvent) => {
      const changes = event.data as WebStorageChanges | null;
      if (changes && typeof changes === "object") emit(changes);
    };
    // Node keeps its event loop alive for an open channel; a browser has no such method.
    (channel as unknown as { unref?: () => void }).unref?.();
    return channel;
  };

  const announce = (changes: WebStorageChanges): void => {
    if (Object.keys(changes).length === 0) return;
    openChannel()?.postMessage(changes);
    emit(changes);
  };

  const write = async (apply: (store: IDBObjectStore) => Promise<WebStorageChanges>): Promise<void> => {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    const done = finished(tx);
    const changes = await apply(tx.objectStore(STORE));
    await done;
    announce(changes);
  };

  return {
    async get(keys) {
      const db = await openDb();
      const store = db.transaction(STORE, "readonly").objectStore(STORE);
      const wanted = keys === undefined || keys === null ? undefined : Array.isArray(keys) ? keys : [keys];
      const names = wanted ?? ((await request(store.getAllKeys())) as string[]);
      const out: Record<string, unknown> = {};
      await Promise.all(names.map(async (name) => {
        const value = await request(store.get(name));
        if (value !== undefined) out[name] = value;
      }));
      return out;
    },
    async set(items) {
      await write(async (store) => {
        const changes: WebStorageChanges = {};
        for (const [key, value] of Object.entries(items)) {
          const oldValue = await request(store.get(key));
          store.put(value, key);
          changes[key] = { oldValue: cloneValue(oldValue), newValue: cloneValue(value) };
        }
        return changes;
      });
    },
    async remove(keys) {
      await write(async (store) => {
        const changes: WebStorageChanges = {};
        for (const key of Array.isArray(keys) ? keys : [keys]) {
          const oldValue = await request(store.get(key));
          if (oldValue === undefined) continue;
          store.delete(key);
          changes[key] = { oldValue: cloneValue(oldValue), newValue: undefined };
        }
        return changes;
      });
    },
    async clear() {
      await write(async (store) => {
        const changes: WebStorageChanges = {};
        const names = (await request(store.getAllKeys())) as string[];
        for (const key of names) changes[key] = { oldValue: await request(store.get(key)), newValue: undefined };
        store.clear();
        return changes;
      });
    },
    onChanged: {
      addListener(listener) { listeners.add(listener); openChannel(); },
      removeListener(listener) { listeners.delete(listener); },
      hasListener: (listener) => listeners.has(listener),
    },
  };
}
