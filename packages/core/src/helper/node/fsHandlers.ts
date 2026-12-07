/**
 * Answers the site socket's library folder and file messages: folders added through the native folder dialog and named by id,
 * file ops confined to a registered folder through the bridge's LibraryFileOperations, and watches that push fsChanged.
 */
// CONTRACT: documents/contracts/helper.md#messages
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { BridgeError } from "../../bridge/bridgeError.js";
import type { watchLibrary } from "../../bridge/node/hostSession.js";
import { LibraryFileOperations } from "../../bridge/node/libraryFiles.js";
import { errorCode } from "../../errors/index.js";
import type { ILogger } from "../../ports/index.js";
import type { FsRequest, FsRequestType } from "../fsMessages.js";
import { MAX_SOCKET_MESSAGE_BYTES, PROTOCOL_VERSION, type FsErrorCode, type ToHelperMessage } from "../helperMessages.js";
import type { FolderRegistry } from "./folderRegistry.js";
import type { HelperHandler, HelperHandlers, HelperSend } from "./helperHandlers.js";

const MODULE = "helper-fs";
/** fsChanged batches the changes of this window after the first one. */
const FS_WATCH_DEBOUNCE_MS = 150;
/** Room left in a socket message for the envelope beside a file payload. */
const ENVELOPE_ROOM = 64 * 1024;
/** The largest file fsReadFile sends or fsWriteFile takes. */
const MAX_FS_FILE_BYTES = MAX_SOCKET_MESSAGE_BYTES - ENVELOPE_ROOM;

class FsError extends Error {
  constructor(readonly code: FsErrorCode | "path" | "invalid-field", message: string) { super(message); }
}

/** The watch of one session that records every stop, so the session's close stops what its socket left running. */
export function trackWatches(watch: typeof watchLibrary): { watch: typeof watchLibrary; stopAll(): void } {
  const live = new Set<() => void>();
  return {
    watch: (root, onChanged, logger, debounceMs) => {
      const stop = watch(root, onChanged, logger, debounceMs);
      const tracked = (): void => { live.delete(tracked); stop(); };
      live.add(tracked);
      return tracked;
    },
    stopAll: () => { for (const stop of [...live]) stop(); },
  };
}

/** Moves `target` to the user's trash (macOS ~/.Trash, the XDG trash elsewhere on Unix); Windows and a trash on another volume delete permanently. */
async function moveToTrash(target: string): Promise<void> {
  const name = path.basename(target);
  const unique = `${name} ${randomUUID().slice(0, 8)}`;
  const home = os.homedir();
  try {
    if (process.platform === "darwin") {
      await fs.rename(target, path.join(home, ".Trash", unique));
      return;
    }
    if (process.platform !== "win32") {
      const trash = path.join(process.env["XDG_DATA_HOME"] ?? path.join(home, ".local", "share"), "Trash");
      await fs.mkdir(path.join(trash, "files"), { recursive: true, mode: 0o700 });
      await fs.mkdir(path.join(trash, "info"), { recursive: true, mode: 0o700 });
      const info = `[Trash Info]\nPath=${encodeURI(target)}\nDeletionDate=${new Date().toISOString().slice(0, 19)}\n`;
      await fs.writeFile(path.join(trash, "info", `${unique}.trashinfo`), info, { mode: 0o600 });
      await fs.rename(target, path.join(trash, "files", unique));
      return;
    }
  } catch (error) {
    // PLATFORM: the port deletes permanently where no trash is reachable (another volume, no home trash).
    if (!["EXDEV", "ENOENT", "EACCES", "EPERM"].includes(errorCode(error) ?? "")) throw error;
    if (errorCode(error) === "ENOENT" && !(await fs.lstat(target).then(() => true, () => false))) throw error;
  }
  await fs.rm(target, { recursive: true, force: true });
}

