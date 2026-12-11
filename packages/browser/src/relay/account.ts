// The browser's relay account: its store (the account in IndexedDB, the Cloudflare tokens through bx.secrets) under a Web Lock, connect and disconnect from one page at a time, and the start-up update of the owner's relay.
import {
  connectRelayAccount, createRelayAccountStore, readRelayWorkerScript, removeRelayAccount, repairOwnRelay, retireRelayIfDue, rotateRelay, systemRelayClock, updateOwnRelay,
  type CloudflareAccount, type ILogger, type RelayAccount, type RelayAccountDeps, type RelayAccountStore, type RelayClock, type RelayLock,
  type RelayRetirement, type RelayRotationOutcome, type StoredLock, type StoredSecret,
} from "@labshelf/core";
import { openDB, type IDBPDatabase } from "idb";
import { bx, createBrowserLogger } from "../platform";
import { runsOnSite } from "../platform/extensionPort";
import { signIn } from "./signIn";

const DB_NAME = "labshelf-relay-account";
const STORE = "secrets";

let opening: Promise<IDBPDatabase> | undefined;

function secretsDb(): Promise<IDBPDatabase> {
  opening ??= openDB(DB_NAME, 1, { upgrade: (db) => { db.createObjectStore(STORE); } }).catch((error: unknown) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

/** The Cloudflare tokens' key in bx.secrets (encrypted on the website, as stored in the extension). */
const TOKENS_SECRET_KEY = "labshelf.relay.cloudflareTokens";

function relayTokensSecret(): StoredSecret {
  return {
    get: async () => {
      const value = await bx.secrets.read(TOKENS_SECRET_KEY);
      return typeof value === "string" ? value : undefined;
    },
    store: (value) => bx.secrets.write(TOKENS_SECRET_KEY, value),
    delete: () => bx.secrets.remove(TOKENS_SECRET_KEY),
  };
}

const CLOUDFLARE_TOKEN_URL = "https://dash.cloudflare.com/oauth2/token";
const SITE_TOKEN_URL = "https://labshelf.org/api/oauth/token";

const CLOUDFLARE_API_PREFIX = "https://api.cloudflare.com/client/v4/";
const SITE_API_PREFIX = "https://labshelf.org/api/cloudflare/";

/** Where a Cloudflare call goes on the website: the token endpoint and the API through labshelf.org's proxies; any other URL as it is. */
export function siteCloudflareUrl(url: string): string {
  if (url === CLOUDFLARE_TOKEN_URL) { return SITE_TOKEN_URL; }
  return url.startsWith(CLOUDFLARE_API_PREFIX) ? SITE_API_PREFIX + url.slice(CLOUDFLARE_API_PREFIX.length) : url;
}

/**
 * The fetch core reaches Cloudflare with. On the website Cloudflare's token endpoint and API send no CORS header, so the token refresh and
 * every API call go through labshelf.org's proxies (documents/contracts/directory.md#endpoints); in the extension it is untouched.
 */
export function tokenFetch(base: typeof fetch, onSite: () => boolean = runsOnSite): typeof fetch {
  return ((input, init) => {
    if (!onSite()) { return base(input, init); }
    const direct = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const routed = siteCloudflareUrl(direct);
    if (routed === direct) { return base(input, init); }
    return base(typeof input === "string" || input instanceof URL ? routed : new Request(routed, input), init);
  }) as typeof fetch;
}

/** The account record lives in IndexedDB; the tokens go through bx.secrets. */
export function createRelayAccountSlot(name: "account" | "tokens"): StoredSecret {
  if (name === "tokens") { return relayTokensSecret(); }
  return {
    get: async () => (await (await secretsDb()).get(STORE, name)) as string | undefined,
    store: async (value) => { await (await secretsDb()).put(STORE, value, name); },
    delete: async () => { await (await secretsDb()).delete(STORE, name); },
  };
}

// Cloudflare rotates the refresh token on every refresh, so every extension page queues on one exclusive lock;
// core re-reads the tokens once it holds it.
const refreshLock: StoredLock = {
  run: (task) => navigator.locks.request("labshelf:relay-account:refresh", { mode: "exclusive" }, task),
};

export function openBrowserRelayAccountStore(logger: ILogger): RelayAccountStore {
  return createRelayAccountStore({ account: createRelayAccountSlot("account"), tokens: createRelayAccountSlot("tokens"), refreshLock }, logger);
}

type RegistrationUpdate = (change: { previousUrl: string; relayUrl: string }) => Promise<void>;
const rotationUpdates = new Map<RegistrationUpdate, ILogger | undefined>();

/**
 * Calls `update` after a rotation on this page has moved the shares, so the directory registration and the cards follow the new relay.
 * Returns the function that stops it. The page's shares register here, since the relay account is made before they exist.
 */
export function onRelayRotated(update: RegistrationUpdate, logger?: ILogger): () => void {
  rotationUpdates.set(update, logger);
  return () => { rotationUpdates.delete(update); };
}

/** Runs every update registered with `onRelayRotated`; both rotation paths (the command and the abuse check) pass it as `updateRegistration`. */
export async function updateRegistrationsAfterRotation(change: { previousUrl: string; relayUrl: string }): Promise<void> {
  // INVARIANT: a rotation that finished is never failed by an update; each failure is logged and the others still run.
  for (const [update, logger] of [...rotationUpdates]) {
    try {
      await update(change);
    } catch (error) {
      await (logger ?? createBrowserLogger()).error("relay", error, { step: "update the registration after a rotation" }).catch(() => undefined);
    }
  }
}

const LOOPBACK_ORIGINS = ["http://127.0.0.1/*"];

// PLATFORM: Firefox MV3 lets the owner revoke site access; tabs.onUpdated then carries no URL and the redirect is never seen.
// The caller reports the refusal, so it is not logged here.
// TRAP: Firefox drops the user gesture once an await waits on another task, so this runs before any such await after the click.
async function requestLoopbackAccess(): Promise<void> {
  // The website talks to 127.0.0.1 as any page does; only the extension needs a host permission for it.
  if (runsOnSite()) { return; }
  if (await bx.permissions.request({ origins: LOOPBACK_ORIGINS })) { return; }
  throw new Error("LabShelf needs access to 127.0.0.1 to finish signing in to Cloudflare. "
    + "Allow it in the add-on's site access settings and try again.");
}

const LIFECYCLE_LOCK = "labshelf:relay-account:lifecycle";

export class RelayAccountBusyError extends Error {
  override readonly name = "RelayAccountBusyError";
  constructor() { super("another LabShelf page is connecting or disconnecting Cloudflare"); }
}

export interface BrowserRelayAccountOptions {
  logger: ILogger;
  fetch?: typeof fetch;
  /** Asked only when the sign-in reaches more than one account; undefined when the owner cancels. */
  chooseAccount(accounts: CloudflareAccount[]): Promise<string | undefined>;
  offerToShares(): Promise<void>;
  withdrawFromShares(relayUrl: string): Promise<void>;
  /** Asks the owner whether to sign in again after Cloudflare refused the stored sign-in. */
  confirmSignInAgain(): Promise<boolean>;
  /** Tests pass a clock that does not wait out the rotation's listing period. */
  clock?: RelayClock;
  /** Runs once connect adopted the LabShelf Workers already in the account (a library set up on labshelf.org/app); never throws. */
  adopted?(): Promise<void>;
  progress?(step: "deploying" | "adopting" | "waiting"): void;
}

export interface BrowserRelayAccount {
  /** The connected relay's address only, never a secret, so a page may show it. */
  status(): Promise<{ relayUrl: string } | undefined>;
  /** The whole connected account, owner secret included, for the page's own shares; never shown. */
  account(): Promise<RelayAccount | undefined>;
  /** Resolves the relay address, or undefined when the owner cancelled at a choice. */
  connect(): Promise<string | undefined>;
  /** Resolves undefined when no account is connected. */
  disconnect(): Promise<{ relayUrl: string } | undefined>;
  /** Moves the shares to a new relay under the update lock; undefined when no account is connected. */
  rotate(): Promise<RelayRotationOutcome | undefined>;
}

/**
 * Runs `task` under the relay lifecycle lock, waiting for a page that holds it: the site's cloud setup, whose second tab then finds the
 * account the first stored rather than deploying again.
 */
export function withRelayLifecycleLock<T>(task: () => Promise<T>): Promise<T> {
  return navigator.locks.request(LIFECYCLE_LOCK, { mode: "exclusive" }, task);
}

// INVARIANT: two pages never deploy or delete at once; the second fails fast rather than repeating the first's work.
function exclusively<T>(task: () => Promise<T>): Promise<T> {
  return navigator.locks.request(LIFECYCLE_LOCK, { ifAvailable: true }, async (lock) => {
    if (!lock) { throw new RelayAccountBusyError(); }
    return task();
  });
}

export function createBrowserRelayAccount(options: BrowserRelayAccountOptions): BrowserRelayAccount {
  const { logger } = options;
  const store = openBrowserRelayAccountStore(logger);
  // PLATFORM: a detached window.fetch throws "Illegal invocation" in Chrome, and core calls it as a method of its deps.
  const fetch = tokenFetch(options.fetch ?? ((input, init) => globalThis.fetch(input, init)));
  const deps: RelayAccountDeps = {
    store, fetch, logger, clock: options.clock ?? systemRelayClock,
    signInAgain: async () => {
      if (!(await options.confirmSignInAgain())) { return false; }
      await requestLoopbackAccess();
      await signIn({ store, fetch, logger });
      return true;
    },
  };
  const connectOnce = async (): Promise<string | undefined> => {
    const existing = await store.get();
    if (existing) { return existing.relayUrl; }
    return connectRelayAccount({
      ...deps,
      // The browser has no pasted-token path: a sign-in tab (extension) or popup (website) always reaches a registered redirect.
      chooseCredential: async () => { await signIn({ store, fetch, logger }); return { kind: "oauth" }; },
      chooseAccount: options.chooseAccount,
      offerToShares: options.offerToShares,
      script: readRelayWorkerScript(),
      ...(options.adopted ? { adopted: options.adopted } : {}),
      ...(options.progress ? { progress: options.progress } : {}),
    });
  };
  return {
    status: () => store.status(),
    account: () => store.get(),
    // INVARIANT: callers reach connect from the owner's dialog click through microtasks only, so the request keeps the gesture.
    connect: async () => {
      await requestLoopbackAccess();
      return exclusively(connectOnce);
    },
    disconnect: () => exclusively(async () => {
      const disconnected = await removeRelayAccount({ ...deps, withdrawFromShares: options.withdrawFromShares });
      return disconnected && { relayUrl: disconnected.relayUrl };
    }),
    rotate: () => rotateRelay({
      ...deps, withLock: relayUpdateLock, script: readRelayWorkerScript(),
      offerToShares: options.offerToShares, withdrawFromShares: options.withdrawFromShares,
      updateRegistration: updateRegistrationsAfterRotation,
    }),
  };
}

const LOG_MODULE = "relay";
const UPDATE_LOCK = "labshelf:relay-account:update";

/**
 * Holds the lock the start-up update holds, so rotation, retirement and the update exclude each other across tabs. It waits for the
 * lock (the start-up update skips instead), and is never taken inside the lifecycle lock.
 */
export const relayUpdateLock: RelayLock = (run) => navigator.locks.request(UPDATE_LOCK, { mode: "exclusive" }, run);

/** The relay account's deps for work the owner did not start: a refused sign-in is never offered again in a new tab. */
export function createBackgroundRelayDeps(logger: ILogger, options: { fetch?: typeof fetch; clock?: RelayClock } = {}): RelayAccountDeps {
  return {
    store: openBrowserRelayAccountStore(logger),
    // PLATFORM: a detached window.fetch throws "Illegal invocation" in Chrome.
    fetch: tokenFetch(options.fetch ?? ((input, init) => globalThis.fetch(input, init))),
    logger, clock: options.clock ?? systemRelayClock,
    // A background check never opens a consent tab the owner did not ask for; a refused sign-in surfaces at the next connect or share.
    signInAgain: async () => false,
  };
}

/** The page's shares, which a start-up repair that rotates the relay moves to the new one. */
export interface RelayStartOptions {
  offerToShares(): Promise<void>;
  withdrawFromShares(relayUrl: string): Promise<void>;
  /** Moves a directory row left on another relay to the current one (the invitations' `syncDirectory`); runs after the repair. */
  syncDirectory?(): Promise<void>;
}

/**
 * On the website: when the stored relay refuses the stored owner secret (a computer adopted the Cloudflare account and reset its secrets),
 * forgets the stored account and tokens, logged at INFO only; the Cloudflare sign-in still opens the Mirror. Resolves whether it forgot.
 * Any other answer, or no answer, keeps the account. SECURITY: the secret goes only to the relay and is never logged.
 */
export async function forgetAdoptedSiteAccount(deps: Pick<RelayAccountDeps, "store" | "fetch" | "logger">): Promise<boolean> {
  const account = await deps.store.get();
  if (!account) { return false; }
  let status: number;
  try {
    const response = await deps.fetch(`${account.relayUrl.replace(/\/+$/, "")}/mirror/status`, { headers: { authorization: `Bearer ${account.ownerSecret}` } });
    status = response.status;
  } catch {
    return false;
  }
  if (status !== 401) { return false; }
  await deps.store.forget();
  await deps.logger.log("INFO", LOG_MODULE, "The relay no longer accepts this site's owner secret; forgot the stored Cloudflare account", { relayUrl: account.relayUrl });
  return true;
}

/** Repairs the owner's relay when it does not answer (address back on, or a new relay for a deleted one), then updates its version. */
export async function updateOwnRelayOnStart(logger: ILogger, options: RelayStartOptions): Promise<void> {
  try {
    await navigator.locks.request(UPDATE_LOCK, { ifAvailable: true }, async (lock) => {
      // Another page holds the lock and does the same check.
      if (!lock) { return; }
      const deps = createBackgroundRelayDeps(logger);
      // The site's account is the one its cloud setup stored; a computer that adopted it leaves the site nothing to update.
      if (runsOnSite() && await forgetAdoptedSiteAccount(deps)) { return; }
      const script = readRelayWorkerScript();
      // This page already holds the update lock, so the repair runs inside it rather than waiting for it again.
      const repair = await repairOwnRelay({
        ...deps, withLock: (run) => run(), script,
        offerToShares: options.offerToShares, withdrawFromShares: options.withdrawFromShares,
        updateRegistration: updateRegistrationsAfterRotation,
      });
      // core logs the details; the owner reconnects Cloudflare from the relay settings when the share Worker is gone.
      if (repair === "shareWorkerMissing") { return; }
      await updateOwnRelay({ ...deps, script });
    });
  } catch (error) {
    await logger.error(LOG_MODULE, error, { step: "update the owner's relay on start" });
  }
  // Outside the lock and after the repair, so the row follows the relay the repair kept or deployed; a failure waits for the next start.
  try {
    if (options.syncDirectory && await createBackgroundRelayDeps(logger).store.get()) { await options.syncDirectory(); }
  } catch (error) {
    await logger.error(LOG_MODULE, error, { step: "move the directory row to the owner's relay" });
  }
}

/** Deletes the relay a rotation replaced once its grace period has passed; resolves undefined when the check failed (logged). */
export async function retireOwnRelayIfDue(
  logger: ILogger, options: { fetch?: typeof fetch; clock?: RelayClock } = {},
): Promise<RelayRetirement | undefined> {
  try {
    return await retireRelayIfDue({ ...createBackgroundRelayDeps(logger, options), withLock: relayUpdateLock });
  } catch (error) {
    await logger.error(LOG_MODULE, error, { step: "retire the rotated-out relay" });
    return undefined;
  }
}
