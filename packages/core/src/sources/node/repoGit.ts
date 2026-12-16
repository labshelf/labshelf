/**
 * Talks to the git origin of an untrusted repo: resolves a ref and fetches exactly one commit into a folder.
 * SECURITY: nothing in the repo or in the computer's git configuration may start a program. Arguments are arrays without
 * a shell, GIT_ variables and the system and global configuration are dropped, hooks, filters, submodules and credential
 * helpers are off, and links are checked out as text files.
 */
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { errorCode } from "../../errors/index.js";
import { runCancellable, type RunOutcome } from "../../latex/node/index.js";
import { removeAmbiguousFiles } from "./ambiguousFiles.js";
import { SourceError, type SourceLimits } from "./env.js";

export interface RepoTransport {
  /** The protocols git may use, also after a redirect. */
  protocols: string;
  /** More `key=value` configuration. */
  config: readonly string[];
}

/** The only transport a host gets; tests build another one to reach a repo on disk. */
export const HTTPS_TRANSPORT: RepoTransport = { protocols: "https", config: [] };

export interface GitRun {
  transport: RepoTransport;
  /** A folder of ours outside any repo, where git starts. */
  baseDir: string;
  processEnv: NodeJS.ProcessEnv;
  signal?: AbortSignal | undefined;
  /** `host:port:address,…` entries that git connects with instead of resolving the host again; git before 2.37 ignores them. */
  resolve?: string | undefined;
}

const LS_REMOTE_TIMEOUT_MS = 60_000;
const FETCH_TIMEOUT_MS = 15 * 60_000;
const SIZE_POLL_MS = 500;

const SAFE_CONFIG = [
  "core.hooksPath=/dev/null", "core.fsmonitor=false", "core.symlinks=false", "core.autocrlf=false", "core.longpaths=true",
  "core.protectHFS=true", "core.protectNTFS=true", "credential.helper=", "submodule.recurse=false", "fetch.recurseSubmodules=false",
  "filter.lfs.smudge=", "filter.lfs.process=", "filter.lfs.required=false", "gc.auto=0", "maintenance.auto=false", "protocol.version=2",
  "advice.detachedHead=false",
];

function gitEnv({ processEnv, transport, baseDir }: GitRun): NodeJS.ProcessEnv {
  const inherited = Object.entries(processEnv).filter(([name]) => !name.toUpperCase().startsWith("GIT_"));
  return {
    ...Object.fromEntries(inherited),
    GIT_ALLOW_PROTOCOL: transport.protocols, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ATTR_NOSYSTEM: "1", GIT_LFS_SKIP_SMUDGE: "1", GIT_CEILING_DIRECTORIES: path.dirname(baseDir), LC_ALL: "C",
  };
}

async function git(run: GitRun, args: string[], options: { timeoutMs?: number; signal?: AbortSignal; onOutput?: (chunk: string) => void } = {}): Promise<RunOutcome> {
  const config = [...SAFE_CONFIG, ...(run.resolve === undefined ? [] : [`http.curloptResolve=${run.resolve}`]), ...run.transport.config].flatMap((entry) => ["-c", entry]);
  const signal = options.signal ?? run.signal ?? new AbortController().signal;
  try {
    // PLATFORM: Windows looks for git.exe in the working folder first, so git never starts inside a checkout: `-C` names it.
    return await runCancellable("git", [...config, ...args], run.baseDir, signal, {
      env: gitEnv(run), timeoutMs: options.timeoutMs ?? LS_REMOTE_TIMEOUT_MS, separateStreams: true, ...(options.onOutput ? { onOutput: options.onOutput } : {}),
    });
  } catch (error) {
    if (errorCode(error) === "ENOENT") { throw new SourceError("git-missing", "Git is not installed on this computer"); }
    throw error;
  }
}

const COMMIT_GONE = /not our ref|unadvertised object|couldn't find remote ref|does not contain|reference is not a tree/i;

