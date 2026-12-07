// The capture inbox and the site side of the background: every capture is put in an IndexedDB inbox first and leaves it only
// when the app on the site acks it; captures go to the app tabs that said hello (their ids kept in storage.session, which
// outlives a stopped worker), and library.lookup reads the library index the site pushes.
// Spike (documents/plans/website-app/research/spike.md): tabs.query by URL finds no site tab without the tabs permission.
import { deriveParentDir } from "@labshelf/core";
import { deriveIndexKeys, encodeBase64 } from "../platform/siteIndex";
import type { ImportedPaper, PaperRecord } from "@labshelf/core";
import type { LibraryMutations } from "../storage";
import type {
  InboxItem, LibraryFindItem, LibraryFindReply, SiteCaptureEvent, SiteHelloReply, SiteIndex,
} from "../platform/messages";

const DB_NAME = "labshelf-capture-inbox";
const STORE = "captures";
const APP_TABS_KEY = "labshelf.appTabs";
const INDEX_KEY = "labshelf.siteIndex";

interface CaptureInbox {
  put(item: InboxItem): Promise<void>;
  /** Every item not acked yet; reading never removes one. */
  drain(): Promise<InboxItem[]>;
  ack(ids: string[]): Promise<void>;
}

export function createCaptureInbox(db?: IDBFactory): { put(item: InboxItem): Promise<void>; drain(): Promise<InboxItem[]>; ack(ids: string[]): Promise<void> } {
  let opened: Promise<IDBDatabase> | undefined;
  const open = (): Promise<IDBDatabase> => {
    opened ??= new Promise((resolve, reject) => {
      const request = (db ?? indexedDB).open(DB_NAME, 1);
      request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: "id" }); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return opened;
  };
  const run = async <T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
    const tx = (await open()).transaction(STORE, mode);
    const request = body(tx.objectStore(STORE));
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  return {
    put: async (item) => { await run("readwrite", (s) => { s.put(item); }); },
    drain: async () => ((await run<InboxItem[]>("readonly", (s) => s.getAll() as IDBRequest<InboxItem[]>)) ?? []),
    ack: async (ids) => { await run("readwrite", (s) => { for (const id of ids) s.delete(id); }); },
  };
}


// ----- The background's side of the bridge

interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
}

export interface SiteBridgeHostDeps {
  inbox: CaptureInbox;
  /** storage.session: the app tab ids. */
  session: StorageArea;
  /** storage.local: the site's index. */
  local: StorageArea;
  sendToTab(tabId: number, message: SiteCaptureEvent): Promise<unknown>;
}

export interface SiteBridgeHost {
  /** Puts the capture in the inbox, then hands it to every app tab; a tab that does not answer is forgotten. */
  queue(item: InboxItem): Promise<{ delivered: number }>;
  /** An app tab's handshake: remembers the tab and returns the inbox. */
  hello(tabId: number): Promise<SiteHelloReply>;
  ack(ids: string[]): Promise<void>;
  /** Stores the site's index unless the stored one is newer. */
  storeIndex(index: SiteIndex): Promise<{ stored: boolean }>;
  /** The papers of `items` the site's index holds; empty without an index. */
  lookup(items: LibraryFindItem[]): Promise<LibraryFindReply>;
}

export function createSiteBridgeHost(deps: SiteBridgeHostDeps): SiteBridgeHost {
  const appTabs = async (): Promise<number[]> => ((await deps.session.get(APP_TABS_KEY))[APP_TABS_KEY] as number[] | undefined) ?? [];
  const storedIndex = async (): Promise<SiteIndex | undefined> => (await deps.local.get(INDEX_KEY))[INDEX_KEY] as SiteIndex | undefined;
  return {
    async queue(item) {
      await deps.inbox.put(item);
      const tabs = await appTabs();
      const alive: number[] = [];
      for (const tabId of tabs) {
        try {
          await deps.sendToTab(tabId, { type: "site.capture", item });
          alive.push(tabId);
        } catch {
          // The tab closed or left the app; it says hello again when it comes back.
        }
      }
      if (alive.length !== tabs.length) await deps.session.set({ [APP_TABS_KEY]: alive });
      return { delivered: alive.length };
    },
    async hello(tabId) {
      const tabs = await appTabs();
      if (!tabs.includes(tabId)) await deps.session.set({ [APP_TABS_KEY]: [...tabs, tabId] });
      return { items: await deps.inbox.drain() };
    },
    ack: (ids) => deps.inbox.ack(ids),
    async storeIndex(index) {
      const current = await storedIndex();
      if (current && current.version > index.version) return { stored: false };
      await deps.local.set({ [INDEX_KEY]: index });
      return { stored: true };
    },
    async lookup(items) {
      const index = await storedIndex();
      const out: LibraryFindReply = {};
      if (!index) return out;
      const byKey = new Map<string, SiteIndex["papers"][number]>();
      for (const paper of index.papers) for (const key of paper.keys) byKey.set(key, paper);
      for (const item of items) {
        const hit = (await deriveIndexKeys(item)).map((k) => byKey.get(k)).find((p) => p !== undefined);
        if (hit) out[item.key] = { id: hit.id, path: hit.path, folder: deriveParentDir(hit.path, "/"), hasPdf: hit.pdf };
      }
      return out;
    },
  };
}

/** Extras of a capture that the import itself does not carry. */
interface InboxCaptureExtras {
  note?: string | undefined;
}

/**
 * `base` with importPaper replaced by a queued capture: the capture code keeps its PDF search and "ask" flow, and the paper is
 * written by the app on the site. The returned record is provisional: its id is the inbox item's.
 */
export function createInboxMutations(base: LibraryMutations, host: () => SiteBridgeHost, extras: InboxCaptureExtras = {}): LibraryMutations {
  return {
    ...base,
    async importPaper(folder: string, paper: ImportedPaper): Promise<PaperRecord> {
      const item = createInboxItem(folder, paper.metadata, paper.pdf, paper.pdfVersion, {
        tags: (paper.extra as { tags?: string[] } | undefined)?.tags, note: extras.note,
      });
      await host().queue(item);
      return { id: item.id, path: folder, title: item.metadata.title, status: "unread" } as unknown as PaperRecord;
    },
  };
}

export function createInboxItem(
  folder: string,
  metadata: InboxItem["metadata"],
  pdf: Uint8Array | undefined,
  pdfVersion: InboxItem["pdfVersion"] | undefined,
  more: { tags?: string[] | undefined; note?: string | undefined } = {},
): InboxItem {
  return {
    id: crypto.randomUUID(),
    at: Date.now(),
    folder,
    metadata,
    ...(pdf ? { pdf: encodeBase64(pdf) } : {}),
    ...(pdfVersion ? { pdfVersion } : {}),
    ...(more.tags?.length ? { tags: more.tags } : {}),
    ...(more.note ? { note: more.note } : {}),
  };
}
