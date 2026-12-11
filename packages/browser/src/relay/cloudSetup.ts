// Sets up a cloud library from labshelf.org/app for a Cloudflare account with no LabShelf yet: the Workers in the owner's account (or the
// ones a stored account already has), the owner email, the cloud-primary setting, the library's identity and its directory row.
// CONTRACT: documents/contracts/remote-library.md#switch
import {
  assertRelayServing, connectRelayAccount, createAccessTokenReader, createDirectoryClient, createMirrorRelay, readCloudflareEmail,
  readRelayWorkerScript, repairOwnRelay, systemRelayClock, type CloudflareAccount, type RelayAccountDeps, exportIdentity, fingerprint, generateIdentity, importIdentity, inboxToken, isIdentityJwk, publicKeys,
  type DirectoryClient, type ILogger, type Identity, type MirrorRelay, type RelayAccount,
} from "@labshelf/core";
import { bx } from "../platform";
import { createRelayAccountSlot, openBrowserRelayAccountStore, relayUpdateLock, tokenFetch, withRelayLifecycleLock } from "./account";

const LOG_MODULE = "relay.cloudSetup";

/** The phases the gate names while the setup runs. */
export type CloudSetupStep = "creating" | "publishing" | "registering";

export const CLOUD_SETUP_PROGRESS: Record<CloudSetupStep, string> = {
  creating: "Creating your library in Cloudflare…",
  publishing: "Waiting for Cloudflare to publish it (can take a few minutes)…",
  registering: "Connecting your library to LabShelf…",
};

export const CLOUD_SETUP_EXPLANATION = "LabShelf sets up your library in your own Cloudflare account, on the free plan: two small Workers that "
  + "store and serve it. Nothing is stored on LabShelf's servers.";

const NO_EMAIL = "Cloudflare did not tell LabShelf your account's email, which the library needs to know you. Sign in with Cloudflare again.";

export interface CloudSetupDeps {
  logger: ILogger;
  progress(step: CloudSetupStep): void;
  /**
   * The stored account once its relay serves, or a new one deployed in the signed-in account (stored before it waits, so a retry reuses it
   * and leaves no orphan Workers); undefined when the owner cancelled at the account choice. `publishing` is told when it starts waiting.
   */
  account(publishing: () => void): Promise<RelayAccount | undefined>;
  /** The signed-in Cloudflare access token. */
  accessToken(account: RelayAccount): Promise<string>;
  readEmail(accessToken: string): Promise<string | undefined>;
  mirror(account: RelayAccount): Pick<MirrorRelay, "putOwner" | "setSettings">;
  /** The library's identity, made once and kept on this site. */
  identity(): Promise<Identity>;
  directory(accessToken: string): Pick<DirectoryClient, "register">;
}

/**
 * Runs the whole setup; resolves the relay address, or undefined when the owner cancelled. Every step may run again: a retry after a
 * failure reuses the stored account, stores the same email and setting and registers the same row. SECURITY: no token, owner secret or
 * private key is logged.
 */
export async function setUpCloudLibrary(deps: CloudSetupDeps): Promise<string | undefined> {
  deps.progress("creating");
  const account = await deps.account(() => deps.progress("publishing"));
  if (!account) { return undefined; }
  const token = await deps.accessToken(account);
  const email = await deps.readEmail(token);
  if (!email) { throw new Error(NO_EMAIL); }
  deps.progress("registering");
  const mirror = deps.mirror(account);
  await mirror.putOwner(email);
  await mirror.setSettings({ cloudPrimary: true });
  const keys = await publicKeys(await deps.identity());
  const own = await fingerprint(keys.encryptionKey, keys.signingKey);
  await deps.directory(token).register({ inboxUrl: account.relayUrl, inboxToken: await inboxToken(account.ownerSecret, own), ...keys });
  await deps.logger.log("INFO", LOG_MODULE, "Set up the cloud library", { relayUrl: account.relayUrl });
  return account.relayUrl;
}

/** A string slot (the site encrypts it, as the relay tokens). */
export interface SecretSlot { get(): Promise<string | undefined>; store(value: string): Promise<void> }

