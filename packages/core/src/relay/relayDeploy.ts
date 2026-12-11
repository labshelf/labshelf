// Deploys, updates and removes the relay Worker and the share Worker through the Cloudflare API client.

import { bytesToBase64Url, bytesToHex } from "../encoding/index.js";
import type { ILogger } from "../ports/index.js";
import {
  CloudflareApiError, compareWorkerBuilds, createCloudflareClient, fetchWorkerVersion, formatWorkerBuild, parseWorkerBuild,
  type CloudflareClient, type DeployedWorkerVersion,
} from "./relayClient.js";
import { RELAY_MIGRATIONS, SHARE_MIGRATIONS, type RelayMigration } from "./relayPaths.js";

const COMPATIBILITY_DATE = "2026-10-01";
const SCRIPT_FILE = "worker.js";

/** What sets a Worker's bindings apart: the relay reaches `Mirror` in the share Worker by its script name. */
type WorkerKind = { kind: "relay"; shareWorkerName: string } | { kind: "share"; r2Bucket?: string | undefined };

interface WorkerUpload {
  accountId: string; workerName: string; script: string; kvNamespaceId: string;
  worker: WorkerKind;
  /** The steps the Worker has not applied yet; empty keeps its classes as they are. */
  migrations: readonly RelayMigration[];
  /** The tag the Worker is on; undefined for a new Worker. */
  fromTag: string | undefined;
}

/** Cloudflare's multi-step migration form: from the deployed tag to the last step's, each step without its tag. */
function migrationsField(pending: readonly RelayMigration[], fromTag: string | undefined): Record<string, unknown> {
  const last = pending.at(-1);
  if (!last) { return {}; }
  const steps = pending.map(({ tag: _tag, ...step }) => step);
  return { migrations: { ...(fromTag === undefined ? {} : { old_tag: fromTag }), new_tag: last.tag, steps } };
}

// CONTRACT: documents/contracts/relay.md#deploy
function workerBindings(worker: WorkerKind): Record<string, unknown>[] {
  if (worker.kind === "relay") {
    return [
      { type: "durable_object_namespace", name: "ROOM", class_name: "Room" },
      { type: "durable_object_namespace", name: "INBOX", class_name: "Inbox" },
      { type: "durable_object_namespace", name: "MIRROR", class_name: "Mirror", script_name: worker.shareWorkerName },
    ];
  }
  return [
    { type: "durable_object_namespace", name: "MIRROR", class_name: "Mirror" },
    ...(worker.r2Bucket === undefined ? [] : [{ type: "r2_bucket", name: "MIRROR_BUCKET", bucket_name: worker.r2Bucket }]),
  ];
}

/** Every upload keeps the secrets and the Durable Object data; only the pending migration steps go with it. */
function workerMetadata(upload: WorkerUpload): Record<string, unknown> {
  return {
    main_module: SCRIPT_FILE,
    compatibility_date: COMPATIBILITY_DATE,
    bindings: [...workerBindings(upload.worker), { type: "kv_namespace", name: "KV", namespace_id: upload.kvNamespaceId }],
    keep_bindings: ["secret_text"],
    ...migrationsField(upload.migrations, upload.fromTag),
  };
}

async function uploadWorker(client: CloudflareClient, upload: WorkerUpload): Promise<void> {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(workerMetadata(upload))], { type: "application/json" }));
  form.append(SCRIPT_FILE, new Blob([upload.script], { type: "application/javascript+module" }), SCRIPT_FILE);
  await client.call("PUT", `/accounts/${upload.accountId}/workers/scripts/${upload.workerName}`, form);
}

const NO_SUBDOMAIN_CODE = 10007;

/** Returns the account's subdomain; a fresh account has none (404, code 10007), so one derived from its id is created. */
async function ensureWorkersSubdomain(client: CloudflareClient, accountId: string): Promise<string> {
  const path = `/accounts/${accountId}/workers/subdomain`;
  try {
    const existing = subdomainOf(await client.call("GET", path));
    if (existing) { return existing; }
  } catch (error) {
    if (!(error instanceof CloudflareApiError) || error.code !== NO_SUBDOMAIN_CODE) { throw error; }
  }
  const created = subdomainOf(await putSubdomain(client, path, accountId));
  if (!created) { throw new Error("Cloudflare created the workers.dev subdomain but did not report its name."); }
  return created;
}

