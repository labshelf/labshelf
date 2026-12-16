/** Adds a repo at one commit, keeps that commit's files in the device cache, and finds and adds newer commits as items of their own. */
// CONTRACT: documents/contracts/library-format.md#device-local-files
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { isIP } from "node:net";
import * as path from "node:path";
import { KeyedQueue } from "../../async/index.js";
import { isDirectory } from "../../files/node/index.js";
import type { PaperRecord } from "../../model/index.js";
import { parseUrl } from "../../url/index.js";
import { parseSourceDetails, type RepoSource } from "../details.js";
import type { SourceErrorCode } from "../errorCode.js";
import { deriveRepoName } from "../identity.js";
import { deriveSnapshotCacheDir, deriveSnapshotDir } from "./deviceFiles.js";
import {
  SourceError, createItem, limitsOf, processEnvOf, runAdd, toSourceError, throwIfAborted,
  type AddSourceOptions, type AddSourceOutcome, type SourceReadEnv, type SourcesEnv,
} from "./env.js";
import { saveAmbiguousFiles } from "./ambiguousFiles.js";
import { hostNameOf, isForbiddenAddress, isPublicAddress, resolveHost } from "./hostAddresses.js";
import { readRepoFacts } from "./repoFacts.js";
import { fetchCommit, resolveRef, type GitRun, type RepoTransport } from "./repoGit.js";

export interface AddRepoInput extends AddSourceOptions {
  /** An https address without user name, password, query or fragment. */
  origin: string;
  /** A branch, tag or full commit hash; the default branch when absent. */
  ref?: string | undefined;
}

export interface SourceUnavailable {
  status: "unavailable";
  /** `commit-gone`: the origin no longer has the commit. `origin-unreachable`: no network, or no such repo. */
  reason: SourceErrorCode;
  message: string;
}

export type SnapshotResult = { status: "ready"; dir: string } | SourceUnavailable;
export type UpdateCheck = { status: "checked"; commit: string; tag?: string; changed: boolean } | SourceUnavailable;

/** A record's origin and commit, without the rest of the record. */
export type RepoItem = Pick<PaperRecord, "id" | "path" | "source">;

export interface RepoActions {
  addRepo(env: SourcesEnv, input: AddRepoInput): Promise<AddSourceOutcome>;
  /** The folder with the item's files at its commit, fetched again when the cache has none. Never throws. */
  ensureSnapshot(env: SourceReadEnv, item: RepoItem, options?: { signal?: AbortSignal }): Promise<SnapshotResult>;
  /** The commit the item's ref (the default branch without one) points to now. Never throws. */
  checkForUpdate(env: SourcesEnv, item: RepoItem, options?: { signal?: AbortSignal }): Promise<UpdateCheck>;
  /** Adds the commit the ref points to now as a new item next to this one, which stays as it is; `duplicate` when the library has that commit. */
  addVersion(env: SourcesEnv, item: RepoItem, options?: AddSourceOptions): Promise<AddSourceOutcome>;
}

function parseOrigin(origin: string): string {
  const url = parseUrl(origin.trim());
  if (url?.protocol !== "https:") { throw new SourceError("invalid", "The address of a repository must start with https://"); }
  if (url.username || url.password) { throw new SourceError("invalid", "The address must not contain a user name or password"); }
  if (url.search || url.hash || url.pathname === "/") { throw new SourceError("invalid", "This is not the address of a repository"); }
  return url.href;
}

/**
 * Refuses an origin on this computer, its link or a metadata service, and a private one where an agent asks for it.
 * @returns what makes git connect to the addresses checked here; undefined when the origin is an address itself
 */
async function checkOriginHost(env: SourceReadEnv, origin: string): Promise<string | undefined> {
  const url = new URL(origin);
  const host = hostNameOf(url);
  const addresses = (await resolveHost(host, env.lookup)).map(({ address }) => address);
  if (addresses.some(isForbiddenAddress)) { throw new SourceError("invalid", `${host} leads to this computer or its own network link, so nothing is downloaded from it`); }
  if (env.privateOrigins === "refuse" && !addresses.every(isPublicAddress)) {
    throw new SourceError("invalid", `${host} is on a private network, so only the user can download from it, in LabShelf itself`);
  }
  return isIP(host) ? undefined : `${host}:${url.port || "443"}:${addresses.map((address) => (isIP(address) === 6 ? `[${address}]` : address)).join(",")}`;
}

/** The record's source, checked again: the file is synced and anyone may have edited it. */
function repoSourceOf(item: RepoItem): RepoSource {
  const source = parseSourceDetails("repo", item.source);
  if (source?.kind !== "repo") { throw new SourceError("invalid", "The item has no repository and commit"); }
  return source;
}

const unavailable = (error: unknown): SourceUnavailable => {
  const { code, message } = toSourceError(error);
  return { status: "unavailable", reason: code, message };
};

const PARTIAL = ".partial-";
const ABANDONED_AFTER_MS = 24 * 60 * 60_000;