// SECURITY: git prints what the server answers, and the message reaches an AI agent, so only these sentences are ever passed on.
const ORIGIN_REASONS: readonly (readonly [RegExp, string])[] = [
  // A host asks for a login instead of saying that a repo does not exist.
  [/could not read Username|Authentication failed|returned error: 40[134]|repository .* not found/i, "The repository does not exist or is private"],
  [/Could not resolve host/i, "The host could not be found"],
  [/SSL|TLS|certificate/i, "The secure connection to the host failed"],
  [/Failed to connect|Could ?n.t connect|Connection (?:refused|reset|timed out)|timed out/i, "The host does not answer"],
];

function originFailure({ stderr = "" }: RunOutcome): SourceError {
  if (COMMIT_GONE.test(stderr)) { return new SourceError("commit-gone", "The origin no longer has this commit"); }
  return new SourceError("origin-unreachable", ORIGIN_REASONS.find(([pattern]) => pattern.test(stderr))?.[1] ?? "The repository could not be read");
}

const gitFailure = (step: string, { code }: RunOutcome): SourceError => new SourceError("failed", `Git could not ${step} (exit code ${code ?? "unknown"})`);

/** `step` completes "Git could not …". */
async function gitOrThrow(run: GitRun, step: string, args: string[]): Promise<string> {
  const outcome = await git(run, args);
  if (outcome.code !== 0) { throw gitFailure(step, outcome); }
  return outcome.stdout ?? "";
}

// ---- resolve ----

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
// What git check-ref-format refuses, plus a leading "-" and the wildcards ls-remote would expand.
const BAD_REF = /^[-/.]|[\p{Cc} ~^:?*[\\]|\.\.|@\{|\/\/|\/$|\.$|\.lock$/u;

export interface ResolvedRef {
  commit: string;
  /** The tag name when the ref is a tag. */
  tag?: string;
}

/**
 * Asks the origin which commit a ref points to; a full commit hash is taken as it is, and a tag wins over a branch of
 * the same name.
 * @throws SourceError ref-not-found, origin-unreachable or git-missing
 */
export async function resolveRef(run: GitRun, origin: string, ref = "HEAD"): Promise<ResolvedRef> {
  if (COMMIT.test(ref)) { return { commit: ref.toLowerCase() }; }
  if (BAD_REF.test(ref)) { throw new SourceError("invalid", `"${ref}" is not a branch, tag or full commit hash`); }
  const names = ref === "HEAD" ? ["HEAD"] : ref.startsWith("refs/") ? [ref] : [`refs/tags/${ref}`, `refs/heads/${ref}`];
  const outcome = await git(run, ["ls-remote", "--", origin, ...names.flatMap((name) => [name, `${name}^{}`])]);
  if (outcome.code !== 0) { throw originFailure(outcome); }
  // The patterns also match the end of longer names, so only exact names count.
  const commits = new Map((outcome.stdout ?? "").split("\n").map((line) => line.split("\t")).map(([hash, name]) => [name, hash] as const));
  for (const name of names) {
    // An annotated tag is an object of its own; `^{}` is the commit it names.
    const commit = commits.get(`${name}^{}`) ?? commits.get(name);
    if (commit === undefined || !COMMIT.test(commit)) { continue; }
    return { commit: commit.toLowerCase(), ...(name.startsWith("refs/tags/") ? { tag: name.slice("refs/tags/".length) } : {}) };
  }
  throw new SourceError("ref-not-found", `The repository has no branch or tag "${ref}"`);
}

// ---- fetch ----

async function folderBytes(dir: string): Promise<number> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const sizes = await Promise.all(entries.map((entry) => {
    const child = path.join(dir, entry.name);
    return entry.isDirectory() ? folderBytes(child) : fs.lstat(child).then((stat) => stat.size, () => 0);
  }));
  return sizes.reduce((sum, size) => sum + size, 0);
}

const tooLarge = (limits: SourceLimits): SourceError =>
  new SourceError("too-large", `The repository is over the limit of ${Math.round(limits.repoBytes / (1024 * 1024))} MB or ${limits.repoFiles} files`);

/** Runs a git command that writes into `dir`, and stops it once `isOver` says so. git has no size limit of its own. */
async function gitWithin(run: GitRun, args: string[], limits: SourceLimits, watch: { dir?: string; onOutput?: (chunk: string, stop: () => void) => void }): Promise<RunOutcome> {
  const over = new AbortController();
  const stop = (): void => { over.abort(); };
  const { dir, onOutput } = watch;
  const timer = dir === undefined ? undefined : setInterval(() => {
    void folderBytes(dir).then((bytes) => { if (bytes > limits.repoBytes) { stop(); } });
  }, SIZE_POLL_MS);
  try {
    const signal = run.signal ? AbortSignal.any([run.signal, over.signal]) : over.signal;
    return await git(run, args, { timeoutMs: FETCH_TIMEOUT_MS, signal, ...(onOutput ? { onOutput: (chunk: string) => { onOutput(chunk, stop); } } : {}) });
  } catch (error) {
    if (over.signal.aborted && !run.signal?.aborted) { throw tooLarge(limits); }
    throw error;
  } finally {
    clearInterval(timer);
  }
}

/** A path as ls-tree prints it: in quotes with C escapes when it holds anything but plain ASCII. */
function unquotePath(printed: string): string {
  if (!printed.startsWith('"')) { return printed; }
  const ESCAPES: Readonly<Record<string, string>> = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" };
  const bytes = printed.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, code: string) => (code.length === 3 ? String.fromCharCode(parseInt(code, 8)) : ESCAPES[code] ?? code));
  return Buffer.from(bytes, "latin1").toString("utf8");
}

