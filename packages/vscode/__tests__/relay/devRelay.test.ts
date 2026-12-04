/** Pins the dev relay override: with both env vars, sharing reads a stand-in account and the Cloudflare lifecycle sees none. */
import * as vscode from 'vscode';
import type { ILogger, RelayAccount, RelayAccountStore } from '@labshelf/core';
import { DEV_RELAY_SECRET_ENV, DEV_RELAY_URL_ENV, withDevRelayAccount } from '../../src/relay/node/devRelay';
import { registerRelay } from '../../src/relay/node/register';
import { RELAY_CHECK_INTERVAL_MS } from '../../src/relay/node/rotate';

// The relay script is a build-time constant, absent under jest.
jest.mock('@labshelf/core', () => ({ ...jest.requireActual('@labshelf/core'), readRelayWorkerScript: () => 'worker script' }));
jest.mock('vscode', () => ({ ...jest.requireActual('vscode'), CancellationError: class CancellationError extends Error {} }));

const logger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) } as unknown as ILogger;
const LOCAL = 'http://127.0.0.1:8787';
const ENV = { [DEV_RELAY_URL_ENV]: LOCAL, [DEV_RELAY_SECRET_ENV]: 'dev-secret' };

const stored: RelayAccount = {
  credential: { kind: 'token', token: 'token' }, accountId: 'acc', workerName: 'relay', relayUrl: 'https://relay.example',
  ownerSecret: 'secret', kvNamespaceId: 'kv', shareWorker: { name: 'share', url: 'https://share.example', ownerSecret: 's', kvNamespaceId: 'kv-share' },
  retiring: { workerName: 'relay-old', relayUrl: 'https://old.example', ownerSecret: 'o', kvNamespaceId: 'kv-old', retireAfter: 0 },
};

function storedStore(): RelayAccountStore {
  return {
    get: async () => stored, status: async () => ({ relayUrl: stored.relayUrl }), save: jest.fn(async () => undefined), forget: jest.fn(async () => undefined),
    tokens: { get: async () => undefined, store: async () => undefined, delete: async () => undefined },
    refreshLock: { run: (task) => task() },
  } as RelayAccountStore;
}

const realFetch = globalThis.fetch;
const spies: jest.SpyInstance[] = [];
afterEach(() => { spies.splice(0).forEach((spy) => spy.mockRestore()); globalThis.fetch = realFetch; });

describe('dev relay override', () => {
  it('gives sharing the stand-in account for the local relay', async () => {
    const { collab } = withDevRelayAccount(storedStore(), ENV);
    expect(await collab.get()).toEqual({
      relayUrl: LOCAL, ownerSecret: 'dev-secret', accountId: 'local', workerName: 'local', kvNamespaceId: 'local',
      credential: { kind: 'token', token: 'local' },
      shareWorker: { name: 'local', url: LOCAL, ownerSecret: 'dev-secret', kvNamespaceId: 'local' },
    });
    expect(await collab.status()).toEqual({ relayUrl: LOCAL });
  });

  it.each([
    ['no env var', {}],
    ['only the URL', { [DEV_RELAY_URL_ENV]: LOCAL }],
    ['only the secret', { [DEV_RELAY_SECRET_ENV]: 'dev-secret' }],
  ])('leaves both views on the stored account with %s', async (_label, env) => {
    const store = storedStore();
    const views = withDevRelayAccount(store, env);
    expect(views.collab).toBe(store);
    expect(views.lifecycle).toBe(store);
  });

  it('keeps the start-up update, the retirement and the hourly check off Cloudflare', async () => {
    const fetchMock = jest.fn(async () => new Response('{}', { status: 500 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    let hourly: (() => void) | undefined;
    const realSetInterval = globalThis.setInterval;
    spies.push(jest.spyOn(globalThis, 'setInterval').mockImplementation(((handler: () => void, ms?: number) => {
      if (ms === RELAY_CHECK_INTERVAL_MS) { hourly = handler; return 0 as unknown as NodeJS.Timeout; }
      return realSetInterval(handler, ms);
    }) as typeof setInterval));
    const values = new Map<string, string>();
    const secrets = {
      get: jest.fn(async (name: string) => values.get(name)),
      store: jest.fn(async (name: string, value: string) => { values.set(name, value); }),
      delete: jest.fn(async (name: string) => { values.delete(name); }),
    };
    const context = { subscriptions: [], secrets } as unknown as vscode.ExtensionContext;
    const { lifecycle } = withDevRelayAccount(storedStore(), ENV);
    expect(await lifecycle.get()).toBeUndefined();
    registerRelay(context, {
      accounts: lifecycle, logger, offerToShares: jest.fn(async () => undefined), withdrawFromShares: jest.fn(async () => undefined), hasOpenShare: () => true,
    });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    hourly?.();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
