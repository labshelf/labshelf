/** Adds a dataset as a manifest of its files, with the small ones copied into the item's folder, and checks the files against it. */
// CONTRACT: documents/contracts/library-format.md#files-of-each-kind
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import * as path from "node:path";
import { findFileInside, isDirectory } from "../../files/node/index.js";
import { BIB_FILE, METADATA_FILE, PAPER_NOTES_FILE, PDF_FILE, createLibraryLayout, isUnderDir } from "../../library/index.js";
import type { PaperRecord } from "../../model/index.js";
import { parseCsvHeader } from "../../qmd/index.js";
import { parseSourceDetails, type DatasetFile } from "../details.js";
import { readDatasetLocations, saveDatasetLocations } from "./deviceFiles.js";
import { SourceError, createItem, limitsOf, runAdd, throwIfAborted, type AddSourceOptions, type AddSourceOutcome, type SourcesEnv } from "./env.js";
import { walkFiles } from "./walkFiles.js";

export interface AddDatasetInput extends AddSourceOptions {
  title: string;
  /** Absolute paths of files; each keeps only its name. */
  files?: string[] | undefined;
  /** The absolute path of a folder whose files keep their relative paths; hidden entries and links are left out. */
  folder?: string | undefined;
  /** The web address the data came from. */
  origin?: string | undefined;
  authors?: string[] | undefined;
  year?: number | undefined;
}

export type DatasetFileStatus = "ok" | "changed" | "missing";

export interface DatasetFileCheck {
  path: string;
  status: DatasetFileStatus;
  /** Where the file was looked for; absent when this computer does not know where an unstored file is. */
  location?: string;
}

/** The folder inside the item that holds the stored files, so none of them can take the name of one of the item's own. */
const DATASET_FOLDER = "data";
const HEADER_BYTES = 64 * 1024;
const MAX_COLUMNS = 500;

// Other apps find papers, notes and PDFs by these names at any depth, so a user's file never keeps one.
const RESERVED_NAMES: ReadonlySet<string> = new Set([METADATA_FILE, PDF_FILE, BIB_FILE, PAPER_NOTES_FILE]);

/** The path the file gets in the item: valid on every system, unique ignoring case, and never a library file's name. */
function claimPath(relative: string, taken: Set<string>): string {
  const clean = relative.replace(/[\\\p{Cc}]/gu, "_");
  const slash = clean.lastIndexOf("/") + 1;
  const dot = clean.lastIndexOf(".");
  const [stem, extension] = dot > slash ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
  let candidate = clean;
  const isFree = (): boolean => !taken.has(candidate.toLowerCase()) && !RESERVED_NAMES.has(candidate.slice(slash).toLowerCase());
  for (let n = 2; !isFree(); n += 1) { candidate = `${stem} ${n}${extension}`; }
  taken.add(candidate.toLowerCase());
  return `${DATASET_FOLDER}/${candidate}`;
}

// ---- reading one file ----

/** Hashes a file as it streams, writing the same bytes to `copyTo` when given. */
async function hashFile(file: string, signal: AbortSignal | undefined, copyTo?: string): Promise<{ bytes: number; sha256: string }> {
  const hash = createHash("sha256");
  let bytes = 0;
  if (copyTo !== undefined) { await fs.mkdir(path.dirname(copyTo), { recursive: true }); }
  const copy = copyTo === undefined ? undefined : await fs.open(copyTo, "wx");
  try {
    for await (const chunk of createReadStream(file, signal ? { signal } : {}) as AsyncIterable<Buffer>) {
      hash.update(chunk);
      bytes += chunk.length;
      await copy?.appendFile(chunk);
    }
    await copy?.sync();
  } finally {
    await copy?.close();
  }
  return { bytes, sha256: hash.digest("hex") };
}

async function readColumns(file: string): Promise<string[] | undefined> {
  const type = /\.(csv|tsv)$/i.exec(file)?.[1]?.toLowerCase();
  if (type === undefined) { return undefined; }
  const handle = await fs.open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEADER_BYTES), 0, HEADER_BYTES, 0);
    const text = new TextDecoder().decode(buffer.subarray(0, bytesRead));
    // Without a line break the header goes on past what was read.
    if (bytesRead === HEADER_BYTES && !/[\r\n]/.test(text)) { return undefined; }
    return parseCsvHeader(text, type === "tsv" ? "\t" : undefined)?.slice(0, MAX_COLUMNS);
  } finally {
    await handle.close();
  }
}

// ---- adding ----

interface Picked { file: string; relative: string }

/** A copy of the library inside itself would hold every other item, and a folder of it already belongs to an item. */
async function refuseLibraryFolder(env: SourcesEnv, folder: string): Promise<void> {
  const [picked, library] = await Promise.all([fs.realpath(folder), fs.realpath(env.libraryRoot)]);
  if (picked === library || isUnderDir(library, picked, path.sep)) { throw new SourceError("invalid", "This folder holds your LabShelf library. Choose a folder with only the files of the dataset"); }
  if (isUnderDir(picked, library, path.sep)) { throw new SourceError("invalid", "This folder is inside your LabShelf library. Choose a folder outside it"); }
}