// A taken name is refused with 400 or 409; one retry with a random suffix avoids a second collision.
async function putSubdomain(client: CloudflareClient, path: string, accountId: string): Promise<unknown> {
  const name = derivedSubdomain(accountId);
  try {
    return await client.call("PUT", path, { subdomain: name });
  } catch (error) {
    if (!(error instanceof CloudflareApiError) || (error.status !== 400 && error.status !== 409)) { throw error; }
    const suffix = bytesToHex(crypto.getRandomValues(new Uint8Array(3)));
    return client.call("PUT", path, { subdomain: `${name}-${suffix}` });
  }
}

/** A DNS label of at most 63 characters, made of lowercase letters, digits and hyphens. */
function derivedSubdomain(accountId: string): string {
  return `labshelf-${accountId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12)}`;
}

function subdomainOf(result: unknown): string | undefined {
  const value = typeof result === "object" && result !== null ? (result as { subdomain?: unknown }).subdomain : undefined;
  return typeof value === "string" && value !== "" ? value : undefined;
}

const OWNER_SECRET_BYTES = 32;
// The titles do not carry the random names, so a retried connect, which draws new names, still finds the namespaces.
const KV_TITLE = "labshelf-relay";
const SHARE_KV_TITLE = "labshelf-share";

export interface DeployRelayOptions {
  token: string;
  accountId: string;
  /** The bundled Worker source. */
  script: string;
  workerName: string;
  /** The account's share Worker, which holds the `Mirror` class the relay binds; it is deployed first. */
  shareWorkerName: string;
  logger: ILogger;
  fetch: typeof fetch;
}

export interface DeployedRelay {
  /** The Worker's script name, which also names its address. */
  workerName: string;
  relayUrl: string;
  /** Kept on the owner's devices only: it authorises `/claim`. */
  ownerSecret: string;
  kvNamespaceId: string;
}

/** The share Worker of an account: it serves the paper share links and is never rotated ([Deploy](relay.md#deploy)). */
export interface ShareWorker {
  /** The Worker's script name, which also names its address. */
  name: string;
  url: string;
  /** Kept on the owner's devices only: it authorises the share writes and deletes. */
  ownerSecret: string;
  kvNamespaceId: string;
  /** The R2 bucket bound as `MIRROR_BUCKET`, once the owner turned R2 on; every upload sends the binding again. */
  r2Bucket?: string;
}

interface WorkerDeploy {
  accountId: string; workerName: string; script: string; kvTitle: string; worker: WorkerKind; migrations: readonly RelayMigration[];
}

/** Cloudflare never returns a secret, so a Worker's owner secret is only ever replaced by a new one. */
async function setNewOwnerSecret(client: CloudflareClient, account: string, workerName: string): Promise<string> {
  const ownerSecret = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(OWNER_SECRET_BYTES)));
  await client.call("PUT", `${account}/workers/scripts/${workerName}/secrets`, { name: "OWNER_SECRET", text: ownerSecret, type: "secret_text" });
  return ownerSecret;
}

/** Creates or reuses the KV namespace, uploads the script with every migration, sets a new owner secret and enables its address. */
async function deployWorker(client: CloudflareClient, deploy: WorkerDeploy): Promise<{ url: string; ownerSecret: string; kvNamespaceId: string }> {
  const { accountId, workerName, script, worker, migrations } = deploy;
  const account = `/accounts/${accountId}`;
  const kvNamespaceId = await createKvNamespace(client, account, deploy.kvTitle);
  const subdomain = await ensureWorkersSubdomain(client, accountId);
  // A new Worker applies every step of its own list.
  await uploadWorker(client, { accountId, workerName, script, kvNamespaceId, worker, migrations, fromTag: undefined });
  const ownerSecret = await setNewOwnerSecret(client, account, workerName);
  await client.call("POST", `${account}/workers/scripts/${workerName}/subdomain`, { enabled: true, previews_enabled: false });
  return { url: `https://${workerName}.${subdomain}.workers.dev`, ownerSecret, kvNamespaceId };
}