/** Loads the identity kept in `slot`, or makes one and keeps it; a malformed record is replaced. */
export async function loadOrCreateIdentity(slot: SecretSlot): Promise<Identity> {
  const stored = await slot.get();
  if (stored !== undefined) {
    try {
      const jwk: unknown = JSON.parse(stored);
      if (isIdentityJwk(jwk)) { return await importIdentity(jwk); }
    } catch {
      // A record that cannot be read is replaced below.
    }
  }
  const identity = await generateIdentity();
  await slot.store(JSON.stringify(await exportIdentity(identity)));
  return identity;
}

const IDENTITY_SECRET_KEY = "labshelf.relay.cloudIdentity";

export interface SiteCloudSetupOptions {
  logger: ILogger;
  progress(step: CloudSetupStep): void;
  /** Asked only when the sign-in reaches more than one Cloudflare account; undefined when the owner cancels. */
  chooseAccount(accounts: CloudflareAccount[]): Promise<string | undefined>;
  fetch?: typeof fetch;
}

/**
 * The setup's deps on the website: the relay account store (the popup's tokens must already be in its tokens slot), every Cloudflare call
 * through labshelf.org's proxy, the relay's owner routes and the directory called directly.
 */
export function createSiteCloudSetupDeps(options: SiteCloudSetupOptions): CloudSetupDeps {
  const { logger } = options;
  const store = openBrowserRelayAccountStore(logger);
  // PLATFORM: a detached window.fetch throws "Illegal invocation" in Chrome.
  const doFetch = tokenFetch(options.fetch ?? ((input, init) => globalThis.fetch(input, init)), () => true);
  // Nothing here runs without the owner's click, and the popup tokens were just stored, so a refused sign-in fails the setup.
  const relayDeps: RelayAccountDeps = { store, fetch: doFetch, logger, clock: systemRelayClock, signInAgain: async () => false };
  const identitySlot: SecretSlot = {
    get: async () => { const value = await bx.secrets.read(IDENTITY_SECRET_KEY); return typeof value === "string" ? value : undefined; },
    store: (value) => bx.secrets.write(IDENTITY_SECRET_KEY, value),
  };
  const storedOrConnected = async (publishing: () => void): Promise<RelayAccount | undefined> => {
    const existing = await store.get();
    if (existing) {
      publishing();
      await assertRelayServing({ relayUrl: existing.relayUrl, fetch: doFetch, logger, clock: systemRelayClock });
      return existing;
    }
    // Adopts the LabShelf Workers the account already has (the share Worker of a library whose relay is gone), else deploys new ones.
    await connectRelayAccount({
      ...relayDeps,
      chooseCredential: async () => ({ kind: "oauth" }),
      chooseAccount: options.chooseAccount,
      // The site has no shares of its own yet to offer the relay to.
      offerToShares: async () => undefined,
      script: readRelayWorkerScript(),
      progress: (step) => { if (step === "waiting") { publishing(); } },
    });
    return store.get();
  };
  return {
    logger,
    progress: options.progress,
    account: async (publishing) => {
      // A stored account whose relay Cloudflare no longer has gets a new relay bound to the same share Worker, which holds the library.
      // The update lock is never taken inside the lifecycle lock, so the repair runs first.
      const repair = await repairOwnRelay({
        ...relayDeps, withLock: relayUpdateLock, script: readRelayWorkerScript(),
        offerToShares: async () => undefined, withdrawFromShares: async () => undefined,
      });
      if (repair === "shareWorkerMissing") {
        // The library went with its share Worker; the stored account names Workers Cloudflare no longer has. The sign-in stays.
        await logger.log("WARN", LOG_MODULE, "The stored account's Workers are gone; setting up the library again");
        await createRelayAccountSlot("account").delete();
      }
      // INVARIANT: two tabs never deploy at once; the second waits here and then reuses the account the first stored.
      return withRelayLifecycleLock(() => storedOrConnected(publishing));
    },
    accessToken: (account) => createAccessTokenReader(relayDeps, account.credential)(),
    readEmail: (token) => readCloudflareEmail(token, doFetch),
    mirror: (account) => createMirrorRelay({ relayUrl: account.relayUrl, ownerSecret: account.ownerSecret, deviceId: "labshelf.org", fetch: doFetch }),
    identity: () => loadOrCreateIdentity(identitySlot),
    directory: (token) => createDirectoryClient({ accessToken: async () => token, fetch: doFetch }),
  };
}

/** Moves the popup sign-in's tokens into the site's relay account store, which the setup and later visits read them from. */
export async function keepSignInTokens(tokens: string): Promise<void> {
  await createRelayAccountSlot("tokens").store(tokens);
}
