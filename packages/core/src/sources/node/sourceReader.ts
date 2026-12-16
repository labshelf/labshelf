/** Reads the library for the source tools: its items, the text of their PDFs, their stored files and the files of a repo's checkout. */
import { promises as fs } from "node:fs";
import { isBinaryContent } from "../../encoding/index.js";
import { findFileInside, isDirectory } from "../../files/node/index.js";
import { extractPageTexts, type PageText, type PdfOpener } from "../../import/pdf/index.js";
import { parseGlossaryFile, type GlossaryTerm } from "../../glossary/index.js";
import { PAPER_GLOSSARY_FILE, PDF_FILE } from "../../library/layout.js";
import { ToolRefusal } from "../../mcp/index.js";
import type { PaperRecord } from "../../model/index.js";
import type { ILogger } from "../../ports/index.js";
import type { DatasetSource, RepoSource } from "../details.js";
import { parseSourceDetails } from "../details.js";
import { describeSourceError } from "../errorCode.js";
import { deriveSourceKind } from "../kind.js";
import { deriveSnapshotDir } from "./deviceFiles.js";
import { limitsOf, type SourceReadEnv } from "./env.js";
import type { RepoActions, SourceUnavailable } from "./repos.js";
import type { SnapshotListing, SnapshotReaders } from "./snapshotFiles.js";

export interface SourceToolsDeps {
  env: SourceReadEnv;
  /** The library's items as they are on disk now. */
  records(): Promise<readonly PaperRecord[]>;
  pdf: PdfOpener;
  logger: ILogger;
}

/** The checkout functions the tools use, over the host's transport. */
export type SnapshotPort = Pick<RepoActions, "ensureSnapshot"> & SnapshotReaders;

export interface PdfText { pageCount: number; /** Pages without text are absent. */ pages: ReadonlyMap<number, string>; list: PageText[] }

export interface SourceFileText {
  path: string;
  text: string;
  /** Only the start of the file was read, up to its last whole line. */
  partial?: true;
}

const MIB = 1024 * 1024;
const STORED_TEXT_BYTES = 20 * MIB;
const CACHED_PDFS = 4;
const WEB_FILES = ["page.md", "page.txt"];
const TRANSCRIPT_FILES = [".md", ".txt", ".json", ".jsonl"].map((extension) => `transcript${extension}`);

type Ready<T> = Exclude<T, SourceUnavailable>;

export class SourceReader {
  private readonly pdfs = new Map<string, PdfText>();

  readonly env: SourceReadEnv;

  constructor(private readonly deps: SourceToolsDeps, private readonly snapshots: SnapshotPort) {
    // SECURITY: an agent asks for these downloads, and a synced or shared record names the host.
    this.env = { ...deps.env, privateOrigins: "refuse" };
  }

  /** The items the tools may show; those in the Trash are left out. */
  async records(): Promise<readonly PaperRecord[]> { return (await this.deps.records()).filter((record) => !record.trashedAt); }

  /** Finds an item by its id, else by its cite key. */
  async requireItem(id: string): Promise<PaperRecord> {
    const all = await this.deps.records();
    const find = (records: readonly PaperRecord[]): PaperRecord | undefined => records.find((record) => record.id === id) ?? records.find((record) => record.citeKey === id);
    const found = find(all.filter((record) => !record.trashedAt));
    if (!found && find(all)) { throw new ToolRefusal(`The source ${JSON.stringify(id.slice(0, 200))} is in the Trash. The user can restore it in LabShelf.`); }
    if (!found) { throw new ToolRefusal(`The library has no source with the id ${JSON.stringify(id.slice(0, 200))}. Call sources_search to find its id.`); }
    return found;
  }

  /** Reads one of the item's own files. @returns undefined when it is absent or a link out of the item's folder */
  async itemFile(record: PaperRecord, name: string): Promise<string | undefined> {
    const file = await findFileInside(record.path, name);
    return file === undefined || file === "outside" ? undefined : fs.readFile(file, "utf8");
  }

  /** The terms of the item's glossary, without those the user hid. */
  async glossaryTerms(record: PaperRecord): Promise<GlossaryTerm[]> {
    return parseGlossaryFile(await this.itemFile(record, PAPER_GLOSSARY_FILE)).glossary.terms.filter((term) => !term.hidden);
  }

  // ---- PDFs ----

  /** @returns undefined for an item without a PDF in its folder */
  async pdfText(record: PaperRecord): Promise<PdfText | undefined> {
    const file = await findFileInside(record.path, PDF_FILE);
    if (file === undefined || file === "outside") { return undefined; }
    const { size, mtimeMs } = await fs.stat(file);
    const key = `${file}\n${size}\n${mtimeMs}`;
    const known = this.pdfs.get(key);
    if (known) { return known; }
    const read = await this.extractPdf(new Uint8Array(await fs.readFile(file)));
    if (this.pdfs.size >= CACHED_PDFS) { this.pdfs.delete(this.pdfs.keys().next().value!); }
    this.pdfs.set(key, read);
    return read;
  }

  private async extractPdf(bytes: Uint8Array): Promise<PdfText> {
    const document = await this.deps.pdf.open(bytes);
    try {
      const list = await extractPageTexts(document, document.numPages, this.deps.logger);
      return { pageCount: document.numPages, pages: new Map(list.map(({ page, text }) => [page, text])), list };
    } finally {
      await document.destroy();
    }
  }

  // ---- text files ----

