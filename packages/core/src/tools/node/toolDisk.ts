// Measures and empties folders for the Tools settings: the size of a managed copy or a cache, removing a managed copy under its lock, and clearing a cache while keeping the files the user owns.
// CONTRACT: documents/contracts/managed-tools.md#uninstall
import { lstat, readdir, rm, rmdir } from "node:fs/promises";
import { basename, join } from "node:path";

import { isToolLocked, withToolLock } from "../../latex/node/index.js";
import type { ILogger } from "../../ports/index.js";

/**
 * The bytes of every file under `path`, symlinks counted as links; 0 when it does not exist. Files named in `skip` are left out. A file with several
 * hard links counts once, as on disk: micromamba links its package cache into the environment.
 */
export async function measureFolder(path: string, skip: readonly string[] = []): Promise<number> {
  return measureInto(path, skip, new Set<string>());
}

async function measureInto(path: string, skip: readonly string[], seen: Set<string>): Promise<number> {
  let info;
  try {
    info = await lstat(path);
  } catch {
    return 0;
  }
  if (!info.isDirectory()) {
    if (skip.includes(basename(path))) return 0;
    if (info.nlink > 1) {
      const inode = `${String(info.dev)}:${String(info.ino)}`;
      if (seen.has(inode)) return 0;
      seen.add(inode);
    }
    return info.size;
  }
  const entries = await readdir(path).catch(() => [] as string[]);
  let total = 0;
  for (const entry of entries) total += await measureInto(join(path, entry), skip, seen);
  return total;
}

/** Deletes everything under `path` except files named in `keep`; folders left empty go too, `path` itself stays. */
export async function clearFolder(path: string, keep: readonly string[] = []): Promise<void> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const target = join(path, entry.name);
    if (entry.isDirectory()) {
      await clearFolder(target, keep);
      await rmdir(target).catch(() => undefined);
    } else if (!keep.includes(entry.name)) {
      await rm(target, { force: true });
    }
  }
}

export class ToolInUseError extends Error {
  constructor(name: string) {
    super(`${name} is in use: an install or a run holds it. Try again when it ends.`);
    this.name = "ToolInUseError";
  }
}

/**
 * Removes a managed copy at `folder` while holding the lock of `lockFolder`; a lock a live process holds refuses at once instead of waiting.
 * When the copy's folder holds its own lock, everything but `.lock` goes under the lock and the empty folder after it is released.
 */
export async function removeManagedCopy(name: string, folder: string, lockFolder: string, logger: ILogger): Promise<void> {
  if (await isToolLocked(lockFolder)) throw new ToolInUseError(name);
  const own = folder === lockFolder;
  await withToolLock(lockFolder, `remove ${name}`, logger, async () => {
    if (own) {
      const entries = await readdir(folder).catch(() => [] as string[]);
      for (const entry of entries) if (entry !== ".lock") await rm(join(folder, entry), { recursive: true, force: true });
    } else {
      await rm(folder, { recursive: true, force: true });
    }
  }, { timeoutMs: 2_000, pollMs: 100 });
  if (own) await rmdir(folder).catch(() => undefined);
  await logger.log("INFO", "ToolsSettings", `Removed LabShelf's ${name}`, { folder });
}
