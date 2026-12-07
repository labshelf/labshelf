// Wires core's site Helper client into the website: the pairing secret in the secret store, the remembered library folder, the folder add
// through the Helper's dialog and the poll after a labshelf:// launch.
// CONTRACT: documents/contracts/helper.md#site-path
import { createHelperLibraryFileSystem, createSiteHelperClient, SITE_PORTS } from "@labshelf/core/helper";
import type { HelperSocket, SiteHelperClient, SiteHelperClientDeps, SiteHelperStatus } from "@labshelf/core/helper";
import type { ILogger, LibraryFileSystem } from "@labshelf/core";
import { bx, createBrowserLogger } from "../platform";
import type { SecretStore, StorageAreaLike } from "../platform/secretStore";

/** A folder the Helper serves, as the site sees it: never its path. */
interface HelperFolder { id: string; name: string }

export interface SiteHelperDeps {
  createClient: (deps: SiteHelperClientDeps) => SiteHelperClient;
  openSocket: (url: string) => HelperSocket;
  /** Where the pairing secret is kept, encrypted on the site. */
  secrets: SecretStore;
  /** Where the remembered folder is kept. */
  store: StorageAreaLike;
  label: string;
  logger: ILogger;
  /** Opens the labshelf:// link that starts the Helper. */
  launch: (url: string) => void;
  wait: (ms: number) => Promise<void>;
  now: () => number;
}

export interface SiteHelper {
  readonly client: SiteHelperClient;
  /** Opens labshelf://, then polls the first port about every second for 30 s and connects once it answers; "absent" when it never does. */
  launch(): Promise<SiteHelperStatus>;
  /** The folder this browser last chose on the Helper, if any. */
  rememberedFolder(): Promise<HelperFolder | undefined>;
  forgetFolder(): Promise<void>;
  /** Shows the Helper's folder dialog and remembers the folder; undefined when the user cancels. */
  addFolder(): Promise<HelperFolder | undefined>;
  listFolders(): Promise<HelperFolder[]>;
  folderFileSystem(folderId: string): LibraryFileSystem & { onChanged(listener: (paths: string[]) => void): () => void };
}

const HELPER_LAUNCH_URL = "labshelf://launch";
const PAIRING_KEY = "labshelf.helperPairing";
const FOLDER_KEY = "labshelf.helperFolder";
const POLL_MS = 1000;
const POLL_FOR_MS = 30_000;

function isFolder(value: unknown): value is HelperFolder {
  return typeof value === "object" && value !== null && typeof (value as HelperFolder).id === "string" && typeof (value as HelperFolder).name === "string";
}

function browserLabel(): string {
  const agent = globalThis.navigator?.userAgent ?? "";
  if (/Firefox\//.test(agent)) return "Firefox";
  if (/Edg\//.test(agent)) return "Edge";
  if (/Chrome\//.test(agent)) return "Chrome";
  if (/Safari\//.test(agent)) return "Safari";
  return "Browser";
}

/** Each default is built only when the caller leaves it out, so a test never touches the page's storage. */
const DEFAULTS: { [K in keyof SiteHelperDeps]: () => SiteHelperDeps[K] } = {
  createClient: () => createSiteHelperClient,
  openSocket: () => (url) => new WebSocket(url) as unknown as HelperSocket,
  secrets: () => bx.secrets,
  store: () => bx.storage.local,
  label: () => `LabShelf in ${browserLabel()}`,
  logger: () => createBrowserLogger(),
  launch: () => (url) => { window.location.assign(url); },
  wait: () => (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => () => Date.now(),
};

function withDefaults(deps: Partial<SiteHelperDeps> = {}): SiteHelperDeps {
  const pick = <K extends keyof SiteHelperDeps>(key: K): SiteHelperDeps[K] => deps[key] ?? DEFAULTS[key]();
  return {
    createClient: pick("createClient"), openSocket: pick("openSocket"), secrets: pick("secrets"), store: pick("store"),
    label: pick("label"), logger: pick("logger"), launch: pick("launch"), wait: pick("wait"), now: pick("now"),
  };
}

/** Resolves true when the socket opens, false when it closes first; never times out, since an unanswered Local Network Access prompt keeps it pending. */
function probe(openSocket: (url: string) => HelperSocket, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = openSocket(`ws://127.0.0.1:${port}/`);
    socket.onopen = () => { resolve(true); socket.close(1000, "probe"); };
    socket.onerror = () => undefined;
    socket.onclose = () => resolve(false);
  });
}

export function createSiteHelper(deps?: Partial<SiteHelperDeps>): SiteHelper {
  const d = withDefaults(deps);
  const client = d.createClient({
    openSocket: d.openSocket,
    ports: SITE_PORTS,
    secrets: {
      read: async () => { const value = await d.secrets.read(PAIRING_KEY); return typeof value === "string" ? value : undefined; },
      write: (secret) => d.secrets.write(PAIRING_KEY, secret),
      clear: () => d.secrets.remove(PAIRING_KEY),
    },
    label: d.label,
    logger: d.logger,
  });

  const remember = (folder: HelperFolder): Promise<void> => d.store.set({ [FOLDER_KEY]: { id: folder.id, name: folder.name } });

  return {
    client,
    async launch() {
      d.launch(HELPER_LAUNCH_URL);
      const deadline = d.now() + POLL_FOR_MS;
      let pending: Promise<boolean> | undefined;
      for (;;) {
        pending ??= probe(d.openSocket, SITE_PORTS[0]!);
        const tick = d.wait(POLL_MS);
        const result = await Promise.race([pending, tick.then(() => "tick" as const)]);
        if (result === true) return client.connect();
        if (result === false) { pending = undefined; await tick; }
        // INVARIANT: a socket still pending is waited for past the deadline, never abandoned.
        if (!pending && d.now() >= deadline) return "absent";
      }
    },
    async rememberedFolder() {
      const value = (await d.store.get(FOLDER_KEY))[FOLDER_KEY];
      return isFolder(value) ? { id: value.id, name: value.name } : undefined;
    },
    forgetFolder: () => d.store.remove(FOLDER_KEY),
    async addFolder() {
      const folder = await client.request({ type: "libraryFolderAdd" }, (m) => (m.type === "libraryFolderAdded" ? { done: m.folder } : undefined));
      if (folder) await remember(folder);
      return folder;
    },
    listFolders: () => client.request({ type: "libraryFolders" }, (m) => (m.type === "libraryFolderList" ? { done: m.folders } : undefined)),
    folderFileSystem: (folderId) => createHelperLibraryFileSystem(client, folderId),
  };
}