export async function deployRelay(options: DeployRelayOptions): Promise<DeployedRelay> {
  const { token, accountId, script, workerName, shareWorkerName, logger } = options;
  const client = createCloudflareClient({ token, fetch: options.fetch, logger });
  await logger.log("INFO", "relay.deploy", "Deploying relay", { accountId, workerName, shareWorkerName });
  const { url: relayUrl, ownerSecret, kvNamespaceId } = await deployWorker(client, {
    accountId, workerName, script, kvTitle: KV_TITLE, worker: { kind: "relay", shareWorkerName }, migrations: RELAY_MIGRATIONS,
  });
  await logger.log("INFO", "relay.deploy", "Relay deployed", { relayUrl, kvNamespaceId });
  return { workerName, relayUrl, ownerSecret, kvNamespaceId };
}

export interface DeployShareWorkerOptions {
  token: string;
  accountId: string;
  /** The bundled share Worker source. */
  script: string;
  name: string;
  logger: ILogger;
  fetch: typeof fetch;
}

// CONTRACT: documents/contracts/relay.md#deploy
/** Deploys the separate share Worker with its own name, KV namespace, owner secret and the `Mirror` class. */
export async function deployShareWorker(options: DeployShareWorkerOptions): Promise<ShareWorker> {
  const { token, accountId, script, name, logger } = options;
  const client = createCloudflareClient({ token, fetch: options.fetch, logger });
  await logger.log("INFO", "relay.deploy", "Deploying share Worker", { accountId, name });
  const deployed = await deployWorker(client, {
    accountId, workerName: name, script, kvTitle: SHARE_KV_TITLE, worker: { kind: "share" }, migrations: SHARE_MIGRATIONS,
  });
  await logger.log("INFO", "relay.deploy", "Share Worker deployed", { url: deployed.url, kvNamespaceId: deployed.kvNamespaceId });
  return { name, ...deployed };
}

/** Reuses the namespace with this title so a retried deploy does not leave a second one behind. */
async function createKvNamespace(client: CloudflareClient, account: string, title: string): Promise<string> {
  const existing = await client.call("GET", `${account}/storage/kv/namespaces?per_page=100`);
  const match = Array.isArray(existing) ? (existing as { id?: unknown; title?: unknown }[]).find((item) => item.title === title) : undefined;
  if (typeof match?.id === "string") { return match.id; }
  const result = await client.call("POST", `${account}/storage/kv/namespaces`, { title });
  const id = typeof result === "object" && result !== null ? (result as { id?: unknown }).id : undefined;
  if (typeof id !== "string") { throw new Error("Cloudflare created the KV namespace but did not return its id."); }
  return id;
}

export interface UpdateRelayOptions {
  relayUrl: string;
  /** The `<major>.<minor>.<patch>` build of the bundled script. */
  bundledVersion: string;
  /** Asked only when the relay needs the update, so a current relay costs no token refresh. */
  accessToken(): Promise<string>;
  accountId: string;
  script: string;
  workerName: string;
  kvNamespaceId: string;
  /** The account's share Worker, whose `Mirror` class the relay binds. */
  shareWorkerName: string;
  /** The bundled migration steps; defaults to `RELAY_MIGRATIONS`. */
  migrations?: readonly RelayMigration[];
  logger: ILogger;
  fetch: typeof fetch;
}

export interface UpdateShareWorkerOptions {
  /** The share Worker's address. */
  url: string;
  /** The `<major>.<minor>.<patch>` build of the bundled script. */
  bundledVersion: string;
  /** Asked only when the Worker needs the upload. */
  accessToken(): Promise<string>;
  accountId: string;
  script: string;
  name: string;
  kvNamespaceId: string;
  /** Sent again with every upload once set. */
  r2Bucket?: string | undefined;
  /** Uploads even a current Worker, as a change of its bindings needs. */
  force?: boolean;
  /** The bundled migration steps; defaults to `SHARE_MIGRATIONS`. */
  migrations?: readonly RelayMigration[];
  logger: ILogger;
  fetch: typeof fetch;
}

