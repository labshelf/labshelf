// Keeps LabShelf's R: a pinned micromamba that installs a portable R from conda-forge into `<toolsRoot>/r/`, or a folder without whitespace when that
// path has some (R cannot build packages there), with no admin rights. Its layout and status, the install under the lock in its folder, the command that runs Rscript inside the environment, and its libraries.
// CONTRACT: documents/contracts/managed-tools.md#r
import { chmod, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import * as os from "node:os";

import type { FetchLike, ILogger } from "../../../ports/index.js";
import { downloadVerified, removeQuarantine, runCancellable, withToolLock, type RunFile } from "../../../latex/node/index.js";
import { findPinEntry } from "../../../latex/node/pinnedTool.js";
import { isLibraryName, type ToolLibrary } from "../../../tools/toolsModel.js";
import { checkLibraryName, failedRun } from "../../../tools/node/toolLibraries.js";
import { R_PIN } from "../rPin.js";

const MODULE = "ManagedR";
export const R_PIN_FILE = "r-pin.json";
const CRAN = "https://cloud.r-project.org";
const CREATE_TIMEOUT_MS = 60 * 60_000;
const PACKAGE_TIMEOUT_MS = 30 * 60_000;
const LIST_TIMEOUT_MS = 60_000;

/** Runs a program; tests inject a fake. `onOutput` gets each chunk of its output. */
export type RRun = (executable: string, args: string[], options: { timeoutMs: number; signal?: AbortSignal; onOutput?: (chunk: string) => void; env?: NodeJS.ProcessEnv }) => Promise<{ code: number | null; output: string }>;

export interface ManagedRPaths { folder: string; micromamba: string; root: string; env: string; pinFile: string; rscript: string }

const hasWhitespace = (path: string): boolean => /\s/.test(path);

/**
 * The folder of LabShelf's R, the one place that decides it: `<toolsDir>/r`, except on macOS and Linux when that path has whitespace, because R's Makeconf
 * splits its prefix at spaces and no compiled package builds. macOS then uses `~/Library/LabShelf/r` (its tools folder is under Application Support),
 * Linux `~/.labshelf/r`. Windows keeps `<toolsDir>/r`.
 */
export function managedRFolder(toolsDir: string, platform: NodeJS.Platform, homeDir: string = os.homedir()): string {
  const inTools = join(toolsDir, "r");
  if (platform === "win32" || !hasWhitespace(inTools)) return inTools;
  return platform === "darwin" ? join(homeDir, "Library", "LabShelf", "r") : join(homeDir, ".labshelf", "r");
}

/** Where everything of LabShelf's R lives, in managedRFolder. */
export function managedRPaths(toolsDir: string, platform: NodeJS.Platform, homeDir: string = os.homedir()): ManagedRPaths {
  return rPathsIn(managedRFolder(toolsDir, platform, homeDir), platform);
}

function rPathsIn(folder: string, platform: NodeJS.Platform): ManagedRPaths {
  const env = join(folder, "env");
  return {
    folder, env, root: join(folder, "root"), pinFile: join(folder, R_PIN_FILE),
    micromamba: join(folder, platform === "win32" ? "micromamba.exe" : "micromamba"),
    rscript: platform === "win32" ? join(env, "Scripts", "Rscript.exe") : join(env, "bin", "Rscript"),
  };
}

export interface ManagedROptions {
  toolsDir: string;
  platform: NodeJS.Platform;
  /** The user's home folder, for managedRFolder; os.homedir() when absent. */
  homeDir?: string;
  arch?: string;
  logger: ILogger;
  fetchImpl: FetchLike;
  run?: RRun;
  execFileImpl?: RunFile;
}

export interface ManagedRStatus { installed: boolean; version?: string }

export interface ManagedRProvider {
  paths: ManagedRPaths;
  status(): Promise<ManagedRStatus>;
  /** Whether LabShelf can install R here: the pin has a micromamba for this computer and its folder has no whitespace. */
  installable(): boolean;
  /** Why LabShelf cannot install R here, or undefined when it can. */
  unavailable(): string | undefined;
  install(onProgress?: (message: string, fraction?: number) => void, signal?: AbortSignal): Promise<void>;
  libraries(): Promise<ToolLibrary[]>;
  installLibrary(name: string, onProgress?: (message: string) => void): Promise<void>;
  removeLibrary(name: string): Promise<void>;
}

const defaultRun: RRun = (executable, args, { timeoutMs, signal, onOutput, env }) =>
  runCancellable(executable, args, os.tmpdir(), signal ?? new AbortController().signal, { timeoutMs, ...(onOutput ? { onOutput } : {}), ...(env ? { env } : {}) });

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** The arguments that run Rscript inside the environment: activation sets the compilers and, on Windows, the DLL folders. */
function micromambaRunArgs(paths: ManagedRPaths, rscriptArgs: readonly string[]): string[] {
  return ["run", "-p", paths.env, "-r", paths.root, "Rscript", ...rscriptArgs];
}

/**
 * The command that runs `tool` with `args`: through `micromamba run` when `tool` is the Rscript of LabShelf's R (its folder holds the pin file),
 * else `tool` itself.
 */
export function launchRscript(tool: string, args: readonly string[], platform: NodeJS.Platform = process.platform): { command: string; args: string[] } {
  const env = dirname(dirname(tool));
  const folder = dirname(env);
  if (basename(env) !== "env" || !existsSync(join(folder, R_PIN_FILE))) return { command: tool, args: [...args] };
  const paths = rPathsIn(folder, platform);
  return { command: paths.micromamba, args: micromambaRunArgs(paths, args) };
}

/** The R code that prints each installed non-base package as `name<TAB>version`. */
export const R_LIST_PACKAGES = 'ip <- installed.packages(); ip <- ip[is.na(ip[, "Priority"]) | ip[, "Priority"] != "base", , drop = FALSE]; '
  + 'write.table(ip[, c("Package", "Version"), drop = FALSE], sep = "\\t", quote = FALSE, row.names = FALSE, col.names = FALSE)';

/** The `name<TAB>version` lines of R_LIST_PACKAGES; anything else is skipped. */
export function parseRPackageLines(output: string): ToolLibrary[] {
  return output.split(/\r?\n/).map((line) => line.split("\t")).filter((parts) => parts.length === 2 && isLibraryName(parts[0]!.trim()))
    .map(([name, version]) => ({ name: name!.trim(), version: version!.trim() }));
}

/** The `r-*` packages of `micromamba list --json` but r-base, by conda's lowercase name without `r-`. */
function parseCondaList(json: string): { name: string; version: string }[] {
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return []; }
  // micromamba 2.x prints `{log_history, packages: [...]}`; 1.x printed the array alone.
  if (!Array.isArray(parsed)) parsed = (parsed as { packages?: unknown } | null)?.packages;
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry: unknown) => {
    const { name, version } = (entry ?? {}) as { name?: unknown; version?: unknown };
    return typeof name === "string" && typeof version === "string" && name.startsWith("r-") && name !== "r-base" ? [{ name: name.slice(2), version }] : [];
  });
}

