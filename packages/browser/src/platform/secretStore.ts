// Keeps secret values (AI keys, collab share keys, relay tokens, the Helper pairing secret) in a storage area, encrypted with AES-GCM under a
// non-extractable CryptoKey kept in IndexedDB on the website, and as they are in the extension.
// SECURITY: this protects data at rest and an export of storage, not against script running on the origin, which can call the key like
// this module does; the site's Content Security Policy is the defence against injected script.
import { finished, request } from "./webStorageArea";

/** The part of a storage area (bx.storage.local, the site's IndexedDB area) a secret store needs. */
export interface StorageAreaLike {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

/** Reads and writes JSON values under storage keys; read gives undefined for a key that is absent or cannot be decrypted. */
export interface SecretStore {
  read(storageKey: string): Promise<unknown>;
  write(storageKey: string, value: unknown): Promise<void>;
  remove(storageKey: string): Promise<void>;
}

const KEY_DB_NAME = "labshelf-secrets";
const KEY_DB_VERSION = 1;
const KEY_STORE = "keys";
const KEY_RECORD = "wrap";
const IV_BYTES = 12;

// The base64 pair is kept here rather than imported from @labshelf/core: bx.ts loads this module in every extension page and content
// script, and the core root would come with it.
const toBase64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

interface SealedValue { v: 1; iv: string; data: string }

function isSealedValue(value: unknown): value is SealedValue {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return record["v"] === 1 && typeof record["iv"] === "string" && typeof record["data"] === "string";
}

function openKeyDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = factory.open(KEY_DB_NAME, KEY_DB_VERSION);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(KEY_STORE)) open.result.createObjectStore(KEY_STORE);
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

/** Runs `use` against the key store in one transaction and resolves with its result once the transaction completes. */
async function withKeyStore<T>(factory: IDBFactory, mode: IDBTransactionMode, use: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const db = await openKeyDb(factory);
  try {
    const tx = db.transaction(KEY_STORE, mode);
    const [result] = await Promise.all([use(tx.objectStore(KEY_STORE)), finished(tx)]);
    return result;
  } finally {
    db.close();
  }
}

/**
 * The website's secret store: each write stores `{ v: 1, iv, data }` under the same storage key, data being the AES-GCM 256 encryption of
 * the value's JSON with a fresh 12-byte iv. The key is generated once, not extractable, and kept in IndexedDB `labshelf-secrets`. A value
 * that cannot be decrypted (key deleted, value tampered or never encrypted) reads as undefined and is logged once per storage key.
 */
export function createSecretStore(options: { area: StorageAreaLike; keyDb?: IDBFactory; crypto?: SubtleCrypto; logger?: { warn(message: string): void } }): SecretStore {
  const { area } = options;
  const keyDb = (): IDBFactory => options.keyDb ?? globalThis.indexedDB;
  const subtle = (): SubtleCrypto => options.crypto ?? globalThis.crypto.subtle;
  const logger = options.logger ?? console;
  const warned = new Set<string>();

  // The key is looked up on every call, so a key record deleted meanwhile is noticed rather than kept alive by a cache.
  const existingKey = async (): Promise<CryptoKey | undefined> =>
    withKeyStore(keyDb(), "readonly", async (store) => (await request(store.get(KEY_RECORD))) as CryptoKey | undefined);

  const keyForWrite = async (): Promise<CryptoKey> => {
    const current = await existingKey();
    if (current) return current;
    const fresh = await subtle().generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    // INVARIANT: get and add in one transaction, so two tabs generating at once both end up with the key that was stored first.
    return withKeyStore(keyDb(), "readwrite", async (store) => {
      const stored = (await request(store.get(KEY_RECORD))) as CryptoKey | undefined;
      if (stored) return stored;
      await request(store.put(fresh, KEY_RECORD));
      return fresh;
    });
  };

  const unreadable = (storageKey: string): undefined => {
    if (!warned.has(storageKey)) {
      warned.add(storageKey);
      logger.warn(`secret store: the value under ${storageKey} cannot be decrypted and reads as missing`);
    }
    return undefined;
  };

  return {
    async read(storageKey) {
      const raw = (await area.get(storageKey))[storageKey];
      if (raw === undefined) return undefined;
      if (!isSealedValue(raw)) return unreadable(storageKey);
      try {
        const key = await existingKey();
        if (!key) return unreadable(storageKey);
        const plain = await subtle().decrypt({ name: "AES-GCM", iv: fromBase64(raw.iv) as BufferSource }, key, fromBase64(raw.data) as BufferSource);
        return JSON.parse(new TextDecoder().decode(plain)) as unknown;
      } catch {
        return unreadable(storageKey);
      }
    },
    async write(storageKey, value) {
      const key = await keyForWrite();
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const data = await subtle().encrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, new TextEncoder().encode(JSON.stringify(value)) as BufferSource);
      const sealed: SealedValue = { v: 1, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
      await area.set({ [storageKey]: sealed });
    },
    async remove(storageKey) {
      await area.remove(storageKey);
    },
  };
}

/** The extension's secret store: values are kept as they are in the area, as the extension always has. */
export function createPlainSecretStore(area: StorageAreaLike): SecretStore {
  return {
    async read(storageKey) { return (await area.get(storageKey))[storageKey]; },
    async write(storageKey, value) { await area.set({ [storageKey]: value }); },
    async remove(storageKey) { await area.remove(storageKey); },
  };
}