/** Adds up the commit's files before any is written, because a small pack can hold a huge tree. @returns their paths */
async function checkTreeSize(run: GitRun, dir: string, commit: string, limits: SourceLimits): Promise<string[]> {
  const files: string[] = [];
  let [bytes, rest] = [0, ""];
  const isOver = (): boolean => files.length > limits.repoFiles || bytes > limits.repoBytes;
  // Quoted paths are ASCII, so no character is split between two chunks.
  const outcome = await gitWithin(run, ["-c", "core.quotePath=true", "-C", dir, "ls-tree", "-r", "-l", commit], limits, {
    onOutput: (chunk, stop) => {
      const entries = (rest + chunk).split("\n");
      rest = entries.pop() ?? "";
      for (const entry of entries) {
        // `<mode> <type> <hash> <size>\t<path>`, with "-" as the size of a submodule.
        const [facts = "", printed = ""] = entry.split("\t");
        files.push(unquotePath(printed));
        bytes += Number(facts.trim().split(/\s+/)[3]) || 0;
      }
      if (isOver()) { stop(); }
    },
  });
  if (isOver()) { throw tooLarge(limits); }
  if (outcome.code !== 0) { throw gitFailure("list the files of the commit", outcome); }
  return files;
}

/**
 * Fetches one commit without history and checks it out into `dir`, which must not exist. The `.git` folder is removed
 * afterwards, so what stays is plain files.
 * @returns the paths of the commit's files that this file system cannot keep apart; none of them is in `dir`
 * @throws SourceError; the caller removes `dir`
 */
export async function fetchCommit(run: GitRun, origin: string, commit: string, dir: string, limits: SourceLimits): Promise<string[]> {
  await gitOrThrow(run, "prepare a folder", ["init", "--quiet", "--template=", `--object-format=${commit.length === 64 ? "sha256" : "sha1"}`, "--", dir]);
  const gitDir = path.join(dir, ".git");
  const fetched = await gitWithin(run, ["-C", dir, "fetch", "--quiet", "--depth=1", "--no-tags", "--no-recurse-submodules", "--", origin, commit], limits, { dir: gitDir });
  if (fetched.code !== 0) { throw originFailure(fetched); }
  if (await folderBytes(gitDir) > limits.repoBytes) { throw tooLarge(limits); }
  const files = await checkTreeSize(run, dir, commit, limits);
  await gitOrThrow(run, "write the files of the commit", ["-C", dir, "checkout", "--quiet", "--force", "--detach", commit, "--"]);
  // The hash may name a tag or tree object instead of a commit; the item must record the commit it shows.
  if ((await gitOrThrow(run, "read the commit", ["-C", dir, "rev-parse", "HEAD"])).trim() !== commit) { throw new SourceError("invalid", "The hash is not a commit"); }
  await fs.rm(gitDir, { recursive: true, force: true });
  return removeAmbiguousFiles(dir, files);
}