function toFsError(error: unknown): FsError {
  if (error instanceof FsError) return error;
  if (error instanceof BridgeError) {
    if (error.code === "outsideLibrary") return new FsError("path", error.message);
    if (error.code === "noLibrary") return new FsError("folderUnavailable", error.message);
    return new FsError("io", error.message);
  }
  const code = errorCode(error);
  if (code === "ENOENT") return new FsError("notFound", "No such file or folder");
  if (code === "EEXIST" || code === "ENOTEMPTY") return new FsError("exists", "The destination already exists");
  return new FsError("io", `The file operation failed (${code ?? "unknown"})`);
}

type Request<T extends FsRequestType> = Extract<FsRequest, { type: T }>;
type FsHandler<T extends FsRequestType> = (message: Request<T>, send: HelperSend, payload: Uint8Array | undefined) => Promise<void>;

type FsDeps = { registry: FolderRegistry; pickFolder: () => Promise<string | undefined>; watch: typeof watchLibrary; logger: ILogger; trash?: (target: string) => Promise<void> };

/** What the folder handlers and the file handlers share: the registry lookup, the watches of the socket and the error mapping. */
type FsContext = {
  deps: FsDeps;
  done(send: HelperSend, id: string): void;
  folderOf(folderId: string): Promise<LibraryFileOperations>;
  unwatch(folderId: string): void;
  watches: Map<string, () => void>;
  wrap<T extends FsRequestType>(type: T, run: FsHandler<T>): HelperHandler;
  onPath<T extends "fsDeleteFile" | "fsRemoveTree" | "fsMkdir" | "fsTrash">(type: T, op: (files: LibraryFileOperations, relative: string) => Promise<void>): HelperHandler;
};

function createFsContext(deps: FsDeps): FsContext {
  const { registry, logger } = deps;
  const watches = new Map<string, () => void>();
  const done = (send: HelperSend, id: string): void => send({ v: PROTOCOL_VERSION, id, type: "fsDone" });

  const folderOf = async (folderId: string): Promise<LibraryFileOperations> => {
    const root = await registry.resolve(folderId);
    if (root === undefined) throw new FsError("unknownFolder", "No folder is registered under this id");
    return LibraryFileOperations.open(root);
  };
  const unwatch = (folderId: string): void => {
    watches.get(folderId)?.();
    watches.delete(folderId);
  };

  const wrap: FsContext["wrap"] = (type, run) => async (message: ToHelperMessage, send, payload) => {
    if (message.type !== type) throw new Error(`${type} handler received ${message.type}`);
    try {
      await run(message as never, send, payload);
    } catch (error) {
      const refusal = toFsError(error);
      if (refusal.code === "io") await logger.error(MODULE, error, { type, id: message.id });
      else void logger.log("WARN", MODULE, "File request refused", { type, id: message.id, code: refusal.code });
      send({ v: PROTOCOL_VERSION, id: message.id, type: "error", code: refusal.code, message: refusal.message });
    }
  };
  const onPath: FsContext["onPath"] = (type, op) =>
    wrap(type, async (message, send) => {
      const { id, folderId, path: relative } = message as Request<"fsDeleteFile">;
      await op(await folderOf(folderId), relative);
      done(send, id);
    });
  return { deps, done, folderOf, unwatch, watches, wrap, onPath };
}

/** The folder list, add and remove handlers. */
function createFolderHandlers({ deps, done, unwatch, wrap }: FsContext): HelperHandlers {
  const { registry, logger } = deps;
  return {
    libraryFolders: wrap("libraryFolders", async ({ id }, send) => {
      send({ v: PROTOCOL_VERSION, id, type: "libraryFolderList", folders: await registry.list() });
    }),
    libraryFolderAdd: wrap("libraryFolderAdd", async ({ id }, send) => {
      const picked = await deps.pickFolder();
      if (picked === undefined) { send({ v: PROTOCOL_VERSION, id, type: "libraryFolderAdded" }); return; }
      const folder = await registry.add(path.resolve(picked));
      await logger.log("INFO", MODULE, "Library folder added", { folderId: folder.id });
      send({ v: PROTOCOL_VERSION, id, type: "libraryFolderAdded", folder });
    }),
    libraryFolderRemove: wrap("libraryFolderRemove", async ({ id, folderId }, send) => {
      unwatch(folderId);
      if (!(await registry.remove(folderId))) throw new FsError("unknownFolder", "No folder is registered under this id");
      done(send, id);
    }),
  };
}