/** The steps after `fromTag`; all of them when the Worker reports none. Throws on a tag the list does not have. */
function pendingMigrations(migrations: readonly RelayMigration[], fromTag: string | undefined): readonly RelayMigration[] {
  if (fromTag === undefined) { return migrations; }
  const index = migrations.findIndex((step) => step.tag === fromTag);
  if (index < 0) { throw new Error(`The relay reports the migration "${fromTag}", which this LabShelf does not know; update LabShelf.`); }
  return migrations.slice(index + 1);
}

export type RelayUpdateOutcome = "updated" | "current" | "deployedNewer";

interface WorkerUpdate {
  url: string; bundledVersion: string; accessToken(): Promise<string>; accountId: string; script: string; workerName: string;
  kvNamespaceId: string; worker: WorkerKind; migrations: readonly RelayMigration[]; force: boolean;
  readVersion(url: string, doFetch: typeof fetch, logger: ILogger): Promise<DeployedWorkerVersion>;
  logger: ILogger; fetch: typeof fetch;
}

/** Reads the public /version first, so a current Worker costs no API call; an update sends the migration steps after the deployed tag. */
async function updateWorkerIfOlder(update: WorkerUpdate): Promise<RelayUpdateOutcome> {
  const { url, bundledVersion, logger, worker } = update;
  const bundled = parseWorkerBuild(bundledVersion);
  if (!bundled) { throw new Error(`The bundled ${worker.kind} Worker version "${bundledVersion}" is not major.minor.patch.`); }
  const { build: deployed, migrationTag } = await update.readVersion(url, update.fetch, logger);
  const order = compareWorkerBuilds(deployed, bundled);
  const versions = { url, kind: worker.kind, deployed: formatWorkerBuild(deployed), bundled: bundledVersion };
  if (!update.force && order > 0) {
    await logger.log("INFO", "relay.deploy", "Deployed Worker is newer than the bundled one; leaving it", versions);
    return "deployedNewer";
  }
  if (!update.force && order === 0) { return "current"; }
  const migrations = pendingMigrations(update.migrations, migrationTag);
  await logger.log("INFO", "relay.deploy", "Updating Worker", { ...versions, migrationTag, migrations: migrations.map((step) => step.tag) });
  const client = createCloudflareClient({ token: await update.accessToken(), fetch: update.fetch, logger });
  const { accountId, workerName, script, kvNamespaceId } = update;
  await uploadWorker(client, { accountId, workerName, script, kvNamespaceId, worker, migrations, fromTag: migrationTag });
  return "updated";
}

const NO_WORKER_VERSION: DeployedWorkerVersion = { build: { major: 0, minor: 0, patch: 0 }, migrationTag: undefined };

/** A share Worker deployed before it answered `/version` reads 404: it counts as build 0.0.0 with no migration, so it gets every step. */
async function readShareWorkerVersion(url: string, doFetch: typeof fetch, logger: ILogger): Promise<DeployedWorkerVersion> {
  try {
    return await fetchWorkerVersion(url, doFetch, logger);
  } catch {
    return NO_WORKER_VERSION;
  }
}

export async function updateRelayIfOlder(options: UpdateRelayOptions): Promise<RelayUpdateOutcome> {
  return updateWorkerIfOlder({
    ...options, url: options.relayUrl, worker: { kind: "relay", shareWorkerName: options.shareWorkerName },
    migrations: options.migrations ?? RELAY_MIGRATIONS, force: false, readVersion: fetchWorkerVersion,
  });
}

// CONTRACT: documents/contracts/relay.md#deploy
/** Updates the share Worker as `updateRelayIfOlder` does the relay; `force` uploads it even when current. */
export async function updateShareWorkerIfOlder(options: UpdateShareWorkerOptions): Promise<RelayUpdateOutcome> {
  return updateWorkerIfOlder({
    ...options, workerName: options.name, worker: { kind: "share", r2Bucket: options.r2Bucket },
    migrations: options.migrations ?? SHARE_MIGRATIONS, force: options.force ?? false, readVersion: readShareWorkerVersion,
  });
}

