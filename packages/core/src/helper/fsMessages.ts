/** Declares and strictly reads the site socket's library folder and file messages: folders by id, file ops by relative POSIX path, the watch and its fsChanged event, and siteReady. */
// CONTRACT: documents/contracts/helper.md#messages

import { isRecord } from "../guards/index.js";
import type { LocalStat } from "../ports/index.js";
import { FieldError } from "./fieldError.js";
import { checkHelperPath } from "./helperPaths.js";
import { invalid, onlyFields } from "./siteMessages.js";

/** A registered folder as the site sees it: never its path. */
export interface LibraryFolderInfo { id: string; name: string }

/** A folder id is 16 random bytes in base64url without padding. */
const FOLDER_ID = /^[A-Za-z0-9_-]{22}$/;
/** The most entries an fsNames or fsChanged list, or folders a libraryFolderList, may carry. */
const MAX_FS_LIST_ENTRIES = 100_000;
const MAX_LIBRARY_FOLDERS = 64;
const MAX_FOLDER_NAME_LENGTH = 255;

type Body = Record<string, unknown>;
type Envelope = { v: number; id: string };
type WithEnvelope<T extends string, F = unknown> = Envelope & { type: T } & F;
type Folder = { folderId: string };
type FolderPath = Folder & { path: string };

export type FsRequest =
  | WithEnvelope<"siteReady">
  | WithEnvelope<"libraryFolders">
  | WithEnvelope<"libraryFolderAdd">
  | WithEnvelope<"libraryFolderRemove", Folder>
  | WithEnvelope<"fsListDir", FolderPath>
  | WithEnvelope<"fsStat", FolderPath>
  | WithEnvelope<"fsReadFile", FolderPath>
  /** The file is the frame's payload; `bytes` is its length. */
  | WithEnvelope<"fsWriteFile", FolderPath & { bytes: number }>
  | WithEnvelope<"fsDeleteFile", FolderPath>
  | WithEnvelope<"fsRemoveTree", FolderPath>
  | WithEnvelope<"fsMkdir", FolderPath>
  | WithEnvelope<"fsTrash", FolderPath>
  | WithEnvelope<"fsRename", Folder & { from: string; to: string }>
  | WithEnvelope<"fsWatch", Folder>
  | WithEnvelope<"fsUnwatch", Folder>;

export type FsReply =
  | WithEnvelope<"libraryFolderList", { folders: LibraryFolderInfo[] }>
  /** Without `folder` when the user cancelled the dialog. */
  | WithEnvelope<"libraryFolderAdded", { folder?: LibraryFolderInfo }>
  | WithEnvelope<"fsNames", { names: string[] }>
  | WithEnvelope<"fsStatResult", { stat: LocalStat | null }>
  /** The file is the frame's payload; `bytes` is its length. */
  | WithEnvelope<"fsBytes", { bytes: number }>
  | WithEnvelope<"fsDone">
  /** Pushed under the fsWatch id: paths relative to the folder, changed since the last event. */
  | WithEnvelope<"fsChanged", Folder & { paths: string[] }>;

export type FsRequestType = FsRequest["type"];
type FsReplyType = FsReply["type"];

function readFolderId(body: Body, key = "folderId"): string {
  const value = body[key];
  if (typeof value !== "string" || !FOLDER_ID.test(value)) { throw invalid(`${key} is not a folder id`); }
  return value;
}

/** A relative POSIX path under the folder; "" names the folder itself. */
function readFsPath(body: Body, key: string): string {
  const value = body[key];
  if (typeof value !== "string") { throw invalid(`${key} is not a string`); }
  if (value === "") { return value; }
  const refusal = checkHelperPath(value);
  if (refusal) { throw new FieldError("path", `${key}: ${refusal}`); }
  return value;
}

function readCount(body: Body, key: string): number {
  const value = body[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) { throw invalid(`${key} is not a non-negative integer`); }
  return value;
}

function readStrings(body: Body, key: string, max: number): string[] {
  const value = body[key];
  if (!Array.isArray(value)) { throw invalid(`${key} is not an array`); }
  if (value.length > max) { throw new FieldError("limit", `${key} has more than ${max} entries`); }
  return value.map((entry, index) => {
    if (typeof entry !== "string" || entry === "") { throw invalid(`${key}[${index}] is not a name`); }
    return entry;
  });
}

function readFolderInfo(value: unknown, at: string): LibraryFolderInfo {
  if (!isRecord(value)) { throw invalid(`${at} is not an object`); }
  onlyFields(value, ["id", "name"]);
  const name = value["name"];
  if (typeof name !== "string" || name === "" || name.length > MAX_FOLDER_NAME_LENGTH) { throw invalid(`${at}.name is not a folder name`); }
  return { id: readFolderId(value, "id"), name };
}