  /** Reads a text file of the item; `path` may be absent for a kind that has a single text. */
  async fileText(record: PaperRecord, path: string | undefined, options: { fetch: boolean }): Promise<SourceFileText> {
    const kind = deriveSourceKind(record);
    if (kind === "repo") {
      if (path === undefined) { throw new ToolRefusal("A repository needs a path before the lines, for example src/main.py#L1-L40. Call sources_outline for its files."); }
      return this.repoFile(record, path, options);
    }
    if (kind === "dataset") { return this.datasetFile(record, path); }
    const names = kind === "web" ? WEB_FILES : kind === "transcript" ? TRANSCRIPT_FILES : [];
    if (names.length === 0) { throw new ToolRefusal(`${record.id} is a ${kind}: its text is read by page, for example p1.`); }
    for (const name of names.filter((known) => path === undefined || path === known)) {
      const file = await findFileInside(record.path, name);
      if (file !== undefined && file !== "outside") { return { path: name, ...await readStart(file, STORED_TEXT_BYTES) }; }
    }
    throw new ToolRefusal(path === undefined ? `The stored text of ${record.id} is not on this computer.` : `${record.id} has no text file ${path}. Leave the path out and give only the lines, for example L1-L40.`);
  }

  private async datasetFile(record: PaperRecord, path: string | undefined): Promise<SourceFileText> {
    const { files } = this.datasetSource(record);
    const entry = files.find((file) => file.path === path) ?? files.find((file) => file.path === `data/${path}`);
    if (!entry) { throw new ToolRefusal(`${record.id} has no file ${path ?? "without a path"}. Call sources_outline for its files.`); }
    if (!entry.stored) { throw new ToolRefusal(`${entry.path} is only recorded in the library, not copied into it, and these tools do not read files outside the library.`); }
    const file = await findFileInside(record.path, entry.path);
    if (file === "outside") { throw new ToolRefusal(`${entry.path} leads out of the library, so it is not read.`); }
    if (file === undefined) { throw new ToolRefusal(`${entry.path} is missing from the item's folder on this computer. It may not be synced yet.`); }
    return { path: entry.path, ...await readStart(file, limitsOf(this.env).readBytes) };
  }

  datasetSource(record: PaperRecord): DatasetSource {
    const source = parseSourceDetails("dataset", record.source);
    if (source?.kind !== "dataset") { throw new ToolRefusal(`${record.id} has no list of files in its metadata.`); }
    return source;
  }

  // ---- repos ----

  repoSource(record: PaperRecord): RepoSource {
    const source = parseSourceDetails("repo", record.source);
    if (source?.kind !== "repo") { throw new ToolRefusal(`${record.id} has no repository and commit in its metadata.`); }
    return source;
  }

  // SECURITY: the readers fetch a missing checkout by themselves, so every read first asks whether it is here.
  async requireSnapshot(record: PaperRecord, { fetch }: { fetch: boolean }): Promise<void> {
    const { origin, commit } = this.repoSource(record);
    if (fetch) { readyOrRefuse(await this.snapshots.ensureSnapshot(this.env, record)); return; }
    if (!await isDirectory(deriveSnapshotDir(this.env, origin, commit))) {
      throw new ToolRefusal(`The files of ${record.id} at commit ${commit.slice(0, 12)} are not on this computer. Call again with fetch: true to download that commit from ${origin}.`, { missingSnapshot: true });
    }
  }

  async repoFiles(record: PaperRecord, options: { fetch: boolean }): Promise<Ready<SnapshotListing>> {
    await this.requireSnapshot(record, options);
    return readyOrRefuse(await this.snapshots.listSnapshotFiles(this.env, record));
  }

  async repoFile(record: PaperRecord, path: string, options: { fetch: boolean }): Promise<SourceFileText> {
    await this.requireSnapshot(record, options);
    const read = readyOrRefuse(await this.snapshots.readSnapshotFile(this.env, record, path));
    switch (read.status) {
      case "text": return { path, text: read.text };
      case "missing": throw new ToolRefusal(`${record.id} has no file ${path} at this commit. Call sources_outline for its files.`);
      case "ambiguous": throw new ToolRefusal(`${path}: ${read.message}. Do not quote it from memory.`);
      case "refused": throw new ToolRefusal(`${read.message}. Give a path as sources_outline lists it.`);
      case "binary": throw new ToolRefusal(`${path} is not text (${read.bytes} bytes), so it cannot be read or quoted.`);
      case "too-large": throw new ToolRefusal(`${path} has ${read.bytes} bytes, over the ${limitsOf(this.env).readBytes} these tools read of a repository file.`);
    }
  }
}

function readyOrRefuse<T extends { status: string }>(result: T): Exclude<T, SourceUnavailable> {
  if (result.status === "unavailable") {
    const { reason, message } = result as unknown as SourceUnavailable;
    throw new ToolRefusal(describeSourceError(reason, message), { reason });
  }
  return result as Exclude<T, SourceUnavailable>;
}

/** Reads at most `limit` bytes of a text file; a longer one is cut after its last whole line there. */
async function readStart(file: string, limit: number): Promise<{ text: string; partial?: true }> {
  const handle = await fs.open(file, "r");
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, limit));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const bytes = buffer.subarray(0, bytesRead);
    if (isBinaryContent(bytes)) { throw new ToolRefusal(`This file is not text (${size} bytes), so it cannot be read or quoted.`); }
    if (size <= limit) { return { text: new TextDecoder().decode(bytes) }; }
    const lineEnd = bytes.lastIndexOf(0x0a);
    return { text: new TextDecoder().decode(bytes.subarray(0, lineEnd < 0 ? bytes.length : lineEnd + 1)), partial: true };
  } finally {
    await handle.close();
  }
}
