/** A SourcesEnv over a real library in a temp folder, and a local git origin reached under an https address. */
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parse } from "yaml";

import { BibtexService, createPaperFinder, type PaperRecord } from "@labshelf/core";

import { NodeLibraryFileSystem } from "../../../src/library/node/index";
import { nodePathOps } from "../../../src/path/node/index";
import type { AddSourceOutcome, SourcesEnv } from "../../../src/sources/node/index";
import type { RepoTransport } from "../../../src/sources/node/repoGit";

/** An address outside every private range; no test connects to it. */
export const PUBLIC = [{ address: "93.184.216.34", family: 4 }];

export interface SourcesHarness {
  root: string;
  env: SourcesEnv;
  records: PaperRecord[];
  /** Runs an add and puts the added record into the index, as a host does. */
  add(outcome: Promise<AddSourceOutcome>): Promise<PaperRecord>;
  write(relative: string, content: string | Uint8Array): Promise<string>;
  readMeta(record: PaperRecord): Promise<Record<string, unknown>>;
}

export async function makeSourcesHarness(overrides: Partial<SourcesEnv> = {}): Promise<SourcesHarness> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "labshelf-sources-")));
  const libraryRoot = path.join(root, "library");
  const papersRoot = path.join(libraryRoot, "papers");
  await fs.mkdir(papersRoot, { recursive: true });
  const records: PaperRecord[] = [];
  const files = new NodeLibraryFileSystem(path.join(libraryRoot, ".research", "tmp"));
  const env: SourcesEnv = {
    libraryRoot,
    ctx: {
      fs: files, paths: nodePathOps, artifacts: new BibtexService(files), papersRoot,
      logger: { log: async () => undefined, error: async () => undefined }, now: () => "2026-01-02T03:04:05.000Z",
    },
    deps: {
      findPaper: (query) => createPaperFinder(records)(query), takenIds: () => records.map((record) => record.id),
      parse: async () => ({ title: "A Title Found in the File", citeKey: "found2001", authors: ["Ada Byron"], year: 2001 }),
    },
    processEnv: { ...process.env, XDG_CACHE_HOME: path.join(root, "cache"), XDG_STATE_HOME: path.join(root, "state") },
    lookup: async () => PUBLIC, ...overrides,
  };
  return {
    root, env, records,
    async add(pending) {
      const outcome = await pending;
      if (outcome.status !== "added") { throw new Error(`Not added: ${JSON.stringify(outcome)}`); }
      records.push(outcome.record);
      return outcome.record;
    },
    async write(relative, content) {
      const file = path.join(root, relative);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, content);
      return file;
    },
    readMeta: async (record) => parse(await fs.readFile(path.join(record.path, "metadata.yaml"), "utf8")) as Record<string, unknown>,
  };
}

export const ORIGIN = "https://example.test/team/tool";

export interface LocalOrigin {
  transport: RepoTransport;
  bare: string;
  git(...args: string[]): string;
  /** Commits the work tree and pushes it; returns the commit. */
  commit(message: string): string;
  work: string;
  /** Pushes a commit made of these entries, also names this computer's file system cannot hold side by side; returns the commit. */
  commitEntries(files: Record<string, string>): string;
}

/** A bare repo on disk that git reaches as ORIGIN. */
export async function makeOrigin(root: string): Promise<LocalOrigin> {
  const work = path.join(root, "work");
  const bare = path.join(root, "origin", "team", "tool");
  await fs.mkdir(bare, { recursive: true });
  const clean = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const run = (cwd: string, args: string[]): string => execFileSync("git", args, { cwd, env: clean, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  run(root, ["init", "-q", "--bare", "-b", "main", bare]);
  run(root, ["init", "-q", "-b", "main", work]);
  run(work, ["remote", "add", "origin", bare]);
  const git = (...args: string[]): string => run(work, ["-c", "user.name=T", "-c", "user.email=t@example.test", ...args]);
  return {
    transport: { protocols: "file", config: [`url.file://${path.join(root, "origin")}/.insteadOf=https://example.test/`] },
    bare, work, git,
    commit(message) {
      git("add", "-A");
      git("commit", "-q", "--allow-empty", "-m", message);
      git("push", "-q", "--force", "--tags", "origin", "main");
      return git("rev-parse", "HEAD");
    },
    commitEntries(files) {
      const hash = (args: string[], input: string): string => execFileSync("git", args, { cwd: work, env: clean, encoding: "utf8", input }).trim();
      const index = { ...clean, GIT_INDEX_FILE: path.join(work, ".git", "test-index") };
      execFileSync("git", ["read-tree", "--empty"], { cwd: work, env: index });
      const lines = Object.entries(files).map(([name, text]) => `100644 ${hash(["hash-object", "-w", "--stdin"], text)}\t${name}\0`).join("");
      execFileSync("git", ["-c", "core.ignorecase=false", "-c", "core.precomposeunicode=false", "update-index", "--add", "-z", "--index-info"], { cwd: work, env: index, input: lines });
      const tree = execFileSync("git", ["write-tree"], { cwd: work, env: index, encoding: "utf8" }).trim();
      const commit = git("commit-tree", tree, "-m", "entries");
      git("push", "-q", "--force", "origin", `${commit}:refs/heads/main`);
      return commit;
    },
  };
}

/** Every path below a folder, hidden ones included; empty when the folder is absent. */
export async function listAll(folder: string): Promise<string[]> {
  return (await fs.readdir(folder, { recursive: true }).catch(() => [])).map(String).sort();
}
