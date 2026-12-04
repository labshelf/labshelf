// Answers a note's file requests (plan charts, D4/D5) over a LibraryFileSystem and a host picker, shared by every host and surface.
import { base64ToBytes, bytesToBase64 } from "../encoding/index.js";
import { formatError } from "../errors/index.js";
import type { LibraryFileSystem } from "../ports/index.js";
import { normalizeNotePath, safeNotePath, type NoteFileReply, type NoteFileRequest, type NoteFilesPort } from "./noteFiles.js";

/** A picked text file over this many UTF-16 code units is refused. */
const MAX_PICK_LENGTH = 10 * 1024 * 1024;

/** What a host gives to serve the files of the notes in one folder: the file system, its path join and its text file picker. */
export interface NoteFileIo { fs: Pick<LibraryFileSystem, 'stat' | 'readFile' | 'writeFile' | 'ensureDir'>; join(...parts: string[]): string; pick(accept: readonly string[]): Promise<{ name: string; text: string } | null> }

/** The segments of a safe note path; throws for a path safeNotePath refuses. */
function segmentsOf(path: string): string[] {
  const safe = safeNotePath(path);
  if (safe === null) { throw new Error(`Refused note file path ${path}`); }
  return safe.split("/");
}

/** The folder names that lead from `root` down to `folder`, or none when `root` does not hold `folder`. */
function foldersBelow(root: string, folder: string): string[] {
  const base = root.replace(/[\\/]+$/, "");
  if (base === "") { return folder.split(/[\\/]/).filter((part) => part !== "" && part !== "."); }
  if (!folder.startsWith(base) || !/^[\\/]/.test(folder.slice(base.length))) { return []; }
  return folder.slice(base.length).split(/[\\/]/).filter((part) => part !== "" && part !== ".");
}

/** Where a read of `path` lands: beside the note, or up to `root` through its leading `..`; throws for a path that leaves `root`. */
function readTarget(io: NoteFileIo, folder: string, root: string, path: string): string {
  const normal = normalizeNotePath(path);
  if (normal === null) { throw new Error(`Refused note file path ${path}`); }
  const segments = normal.split("/");
  const ups = segments.findIndex((segment) => segment !== "..");
  if (ups === 0) { return io.join(folder, ...segments); }
  const below = foldersBelow(root, folder);
  if (ups > below.length) { throw new Error(`Refused note file path ${path}: it leaves the folder the note's files are served from`); }
  return io.join(root, ...below.slice(0, below.length - ups), ...segments.slice(ups));
}

/**
 * A port over the files of the note in `folder`: reads take any note-relative path (normalizeNotePath) and may climb up to
 * `root` (a project or Space folder that holds `folder`; the folder itself by default), writes stay under `folder`/assets/ and
 * rely on the fs's atomic writeFile.
 */
export function noteFilesPortFor(io: NoteFileIo, folder: string, root: string = folder): NoteFilesPort {
  return {
    async read(path) {
      const target = readTarget(io, folder, root, path);
      const stat = await io.fs.stat(target);
      if (stat === undefined || !stat.isFile) { return null; }
      return io.fs.readFile(target);
    },
    async write(path, bytes) {
      const segments = segmentsOf(path);
      await io.fs.ensureDir(io.join(folder, ...segments.slice(0, -1)));
      await io.fs.writeFile(io.join(folder, ...segments), bytes);
    },
    async pickTextFile(accept) {
      const file = await io.pick(accept);
      if (file !== null && file.text.length > MAX_PICK_LENGTH) { throw new Error("File is larger than 10 MB"); }
      return file;
    },
  };
}

/** The reply of a surface whose host serves no note files. */
export function unsupportedNoteFileReply(request: NoteFileRequest): NoteFileReply {
  return { type: "noteFile.reply", requestId: request.requestId, error: "Note files are not supported here yet" };
}

/** The reply to one request, reads bounded by `root` as in noteFilesPortFor; never rejects, a failure is the reply's error. */
export async function answerNoteFileRequest(io: NoteFileIo, folder: string, request: NoteFileRequest, root: string = folder): Promise<NoteFileReply> {
  const reply = { type: "noteFile.reply" as const, requestId: request.requestId };
  const port = noteFilesPortFor(io, folder, root);
  try {
    switch (request.type) {
      case "noteFile.read": {
        const bytes = await port.read(request.path);
        return { ...reply, base64: bytes === null ? null : bytesToBase64(bytes) };
      }
      case "noteFile.write":
        await port.write(request.path, base64ToBytes(request.base64));
        return reply;
      case "noteFile.pick":
        return { ...reply, file: await port.pickTextFile(request.accept) };
    }
  } catch (error) {
    return { ...reply, error: formatError(error) };
  }
}