export interface RemoveRelayOptions {
  token: string;
  accountId: string;
  workerName: string;
  /** The relay's KV namespace; left out when another relay still binds it, as a rotated relay's replacement does. */
  kvNamespaceId?: string;
  /** The account's share Worker, deleted with its KV namespace beside the relay. */
  shareWorker?: Pick<ShareWorker, "name" | "kvNamespaceId">;
  logger: ILogger;
  fetch: typeof fetch;
}

/** Tries every deletion, treats a missing resource as deleted and throws the first other failure afterwards. */
export async function removeRelay(options: RemoveRelayOptions): Promise<void> {
  const { accountId, workerName, kvNamespaceId, shareWorker, logger } = options;
  const client = createCloudflareClient({ token: options.token, fetch: options.fetch, logger });
  const account = `/accounts/${accountId}`;
  await logger.log("INFO", "relay.deploy", "Deleting relay", { accountId, workerName, kvNamespaceId, shareWorker: shareWorker?.name });
  const workers: { name: string; kvNamespaceId: string | undefined }[] = [{ name: workerName, kvNamespaceId }, ...(shareWorker ? [shareWorker] : [])];
  const steps = workers.flatMap((worker) => [
    () => client.call("DELETE", `${account}/workers/scripts/${worker.name}?force=true`),
    ...(worker.kvNamespaceId === undefined ? [] : [() => client.call("DELETE", `${account}/storage/kv/namespaces/${worker.kvNamespaceId}`)]),
  ]);
  let firstFailure: unknown;
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      if (error instanceof CloudflareApiError && error.status === 404) { continue; }
      firstFailure ??= error;
    }
  }
  if (firstFailure !== undefined) { throw firstFailure; }
  await logger.log("INFO", "relay.deploy", "Relay deleted", { workerName });
}

// The account's LabShelf Workers, found by their bindings, so a computer adopts the ones labshelf.org/app deployed ([Deploy](relay.md#deploy)).

/** The names `createWorkerName` draws. */
const WORKER_NAME = /^ls-[a-z2-7]{12}$/;

/** A Worker already in the account; `kvNamespaceId` and `r2Bucket` are read from its bindings when it has them. */
interface FoundWorker { name: string; url: string; kvNamespaceId?: string; r2Bucket?: string }
export interface FoundWorkers { share?: FoundWorker; relay?: FoundWorker }

export interface FindWorkersOptions { token: string; accountId: string; logger: ILogger; fetch: typeof fetch }

type Binding = Record<string, unknown>;

async function readBindings(client: CloudflareClient, account: string, name: string): Promise<Binding[]> {
  const settings = await client.call("GET", `${account}/workers/scripts/${name}/settings`);
  const bindings = typeof settings === "object" && settings !== null ? (settings as { bindings?: unknown }).bindings : undefined;
  return Array.isArray(bindings) ? bindings.filter((binding): binding is Binding => typeof binding === "object" && binding !== null) : [];
}

const isObjectBinding = (binding: Binding, name: string, className: string) =>
  binding.type === "durable_object_namespace" && binding.name === name && binding.class_name === className;
const stringOf = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

function describe(name: string, url: string, bindings: Binding[]): FoundWorker {
  const kvNamespaceId = stringOf(bindings.find((binding) => binding.type === "kv_namespace" && binding.name === "KV")?.namespace_id);
  const r2Bucket = stringOf(bindings.find((binding) => binding.type === "r2_bucket" && binding.name === "MIRROR_BUCKET")?.bucket_name);
  return { name, url, ...(kvNamespaceId ? { kvNamespaceId } : {}), ...(r2Bucket ? { r2Bucket } : {}) };
}

async function answersVersion(url: string, doFetch: typeof fetch, logger: ILogger): Promise<boolean> {
  try {
    await fetchWorkerVersion(url, doFetch, logger);
    return true;
  } catch {
    return false;
  }
}

/**
 * The share Worker (the `Mirror` class without a `script_name`) and the relay (`ROOM`, `INBOX` and `MIRROR` bound by script name
 * to that share Worker, answering `/version`) among the account's `ls-` Workers. Others are ignored; nothing is found in an
 * account without LabShelf Workers. A share Worker without a healthy relay is found alone.
 */
