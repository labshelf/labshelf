// Lets a developer share against a relay on their own machine: env vars stand in for the owner's Cloudflare account.
// CONTRACT: documents/contracts/relay.md
import type { RelayAccount, RelayAccountStore } from "@labshelf/core";

export const DEV_RELAY_URL_ENV = "LABSHELF_DEV_RELAY_URL";
export const DEV_RELAY_SECRET_ENV = "LABSHELF_DEV_RELAY_SECRET";

/** The account sharing reads, and the one the Cloudflare lifecycle (connect, update, rotation, abuse check, retirement) reads. */
export interface RelayAccountViews {
  collab: RelayAccountStore;
  lifecycle: RelayAccountStore;
}

/** The stand-in account for a relay at `relayUrl` that takes `ownerSecret`; every Cloudflare field reads `local`. */
function createDevRelayAccount(relayUrl: string, ownerSecret: string): RelayAccount {
  return {
    relayUrl, ownerSecret, accountId: "local", workerName: "local", kvNamespaceId: "local",
    credential: { kind: "token", token: "local" },
    shareWorker: { name: "local", url: relayUrl, ownerSecret, kvNamespaceId: "local" },
  };
}

/**
 * Without both env vars, both views are the stored account. With them, sharing gets the stand-in account and the lifecycle
 * sees no account at all, so nothing runs against api.cloudflare.com with the stand-in's fake credential.
 */
export function withDevRelayAccount(stored: RelayAccountStore, env: Record<string, string | undefined>): RelayAccountViews {
  const relayUrl = env[DEV_RELAY_URL_ENV];
  const ownerSecret = env[DEV_RELAY_SECRET_ENV];
  if (!relayUrl || !ownerSecret) { return { collab: stored, lifecycle: stored }; }
  const account = createDevRelayAccount(relayUrl, ownerSecret);
  return {
    collab: { ...stored, get: async () => account, status: async () => ({ relayUrl }) },
    lifecycle: { ...stored, get: async () => undefined, status: async () => undefined },
  };
}