/** Removes what a crashed run left; a run in progress is never a day old. */
async function removeAbandoned(parent: string): Promise<void> {
  for (const name of (await fs.readdir(parent)).filter((entry) => entry.startsWith(PARTIAL))) {
    const stat = await fs.stat(path.join(parent, name)).catch(() => undefined);
    if (stat && Date.now() - stat.mtimeMs > ABANDONED_AFTER_MS) { await fs.rm(path.join(parent, name), { recursive: true, force: true }); }
  }
}

const fetches = new KeyedQueue();

// INVARIANT: the folder named by the commit exists only once it is complete; everything before is in a `.partial-` folder.
async function fetchSnapshot(env: SourceReadEnv, run: GitRun, origin: string, commit: string): Promise<string> {
  const dir = deriveSnapshotDir(env, origin, commit);
  return fetches.run(dir, async () => {
    throwIfAborted(run.signal);
    if (await isDirectory(dir)) { return dir; }
    const parent = path.dirname(dir);
    await fs.mkdir(parent, { recursive: true });
    await removeAbandoned(parent);
    const partial = path.join(parent, `${PARTIAL}${randomUUID()}`);
    try {
      const ambiguous = await fetchCommit(run, origin, commit, partial, limitsOf(env));
      throwIfAborted(run.signal);
      // Before the folder is there, so a checkout never lacks the reason why files are missing.
      await saveAmbiguousFiles(dir, ambiguous);
      // Another process may have finished the same commit meanwhile; the files are equal.
      await fs.rename(partial, dir).catch(async (error: unknown) => { if (!await isDirectory(dir)) { throw error; } });
    } finally {
      await fs.rm(partial, { recursive: true, force: true, maxRetries: 3 });
    }
    return dir;
  });
}

async function startGit(transport: RepoTransport, env: SourceReadEnv, origin: string, signal: AbortSignal | undefined): Promise<GitRun> {
  const resolve = await checkOriginHost(env, origin);
  const baseDir = deriveSnapshotCacheDir(env);
  await fs.mkdir(baseDir, { recursive: true });
  return { transport, baseDir, processEnv: processEnvOf(env), signal, resolve };
}

async function addRepoCommit(transport: RepoTransport, env: SourcesEnv, input: AddRepoInput): Promise<AddSourceOutcome> {
  const origin = parseOrigin(input.origin);
  const ref = input.ref?.trim() || undefined;
  const run = await startGit(transport, env, origin, input.signal);
  const { commit, tag } = await resolveRef(run, origin, ref);
  const namedRef = ref !== undefined && ref !== "HEAD" && ref.toLowerCase() !== commit ? { ref } : {};
  const source: RepoSource = { kind: "repo", origin, commit, ...namedRef, ...(tag ? { tag } : {}) };
  const findExisting = (): string | undefined => env.deps.findPaper({ kind: "repo", source });
  const known = findExisting();
  if (known) { return { status: "duplicate", existingId: known }; }
  const name = deriveRepoName(origin);
  const { license, toolchain, title, description, ...facts } = await readRepoFacts(await fetchSnapshot(env, run, origin, commit), name);
  // The fetch may have taken minutes, long enough for another add of the same commit.
  const added = findExisting();
  if (added) { return { status: "duplicate", existingId: added }; }
  const record = await createItem(env, input, {
    kind: "repo", source: { ...source, ...(license ? { license } : {}), ...(toolchain ? { toolchain } : {}) },
    fields: { title: title ?? name, ...facts }, foundDescription: description, sourceName: name,
  });
  return { status: "added", record, notices: [] };
}

/** Builds the repo actions over one transport; hosts use the ones the module exports, which only speak https. */
export function createRepoActions(transport: RepoTransport): RepoActions {
  const addRepo: RepoActions["addRepo"] = (env, input) => runAdd(env, "repo", () => addRepoCommit(transport, env, input));

  const ensureSnapshot: RepoActions["ensureSnapshot"] = async (env, item, options = {}) => {
    try {
      const { origin, commit } = repoSourceOf(item);
      const dir = deriveSnapshotDir(env, origin, commit);
      if (await isDirectory(dir)) { return { status: "ready", dir }; }
      return { status: "ready", dir: await fetchSnapshot(env, await startGit(transport, env, origin, options.signal), origin, commit) };
    } catch (error) {
      return unavailable(error);
    }
  };

  const checkForUpdate: RepoActions["checkForUpdate"] = async (env, item, options = {}) => {
    try {
      const { origin, commit, ref } = repoSourceOf(item);
      const now = await resolveRef(await startGit(transport, env, origin, options.signal), origin, ref);
      return { status: "checked", ...now, changed: now.commit !== commit };
    } catch (error) {
      return unavailable(error);
    }
  };

  const addVersion: RepoActions["addVersion"] = (env, item, options = {}) => runAdd(env, "repo", () => {
    const { origin, ref } = repoSourceOf(item);
    return addRepo(env, { targetDir: env.ctx.paths.dirname(item.path), ...options, origin, ref });
  });

  return { addRepo, ensureSnapshot, checkForUpdate, addVersion };
}