const condaName = (name: string): string => `r-${name.toLowerCase()}`;


/**
 * micromamba's answer when conda-forge has no such package (2.x: "does not exist (perhaps a typo or a missing channel)") or no build of it for the pinned
 * R ("Could not solve for environment specs"), so the install falls back to R's own.
 */
const NOT_ON_CONDA = /Could not solve for environment specs|does not exist \(perhaps a typo|nothing provides|not found in|PackagesNotFoundError|could not be found|No match/i;

/** The environment for micromamba: with CONDARC or MAMBARC set, `--no-rc` aborts with "Incompatible configuration", so both are left out. */
function micromambaEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !["CONDARC", "MAMBARC"].includes(key.toUpperCase())));
}

export function createManagedRProvider(options: ManagedROptions): ManagedRProvider {
  const { logger, platform } = options;
  const run = options.run ?? defaultRun;
  const paths = managedRPaths(options.toolsDir, platform, options.homeDir);
  const key = `${platform}-${options.arch ?? process.arch}`;
  const binary = findPinEntry(R_PIN.binaries, key);
  const mamba = (args: string[], timeoutMs: number, onOutput?: (chunk: string) => void) =>
    run(paths.micromamba, args, { timeoutMs, env: micromambaEnv(), ...(onOutput ? { onOutput } : {}) });
  const rscript = (code: string, timeoutMs: number, onOutput?: (chunk: string) => void) =>
    mamba(micromambaRunArgs(paths, ["--vanilla", "-e", code]), timeoutMs, onOutput);
  const unavailable = (): string | undefined => !binary ? `LabShelf has no R for ${key}.`
    : platform !== "win32" && hasWhitespace(paths.folder)
      ? `LabShelf cannot install R in "${paths.folder}": R cannot build packages in a folder whose path has a space, and your home folder's path has one. Install R yourself and LabShelf uses it.`
      : undefined;
  const envArgs = ["-p", paths.env, "-r", paths.root, "--no-rc"];

  // INVARIANT: status takes no lock and creates nothing on disk.
  async function status(): Promise<ManagedRStatus> {
    let pin: { rBase?: unknown } | null = null;
    try { pin = JSON.parse(await readFile(paths.pinFile, "utf8")) as { rBase?: unknown }; } catch { pin = null; }
    if (pin?.rBase !== R_PIN.rBase || !(await exists(paths.rscript)) || !(await exists(paths.micromamba))) return { installed: false };
    return { installed: true, version: R_PIN.rBase };
  }

  async function installLocked(entry: { url: string; sha256: string }, onProgress: (message: string, fraction?: number) => void, signal?: AbortSignal): Promise<void> {
    onProgress(`Downloading micromamba ${R_PIN.micromamba}`, 0);
    await logger.log("INFO", MODULE, "Downloading micromamba", { url: entry.url });
    const bytes = await downloadVerified(entry.url, entry.sha256, options.fetchImpl, signal);
    // INVARIANT: the pin file goes first and comes back last, so status never names a half-made environment.
    await rm(paths.pinFile, { force: true });
    await writeFile(paths.micromamba, bytes);
    if (platform !== "win32") await chmod(paths.micromamba, 0o755);
    if (platform === "darwin") await removeQuarantine(paths.folder, logger, options.execFileImpl);
    await rm(paths.env, { recursive: true, force: true });
    onProgress(`Installing R ${R_PIN.rBase} from conda-forge (about 1 GB on disk)`, 0.1);
    let seen = 0;
    const outcome = await run(paths.micromamba, ["create", "-y", ...envArgs, "-c", "conda-forge", "--override-channels", `r-base=${R_PIN.rBase}`], {
      timeoutMs: CREATE_TIMEOUT_MS, env: micromambaEnv(), ...(signal ? { signal } : {}),
      onOutput: (chunk) => {
        const line = chunk.split(/\r?\n/).map((text) => text.trim()).filter(Boolean).pop();
        seen += 1;
        if (line) onProgress(line.slice(0, 120), Math.min(0.95, 0.1 + seen / 400));
      },
    });
    if (outcome.code !== 0) throw failedRun("Creating the R environment", outcome);
    if (!(await exists(paths.rscript))) throw new Error(`The R environment has no Rscript at ${paths.rscript}.`);
    await writeFile(paths.pinFile, JSON.stringify({ micromamba: R_PIN.micromamba, sha256: entry.sha256, rBase: R_PIN.rBase }));
    await logger.log("INFO", MODULE, "R installed", { folder: paths.folder, rBase: R_PIN.rBase });
    onProgress("R installed", 1);
  }

  async function condaPackages(): Promise<{ name: string; version: string }[]> {
    const outcome = await mamba(["list", ...envArgs, "--json"], LIST_TIMEOUT_MS);
    if (outcome.code !== 0) throw failedRun("Listing the R environment", outcome);
    return parseCondaList(outcome.output);
  }

  return {
    paths,
    status,
    installable: () => unavailable() === undefined,
    unavailable,
    async install(onProgress = () => undefined, signal) {
      const why = unavailable();
      if (why || !binary) throw new Error(why);
      const existed = await exists(paths.folder);
      try {
        // INVARIANT: R installs under the lock in its own folder, which on macOS is outside the tools root; the Tools row's lockFolder is that folder.
        await withToolLock(paths.folder, "install r", logger, async () => {
          await installLocked(binary, onProgress, signal);
        });
      } catch (error) {
        await logger.error(MODULE, error, { step: "install r", folder: paths.folder });
        if (!existed) await rm(paths.folder, { recursive: true, force: true }).catch(() => undefined);
        throw error;
      }
    },
    async libraries() {
      const conda = await condaPackages();
      const outcome = await rscript(R_LIST_PACKAGES, LIST_TIMEOUT_MS);
      if (outcome.code !== 0) throw failedRun("Listing R packages", outcome);
      const fromConda = new Set(conda.map((entry) => entry.name));
      return parseRPackageLines(outcome.output).map((entry) => ({ ...entry, origin: fromConda.has(entry.name.toLowerCase()) ? "conda" as const : "R" as const }));
    },
    async installLibrary(name, onProgress = () => undefined) {
      checkLibraryName(name);
      onProgress(`Installing ${condaName(name)} from conda-forge`);
      // INVARIANT: r-base stays at the pin; unpinned, the solver downgrades R to the newest one the package was built for.
      const conda = await mamba(["install", "-y", ...envArgs, "-c", "conda-forge", "--override-channels", condaName(name), `r-base=${R_PIN.rBase}`], PACKAGE_TIMEOUT_MS, (chunk) => onProgress(chunk.trim().slice(0, 120)));
      if (conda.code === 0) return;
      if (!NOT_ON_CONDA.test(conda.output)) throw failedRun(`Installing ${condaName(name)}`, conda);
      onProgress(`conda-forge has no ${condaName(name)} for R ${R_PIN.rBase}; building ${name} from CRAN`);
      // The name passed isLibraryName, so it is safe inside an R string.
      const built = await rscript(`install.packages("${name}", repos = "${CRAN}", type = "source"); if (!requireNamespace("${name}", quietly = TRUE)) quit(status = 1)`, PACKAGE_TIMEOUT_MS,
        (chunk) => onProgress(chunk.trim().slice(0, 120)));
      if (built.code !== 0) throw failedRun(`Building ${name} from CRAN`, built);
    },
    async removeLibrary(name) {
      checkLibraryName(name);
      const conda = await condaPackages();
      const outcome = conda.some((entry) => entry.name === name.toLowerCase())
        ? await mamba(["remove", "-y", ...envArgs, condaName(name)], PACKAGE_TIMEOUT_MS)
        : await rscript(`remove.packages("${name}")`, PACKAGE_TIMEOUT_MS);
      if (outcome.code !== 0) throw failedRun(`Removing ${name}`, outcome);
    },
  };
}

/** The managed Rscript when LabShelf's R is installed under `toolsDir`. */
export async function managedRscript(toolsDir: string, platform: NodeJS.Platform = process.platform, homeDir: string = os.homedir()): Promise<string | undefined> {
  const paths = managedRPaths(toolsDir, platform, homeDir);
  try {
    const pin = JSON.parse(await readFile(paths.pinFile, "utf8")) as { rBase?: unknown };
    return pin.rBase === R_PIN.rBase && (await exists(paths.rscript)) ? paths.rscript : undefined;
  } catch {
    return undefined;
  }
}