function readStat(body: Body): LocalStat | null {
  const stat = body["stat"];
  if (stat === null) { return null; }
  if (!isRecord(stat)) { throw invalid("stat is not an object or null"); }
  onlyFields(stat, ["isFile", "isDirectory", "mtimeMs", "size"]);
  const { isFile, isDirectory, mtimeMs } = stat;
  if (typeof isFile !== "boolean" || typeof isDirectory !== "boolean") { throw invalid("stat flags are not booleans"); }
  if (typeof mtimeMs !== "number" || !Number.isFinite(mtimeMs)) { throw invalid("stat.mtimeMs is not a number"); }
  return { isFile, isDirectory, mtimeMs, size: readCount(stat, "size") };
}

type Readers<U extends { type: string }, T extends string> = { [K in T]: (body: Body, envelope: Envelope) => Extract<U, { type: K }> };

const folderPath = <T extends "fsListDir" | "fsStat" | "fsReadFile" | "fsDeleteFile" | "fsRemoveTree" | "fsMkdir" | "fsTrash">(type: T) =>
  (body: Body, envelope: Envelope) => {
    onlyFields(body, ["folderId", "path"]);
    return { ...envelope, type, folderId: readFolderId(body), path: readFsPath(body, "path") } as Extract<FsRequest, { type: T }>;
  };
const folderOnly = <T extends "libraryFolderRemove" | "fsWatch" | "fsUnwatch">(type: T) =>
  (body: Body, envelope: Envelope) => {
    onlyFields(body, ["folderId"]);
    return { ...envelope, type, folderId: readFolderId(body) } as Extract<FsRequest, { type: T }>;
  };
const bare = <T extends "siteReady" | "libraryFolders" | "libraryFolderAdd" | "fsDone">(type: T) =>
  (body: Body, envelope: Envelope) => { onlyFields(body, []); return { ...envelope, type }; };

export const FS_REQUEST_READERS: Readers<FsRequest, FsRequestType> = {
  siteReady: bare("siteReady"),
  libraryFolders: bare("libraryFolders"),
  libraryFolderAdd: bare("libraryFolderAdd"),
  libraryFolderRemove: folderOnly("libraryFolderRemove"),
  fsListDir: folderPath("fsListDir"),
  fsStat: folderPath("fsStat"),
  fsReadFile: folderPath("fsReadFile"),
  fsWriteFile: (body, envelope) => {
    onlyFields(body, ["folderId", "path", "bytes"]);
    return { ...envelope, type: "fsWriteFile", folderId: readFolderId(body), path: readFsPath(body, "path"), bytes: readCount(body, "bytes") };
  },
  fsDeleteFile: folderPath("fsDeleteFile"),
  fsRemoveTree: folderPath("fsRemoveTree"),
  fsMkdir: folderPath("fsMkdir"),
  fsTrash: folderPath("fsTrash"),
  fsRename: (body, envelope) => {
    onlyFields(body, ["folderId", "from", "to"]);
    return { ...envelope, type: "fsRename", folderId: readFolderId(body), from: readFsPath(body, "from"), to: readFsPath(body, "to") };
  },
  fsWatch: folderOnly("fsWatch"),
  fsUnwatch: folderOnly("fsUnwatch"),
};

export const FS_REPLY_READERS: Readers<FsReply, FsReplyType> = {
  libraryFolderList: (body, envelope) => {
    onlyFields(body, ["folders"]);
    const folders = body["folders"];
    if (!Array.isArray(folders)) { throw invalid("folders is not an array"); }
    if (folders.length > MAX_LIBRARY_FOLDERS) { throw new FieldError("limit", `folders has more than ${MAX_LIBRARY_FOLDERS} entries`); }
    return { ...envelope, type: "libraryFolderList", folders: folders.map((entry, index) => readFolderInfo(entry, `folders[${index}]`)) };
  },
  libraryFolderAdded: (body, envelope) => {
    onlyFields(body, ["folder"]);
    return body["folder"] === undefined ? { ...envelope, type: "libraryFolderAdded" } : { ...envelope, type: "libraryFolderAdded", folder: readFolderInfo(body["folder"], "folder") };
  },
  fsNames: (body, envelope) => { onlyFields(body, ["names"]); return { ...envelope, type: "fsNames", names: readStrings(body, "names", MAX_FS_LIST_ENTRIES) }; },
  fsStatResult: (body, envelope) => { onlyFields(body, ["stat"]); return { ...envelope, type: "fsStatResult", stat: readStat(body) }; },
  fsBytes: (body, envelope) => { onlyFields(body, ["bytes"]); return { ...envelope, type: "fsBytes", bytes: readCount(body, "bytes") }; },
  fsDone: bare("fsDone"),
  fsChanged: (body, envelope) => {
    onlyFields(body, ["folderId", "paths"]);
    return { ...envelope, type: "fsChanged", folderId: readFolderId(body), paths: readStrings(body, "paths", MAX_FS_LIST_ENTRIES) };
  },
};