async function pickFiles(env: SourcesEnv, input: AddDatasetInput): Promise<{ picked: Picked[]; notices: string[] }> {
  const { datasetFiles } = limitsOf(env);
  if ((input.files === undefined) === (input.folder === undefined)) { throw new SourceError("invalid", "Choose either files or one folder"); }
  if (input.folder === undefined) {
    const files = (input.files ?? []).map((file) => path.resolve(file));
    if (files.length === 0) { throw new SourceError("invalid", "Choose at least one file"); }
    if (files.length > datasetFiles) { throw new SourceError("too-large", `A dataset holds at most ${datasetFiles} files`); }
    return { picked: files.map((file) => ({ file, relative: path.basename(file) })), notices: [] };
  }
  const folder = path.resolve(input.folder);
  if (!await isDirectory(folder)) { throw new SourceError("invalid", `${folder} is not a folder`); }
  await refuseLibraryFolder(env, folder);
  const { files, skipped, truncated } = await walkFiles(folder, { skip: (name) => name.startsWith("."), maxFiles: datasetFiles, signal: input.signal });
  if (truncated) { throw new SourceError("too-large", `The folder holds more than ${datasetFiles} files`); }
  if (files.length === 0) { throw new SourceError("invalid", "The folder holds no files"); }
  const notices = skipped.length ? [`Left out ${skipped.length} hidden or linked entries: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? ", …" : ""}`] : [];
  return { picked: files.map((relative) => ({ file: path.join(folder, ...relative.split("/")), relative })), notices };
}

/** Builds the manifest, copying the small files to `staging` under their manifest path. */
async function stageFiles(env: SourcesEnv, input: AddDatasetInput, picked: Picked[], staging: string): Promise<{ manifest: DatasetFile[]; elsewhere: Map<string, string> }> {
  const { storedFileBytes } = limitsOf(env);
  const taken = new Set<string>();
  const manifest: DatasetFile[] = [];
  const elsewhere = new Map<string, string>();
  for (const { file, relative } of picked) {
    throwIfAborted(input.signal);
    const stat = await fs.stat(file);
    if (!stat.isFile()) { throw new SourceError("invalid", `${file} is not a file`); }
    const target = claimPath(relative, taken);
    const stored = stat.size <= storedFileBytes;
    const { bytes, sha256 } = await hashFile(file, input.signal, stored ? path.join(staging, ...target.split("/")) : undefined);
    const columns = await readColumns(file);
    manifest.push({ path: target, bytes, sha256, ...(columns ? { columns } : {}), stored });
    if (!stored) { elsewhere.set(target, file); }
  }
  return { manifest, elsewhere };
}

/** Adds the dataset; where the files that were too large to copy are is kept on this computer only. */
export function addDataset(env: SourcesEnv, input: AddDatasetInput): Promise<AddSourceOutcome> {
  return runAdd(env, "dataset", async () => {
    const title = input.title.trim();
    if (!title) { throw new SourceError("invalid", "The dataset needs a title"); }
    const { picked, notices } = await pickFiles(env, input);
    // The library's own scratch folder, so the finished files move into place with one rename.
    const staging = path.join(createLibraryLayout(env.libraryRoot, path.join).tmpDir(), `dataset-${randomUUID()}`);
    try {
      const { manifest, elsewhere } = await stageFiles(env, input, picked, staging);
      const source = parseSourceDetails("dataset", { files: manifest, ...(input.origin ? { origin: input.origin } : {}) });
      if (!source) { throw new SourceError("invalid", "The address of the dataset is not a web address"); }
      // Without a title, so that only the same files are a duplicate.
      const existingId = env.deps.findPaper({ kind: "dataset", source, title: "" });
      if (existingId) { return { status: "duplicate", existingId }; }
      const record = await createItem(env, input, {
        kind: "dataset", source, sourceName: title,
        fields: { title, ...(input.authors?.length ? { authors: input.authors } : {}), ...(input.year ? { year: input.year } : {}) },
      });
      try {
        if (manifest.some((file) => file.stored)) { await fs.rename(path.join(staging, DATASET_FOLDER), path.join(record.path, DATASET_FOLDER)); }
        if (elsewhere.size > 0) { await saveDatasetLocations(env, record.id, elsewhere); }
      } catch (error) {
        // The manifest would promise files the folder does not hold.
        await env.ctx.fs.removeTree(record.path);
        throw error;
      }
      if (elsewhere.size > 0) { notices.push(`${elsewhere.size} large files were recorded but not copied into the library`); }
      return { status: "added", record, notices };
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  });
}

// ---- checking ----

async function checkFile(location: string, file: DatasetFile, signal: AbortSignal | undefined): Promise<DatasetFileStatus> {
  const stat = await fs.stat(location).catch(() => undefined);
  if (!stat?.isFile()) { return "missing"; }
  if (stat.size !== file.bytes) { return "changed"; }
  return (await hashFile(location, signal)).sha256 === file.sha256 ? "ok" : "changed";
}

/**
 * Compares each file with the manifest. An unstored file this computer has no location for counts as missing.
 * @returns one check per manifest file, in its order; none for an item without a manifest
 * @throws when aborted or when a file cannot be read
 */
export async function verifyDataset(env: SourcesEnv, item: Pick<PaperRecord, "id" | "path" | "source">, options: { signal?: AbortSignal } = {}): Promise<DatasetFileCheck[]> {
  const source = parseSourceDetails("dataset", item.source);
  if (source?.kind !== "dataset") { return []; }
  const elsewhere = await readDatasetLocations(env, item.id);
  const checks: DatasetFileCheck[] = [];
  for (const file of source.files) {
    const inside = file.stored ? await findFileInside(item.path, file.path) : undefined;
    const location = file.stored ? (inside === "outside" ? undefined : inside) : elsewhere.get(file.path);
    const expected = file.stored ? path.join(item.path, ...file.path.split("/")) : location;
    checks.push({
      path: file.path, status: location === undefined ? "missing" : await checkFile(location, file, options.signal), ...(expected ? { location: expected } : {}),
    });
  }
  return checks;
}
