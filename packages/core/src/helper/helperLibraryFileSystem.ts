/** Implements the library file system over the site Helper client for one registered folder, with its watch forwarded as onChanged. */
// CONTRACT: documents/contracts/helper.md#messages
import { BytesFileSystem } from "../files/index.js";
import type { LibraryFileSystem, LocalStat } from "../ports/index.js";
import type { FrameStep } from "./helperClientConnection.js";
import type { ToPageMessage } from "./helperMessages.js";
import type { SiteHelperClient } from "./siteHelperClient.js";

type FsPathType = "fsListDir" | "fsStat" | "fsReadFile" | "fsDeleteFile" | "fsRemoveTree" | "fsMkdir" | "fsTrash";

const doneStep: FrameStep<void> = (m) => (m.type === "fsDone" ? { done: undefined } : undefined);

/** The Helper takes relative POSIX paths and "" for the folder itself. */
function folderPath(target: string): string {
  const trimmed = target.replace(/^(\.\/)+/, "").replace(/\/+$/, "");
  return trimmed === "." ? "" : trimmed;
}

class HelperLibraryFileSystem extends BytesFileSystem {
  private readonly listeners = new Set<(paths: string[]) => void>();
  private stopWatch: (() => void) | undefined;

  constructor(private readonly client: SiteHelperClient, private readonly folderId: string) { super(); }

  private onPath<T>(type: FsPathType, target: string, step: FrameStep<T>): Promise<T> {
    return this.client.request({ type, folderId: this.folderId, path: folderPath(target) }, step);
  }

  listDir(dirPath: string): Promise<string[]> {
    return this.onPath("fsListDir", dirPath, (m) => (m.type === "fsNames" ? { done: m.names } : undefined));
  }

  readFile(filePath: string): Promise<Uint8Array> {
    return this.onPath("fsReadFile", filePath, (m, payload) => (m.type === "fsBytes" ? { done: payload.slice() } : undefined));
  }

  writeFile(filePath: string, content: Uint8Array): Promise<void> {
    return this.client.request({ type: "fsWriteFile", folderId: this.folderId, path: folderPath(filePath), bytes: content.length }, doneStep, content);
  }

  deleteFile(filePath: string): Promise<void> { return this.onPath("fsDeleteFile", filePath, doneStep); }

  async stat(targetPath: string): Promise<LocalStat | undefined> {
    return (await this.onPath("fsStat", targetPath, (m) => (m.type === "fsStatResult" ? { done: m.stat } : undefined))) ?? undefined;
  }

  ensureDir(dirPath: string): Promise<void> { return this.onPath("fsMkdir", dirPath, doneStep); }

  mkdir(dir: string): Promise<void> { return this.onPath("fsMkdir", dir, doneStep); }

  /** The Helper refuses an existing destination with `exists`, except a case-only rename. */
  rename(from: string, to: string): Promise<void> {
    return this.client.request({ type: "fsRename", folderId: this.folderId, from: folderPath(from), to: folderPath(to) }, doneStep);
  }

  /** A missing target succeeds on the Helper. */
  removeTree(target: string): Promise<void> { return this.onPath("fsRemoveTree", target, doneStep); }

  /** The Helper moves it to its machine's trash. */
  override trash(target: string): Promise<void> { return this.onPath("fsTrash", target, doneStep); }

  onChanged(listener: (paths: string[]) => void): () => void {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.startWatch();
    return () => {
      if (!this.listeners.delete(listener) || this.listeners.size > 0) return;
      this.stopWatch?.();
      this.stopWatch = undefined;
    };
  }

  /** Watches now and again after every reconnect, since a new socket has no watch. */
  private startWatch(): void {
    const watch = (): void => {
      this.client.request({ type: "fsWatch", folderId: this.folderId }, doneStep).catch(() => undefined);
    };
    const offEvent = this.client.onEvent((message: ToPageMessage) => {
      if (message.type !== "fsChanged" || message.folderId !== this.folderId) return;
      for (const listener of [...this.listeners]) listener(message.paths);
    });
    const offStatus = this.client.onStatus((status) => { if (status === "ready") watch(); });
    if (this.client.status === "ready") watch();
    this.stopWatch = () => {
      offEvent();
      offStatus();
      this.client.request({ type: "fsUnwatch", folderId: this.folderId }, doneStep).catch(() => undefined);
    };
  }
}

export function createHelperLibraryFileSystem(client: SiteHelperClient, folderId: string): LibraryFileSystem & { onChanged(listener: (paths: string[]) => void): () => void } {
  return new HelperLibraryFileSystem(client, folderId);
}
