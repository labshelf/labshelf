// Installs a single-program tool pinned by URL and SHA-256 into its own folder under the shared tools folder (chrome-headless-shell, pandoc): its status, and its verified download, unpack and swap under the tools lock.
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FetchLike, ILogger } from "../../ports/index.js";
import { withToolLock } from "./managedTex.js";
import { removeQuarantine, withStagingDir } from "./texInstallers.js";
import { downloadVerified, extractArchive } from "./verify.js";

export interface PinnedToolEntry {
  url: string;
  sha256: string;
  /** The program's path inside the unpacked archive. */
  executable: string;
  /** The archive format; zip when absent. */
  kind?: "zip" | "tar.gz";
}

export interface PinnedTool {
  /** The name in messages and logs, e.g. `pandoc`. */
  name: string;
  /** The tool's folder under the tools folder; it holds `<version>/` and `pinFile`. */
  folder: string;
  pinFile: string;
  /** The log module. */
  module: string;
  version: string;
  /** `<process.platform>-<process.arch>`, named when the pin has no build for it. */
  key: string;
  entry: PinnedToolEntry | undefined;
}

export interface PinnedToolStatus { installed: boolean; version?: string; executable?: string }

export interface PinnedToolOptions { toolsDir: string; platform: NodeJS.Platform; logger: ILogger; fetchImpl: FetchLike }

export interface PinnedToolProvider {
  status(): Promise<PinnedToolStatus>;
  /** Whether the pin has a build for this computer. */
  installable(): boolean;
  /** Downloads, verifies and unpacks the pinned build; resolves with its executable. */
  install(onProgress?: (message: string) => void, signal?: AbortSignal): Promise<string>;
}

/** The entry for `key`, ignoring inherited keys such as `constructor`. */
export function findPinEntry<T>(platforms: Partial<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(platforms, key) ? platforms[key] : undefined;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function readInstalledPin(toolDir: string, pinFile: string): Promise<{ version?: unknown; sha256?: unknown } | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(toolDir, pinFile), "utf8"));
    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

interface Install { tool: PinnedTool; options: PinnedToolOptions; toolDir: string; versionDir: string; status: () => Promise<PinnedToolStatus> }

async function unpack(install: Install, entry: PinnedToolEntry, bytes: Buffer, onProgress: (message: string) => void, signal?: AbortSignal): Promise<void> {
  const { tool, options, toolDir, versionDir } = install;
  const kind = entry.kind ?? "zip";
  await mkdir(toolDir, { recursive: true });
  await withStagingDir(toolDir, tool.folder, async (staging) => {
    const archive = join(staging, `${tool.name}.${kind}`);
    const tree = join(staging, "tree");
    await writeFile(archive, bytes);
    await mkdir(tree);
    onProgress("Unpacking");
    await extractArchive(archive, kind, tree, signal);
    if (!(await exists(join(tree, entry.executable)))) {
      throw new Error(`The ${tool.name} archive has no ${entry.executable}.`);
    }
    if (options.platform !== "win32") { await chmod(join(tree, entry.executable), 0o755); }
    // INVARIANT: the pin file goes first and comes back last, so status never names a half-swapped folder.
    await rm(join(toolDir, tool.pinFile), { force: true });
    await rm(versionDir, { recursive: true, force: true });
    await rename(tree, versionDir);
  });
}

async function installLocked(install: Install, entry: PinnedToolEntry, onProgress: (message: string) => void, signal?: AbortSignal): Promise<string> {
  const { tool, options, toolDir, versionDir } = install;
  const { logger } = options;
  const executable = join(versionDir, entry.executable);
  // Another process may have installed the same pin while this one waited for the lock.
  const current = await readInstalledPin(toolDir, tool.pinFile);
  if ((await install.status()).installed && current?.sha256 === entry.sha256) {
    await logger.log("INFO", tool.module, `${tool.name} was installed by another LabShelf process while waiting`, { versionDir });
    onProgress("Done");
    return executable;
  }
  onProgress(`Downloading ${tool.name} ${tool.version}`);
  await logger.log("INFO", tool.module, `Downloading ${tool.name}`, { url: entry.url, version: tool.version });
  const bytes = await downloadVerified(entry.url, entry.sha256, options.fetchImpl, signal);
  await unpack(install, entry, bytes, onProgress, signal);
  if (options.platform === "darwin") { await removeQuarantine(versionDir, logger); }
  await writeFile(join(toolDir, tool.pinFile), JSON.stringify({ version: tool.version, sha256: entry.sha256 }));
  await logger.log("INFO", tool.module, `${tool.name} installed`, { version: tool.version, executable });
  onProgress("Done");
  return executable;
}

export function createPinnedToolProvider(tool: PinnedTool, options: PinnedToolOptions): PinnedToolProvider {
  const { toolsDir, logger } = options;
  const toolDir = join(toolsDir, tool.folder);
  const versionDir = join(toolDir, tool.version);

  // INVARIANT: status takes no lock and creates nothing on disk.
  async function status(): Promise<PinnedToolStatus> {
    if (!tool.entry) { return { installed: false }; }
    const installed = await readInstalledPin(toolDir, tool.pinFile);
    const executable = join(versionDir, tool.entry.executable);
    if (installed?.version !== tool.version || !(await exists(executable))) { return { installed: false }; }
    return { installed: true, version: tool.version, executable };
  }

  const install: Install = { tool, options, toolDir, versionDir, status };
  return {
    status,
    installable: () => tool.entry !== undefined,
    async install(onProgress = () => undefined, signal) {
      const { entry } = tool;
      if (!entry) { throw new Error(`${tool.name} has no build for ${tool.key}.`); }
      try {
        return await withToolLock(toolsDir, `${tool.folder} install`, logger, () => installLocked(install, entry, onProgress, signal));
      } catch (error) {
        await logger.error(tool.module, error, { step: `install ${tool.name}`, key: tool.key, version: tool.version });
        throw error;
      }
    },
  };
}