/** The read and write handlers of the files in a registered folder. */
function createFileHandlers({ deps, done, folderOf, onPath, wrap }: FsContext): HelperHandlers {
  return {
    fsListDir: wrap("fsListDir", async ({ id, folderId, path: relative }, send) => {
      const { names } = await (await folderOf(folderId)).listDir(relative);
      send({ v: PROTOCOL_VERSION, id, type: "fsNames", names });
    }),
    fsStat: wrap("fsStat", async ({ id, folderId, path: relative }, send) => {
      const { stat } = await (await folderOf(folderId)).stat(relative);
      send({ v: PROTOCOL_VERSION, id, type: "fsStatResult", stat });
    }),
    fsReadFile: wrap("fsReadFile", async ({ id, folderId, path: relative }, send) => {
      const files = await folderOf(folderId);
      const { stat } = await files.stat(relative);
      if (stat && stat.size > MAX_FS_FILE_BYTES) throw new FsError("tooLarge", `The file is over ${MAX_FS_FILE_BYTES} bytes`);
      const bytes = await files.readFile(relative);
      if (bytes.length > MAX_FS_FILE_BYTES) throw new FsError("tooLarge", `The file is over ${MAX_FS_FILE_BYTES} bytes`);
      send({ v: PROTOCOL_VERSION, id, type: "fsBytes", bytes: bytes.length }, bytes);
    }),
    fsWriteFile: wrap("fsWriteFile", async ({ id, folderId, path: relative, bytes }, send, payload) => {
      const content = payload ?? new Uint8Array(0);
      if (content.length !== bytes) throw new FsError("invalid-field", `bytes is ${bytes} but the payload holds ${content.length}`);
      if (bytes > MAX_FS_FILE_BYTES) throw new FsError("tooLarge", `The file is over ${MAX_FS_FILE_BYTES} bytes`);
      await (await folderOf(folderId)).writeFile(relative, content);
      done(send, id);
    }),
    fsDeleteFile: onPath("fsDeleteFile", (files, relative) => files.deleteFile(relative)),
    fsRemoveTree: onPath("fsRemoveTree", (files, relative) => files.removeTree(relative)),
    fsMkdir: onPath("fsMkdir", (files, relative) => files.ensureDir(relative)),
    fsTrash: onPath("fsTrash", (files, relative) => files.trash(relative, deps.trash ?? moveToTrash)),
    fsRename: wrap("fsRename", async ({ id, folderId, from, to }, send) => {
      await (await folderOf(folderId)).renameNoReplace(from, to);
      done(send, id);
    }),
  };
}

/** The watch and unwatch handlers; a folder has at most one watch per socket. */
function createWatchHandlers({ deps, done, folderOf, unwatch, watches, wrap }: FsContext): HelperHandlers {
  return {
    fsWatch: wrap("fsWatch", async ({ id, folderId }, send) => {
      const files = await folderOf(folderId);
      const root = await files.resolve("");
      unwatch(folderId);
      watches.set(folderId, deps.watch(root, (paths) => send({ v: PROTOCOL_VERSION, id, type: "fsChanged", folderId, paths }), deps.logger, FS_WATCH_DEBOUNCE_MS));
      done(send, id);
    }),
    fsUnwatch: wrap("fsUnwatch", async ({ id, folderId }, send) => {
      unwatch(folderId);
      done(send, id);
    }),
  };
}

/**
 * The folder and fs handlers over `registry`. Register them only on authenticated site sockets; pass a `trackWatches` watch
 * whose `stopAll` the socket's close calls. `trash` moves an absolute path out of the folder; it defaults to the OS trash.
 */
export function createFsHandlers(deps: FsDeps): HelperHandlers {
  const context = createFsContext(deps);
  return { ...createFolderHandlers(context), ...createFileHandlers(context), ...createWatchHandlers(context) };
}
