// The site's trial library: files in the origin's private file system (OPFS), or the IndexedDB file store where OPFS is missing, capped at a
// few papers, projects and bytes; a write past a cap fails with TrialLimit, while reads, edits and deletes always go through.
import { BytesFileSystem, PAPERS_DIR, PROJECTS_DIR, type LibraryFileSystem, type LocalStat } from "@labshelf/core";
import { IdbFileSystem } from "./idb";
import { DirFileSystem, segments } from "./pickedDir";

interface TrialLimits { papers: number; projects: number; bytes: number }

export interface TrialUsage extends TrialLimits { limits: TrialLimits }

export type TrialLimitKind = keyof TrialLimits;

const TRIAL_LIMITS: TrialLimits = { papers: 4, projects: 3, bytes: 50 * 1024 * 1024 };

/** Thrown by a write that would add a paper or project past the cap, or a new file past the byte cap. */
export class TrialLimit extends Error {
  constructor(readonly limit: TrialLimitKind, readonly max: number) {
    super(limit === "bytes"
      ? `The trial library holds at most ${Math.round(max / (1024 * 1024))} MB. Move it to a folder to add more.`
      : `The trial library holds at most ${max} ${limit === "papers" ? "papers" : "writing projects"}. Move it to a folder to add more.`);
    this.name = "TrialLimit";
  }
}

/** The capped folder of `path`: "papers" or "projects" with the entry's name, when the path is inside one. */
function cappedEntry(path: string): { kind: "papers" | "projects"; dir: string; name: string } | undefined {
  const [top, name] = segments(path);
  if (name === undefined) return undefined;
  if (top === PAPERS_DIR) return { kind: "papers", dir: PAPERS_DIR, name };
  if (top === PROJECTS_DIR) return { kind: "projects", dir: PROJECTS_DIR, name };
  return undefined;
}

class TrialFileSystem extends BytesFileSystem {
  private persistAsked = false;

  constructor(private readonly inner: LibraryFileSystem, private readonly limits: TrialLimits) { super(); }

  listDir(dirPath: string): Promise<string[]> { return this.inner.listDir(dirPath); }
  readFile(filePath: string): Promise<Uint8Array> { return this.inner.readFile(filePath); }
  stat(targetPath: string): Promise<LocalStat | undefined> { return this.inner.stat(targetPath); }

  async writeFile(filePath: string, content: Uint8Array): Promise<void> {
    const existing = await this.inner.stat(filePath);
    // An existing file is an edit and is never refused.
    if (!existing?.isFile) {
      await this.checkEntry(filePath);
      const total = await this.totalBytes("");
      if (total + content.length > this.limits.bytes) throw new TrialLimit("bytes", this.limits.bytes);
    }
    this.askPersist();
    await this.inner.writeFile(filePath, content);
  }

  async ensureDir(dirPath: string): Promise<void> {
    await this.checkEntry(dirPath);
    await this.inner.ensureDir(dirPath);
  }

  async mkdir(dir: string): Promise<void> {
    await this.checkEntry(dir);
    this.askPersist();
    await this.inner.mkdir(dir);
  }

  /** A rename keeps the count and bytes, so it is an edit. */
  rename(from: string, to: string): Promise<void> { return this.inner.rename(from, to); }

  async deleteFile(filePath: string): Promise<void> {
    await this.inner.deleteFile(filePath);
    await this.pruneAbove(filePath);
  }

  async removeTree(target: string): Promise<void> {
    await this.inner.removeTree(target);
    await this.pruneAbove(target);
  }

  async usage(): Promise<TrialUsage> {
    const [papers, projects, bytes] = await Promise.all([this.count(PAPERS_DIR), this.count(PROJECTS_DIR), this.totalBytes("")]);
    return { papers, projects, bytes, limits: { ...this.limits } };
  }

  async clear(): Promise<void> {
    for (const name of await this.inner.listDir("")) await this.inner.removeTree(name);
  }

  /** Refuses a path that would start a paper or project folder past its cap. */
  private async checkEntry(path: string): Promise<void> {
    const entry = cappedEntry(path);
    if (!entry || (await this.inner.exists(`${entry.dir}/${entry.name}`))) return;
    if ((await this.count(entry.dir)) >= this.limits[entry.kind]) throw new TrialLimit(entry.kind, this.limits[entry.kind]);
  }

  private async count(dir: string): Promise<number> {
    let count = 0;
    for (const name of await this.inner.listDir(dir)) if ((await this.inner.stat(`${dir}/${name}`))?.isDirectory) count++;
    return count;
  }

  private async totalBytes(dir: string): Promise<number> {
    let total = 0;
    for (const name of await this.inner.listDir(dir)) {
      const path = dir ? `${dir}/${name}` : name;
      const stat = await this.inner.stat(path);
      if (stat?.isFile) total += stat.size;
      else if (stat?.isDirectory) total += await this.totalBytes(path);
    }
    return total;
  }

  /** After a delete (as a move to a folder does) removes the folders left empty above it, up to the store's root. */
  private async pruneAbove(path: string): Promise<void> {
    const names = segments(path);
    for (names.pop(); names.length > 0; names.pop()) {
      const dir = names.join("/");
      if ((await this.inner.listDir(dir)).length > 0) return;
      await this.inner.removeTree(dir);
    }
  }

  /** PLATFORM: asked once when the trial starts (its first write); the banner warns whatever the answer. */
  private askPersist(): void {
    if (this.persistAsked) return;
    this.persistAsked = true;
    void globalThis.navigator?.storage?.persist?.().catch(() => false);
  }
}

export function createTrialFileSystem(options: { root: FileSystemDirectoryHandle | 'idb'; limits?: { papers: number; projects: number; bytes: number } }): LibraryFileSystem & { usage(): Promise<TrialUsage>; clear(): Promise<void> } {
  const { root } = options;
  const inner = root === "idb" ? new IdbFileSystem() : new DirFileSystem(() => Promise.resolve(root));
  return new TrialFileSystem(inner, options.limits ?? TRIAL_LIMITS);
}

/**
 * The trial store's root: the origin's private folder where the browser has one, else the IndexedDB file store.
 * PLATFORM: Firefox private windows expose getDirectory but reject it with a SecurityError; IndexedDB works there.
 */
export async function openTrialRoot(): Promise<FileSystemDirectoryHandle | "idb"> {
  const storage = globalThis.navigator?.storage;
  if (typeof storage?.getDirectory !== "function") return "idb";
  try {
    return await storage.getDirectory();
  } catch {
    return "idb";
  }
}