export async function findLabShelfWorkers(options: FindWorkersOptions): Promise<FoundWorkers> {
  const { accountId, logger } = options;
  const client = createCloudflareClient({ token: options.token, fetch: options.fetch, logger });
  const account = `/accounts/${accountId}`;
  const listed = await client.call("GET", `${account}/workers/scripts`);
  const names = (Array.isArray(listed) ? listed : []).map((item: unknown) => stringOf((item as { id?: unknown } | null)?.id))
    .filter((name): name is string => name !== undefined && WORKER_NAME.test(name));
  if (names.length === 0) { return {}; }
  const shares = new Map<string, Binding[]>();
  const relays: { name: string; bindings: Binding[]; shareName: string }[] = [];
  for (const name of names) {
    const bindings = await readBindings(client, account, name);
    const mirror = bindings.find((binding) => isObjectBinding(binding, "MIRROR", "Mirror"));
    if (!mirror) { continue; }
    const shareName = stringOf(mirror.script_name);
    if (shareName === undefined) { shares.set(name, bindings); continue; }
    if (bindings.some((binding) => isObjectBinding(binding, "ROOM", "Room")) && bindings.some((binding) => isObjectBinding(binding, "INBOX", "Inbox"))) {
      relays.push({ name, bindings, shareName });
    }
  }
  const first = [...shares.entries()][0];
  if (!first) { return {}; }
  const subdomain = await ensureWorkersSubdomain(client, accountId);
  const urlOf = (name: string) => `https://${name}.${subdomain}.workers.dev`;
  for (const relay of relays) {
    const shareBindings = shares.get(relay.shareName);
    if (!shareBindings || !(await answersVersion(urlOf(relay.name), options.fetch, logger))) { continue; }
    await logger.log("INFO", "relay.deploy", "Found LabShelf Workers to adopt", { relay: relay.name, share: relay.shareName });
    return { share: describe(relay.shareName, urlOf(relay.shareName), shareBindings), relay: describe(relay.name, urlOf(relay.name), relay.bindings) };
  }
  await logger.log("INFO", "relay.deploy", "Found a share Worker to adopt without a healthy relay", { share: first[0] });
  return { share: describe(first[0], urlOf(first[0]), first[1]) };
}

export interface AdoptWorkerOptions { token: string; accountId: string; found: FoundWorker; logger: ILogger; fetch: typeof fetch }

/** Gives a found Worker a new owner secret and finds its KV namespace (from its binding, else by title). */
async function adoptWorker(options: AdoptWorkerOptions, kvTitle: string): Promise<{ ownerSecret: string; kvNamespaceId: string }> {
  const { accountId, found, logger } = options;
  const client = createCloudflareClient({ token: options.token, fetch: options.fetch, logger });
  const account = `/accounts/${accountId}`;
  const kvNamespaceId = found.kvNamespaceId ?? await createKvNamespace(client, account, kvTitle);
  const ownerSecret = await setNewOwnerSecret(client, account, found.name);
  await logger.log("INFO", "relay.deploy", "Adopted a Worker", { name: found.name, kvNamespaceId });
  return { ownerSecret, kvNamespaceId };
}

// CONTRACT: documents/contracts/relay.md#deploy
/** The found share Worker with a new owner secret; the R2 binding it has is kept, since every upload sends it again. */
export async function adoptShareWorker(options: AdoptWorkerOptions): Promise<ShareWorker> {
  const { name, url, r2Bucket } = options.found;
  return { name, url, ...(await adoptWorker(options, SHARE_KV_TITLE)), ...(r2Bucket ? { r2Bucket } : {}) };
}

/** The found relay with a new owner secret. */
export async function adoptRelay(options: AdoptWorkerOptions): Promise<DeployedRelay> {
  const { ownerSecret, kvNamespaceId } = await adoptWorker(options, KV_TITLE);
  return { workerName: options.found.name, relayUrl: options.found.url, ownerSecret, kvNamespaceId };
}
