/** Reads a Zotero data directory (zotero.sqlite) into a MigrationLibrary through a read-only temp copy; the original is never opened. */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { baseNameOf, isPdfAttachment } from "../apply/paperInput.js";
import { buildMigrationFields, deriveArxiv } from "../itemBuild.js";
import type { MigrationAnnotation, MigrationAttachment, MigrationCollection, MigrationFields, MigrationItem, MigrationLibrary, MigrationProblem } from "../model.js";
import { ZOTERO_ANNOTATION_KINDS, ZOTERO_FIELD_SOURCES, deriveZoteroEntryType, deriveZoteroYear, readZoteroExtra } from "../zotero/zoteroTypes.js";
import * as queries from "./zoteroQueries.js";
import type { AnnotationRow, AttachmentRow, CreatorRow } from "./zoteroQueries.js";

const LOCKED_MESSAGE = "Zotero is open and holds its database. Quit Zotero and try again.";
const NEEDS_NEWER_VSCODE = "Reading the Zotero database needs a newer VS Code. In Zotero, use File › Export Library… › Zotero RDF with Export Files, then import that folder.";
const OLDEST_SCHEMA = 121;

/** Thrown when Zotero holds the database, so it cannot be copied or read. */
export class ZoteroLockedError extends Error {
  constructor(message: string = LOCKED_MESSAGE) {
    super(message);
    this.name = "ZoteroLockedError";
  }
}

type ZoteroConnection = Pick<DatabaseSync, "prepare" | "close">;
type OpenDatabase = (file: string) => ZoteroConnection;

/** @returns a function that opens a database read-only; node:sqlite loads on first use because older hosts lack it. */
async function loadSqlite(): Promise<OpenDatabase> {
  try {
    const { DatabaseSync: Database } = await import("node:sqlite");
    return (file) => new Database(file, { readOnly: true });
  } catch {
    throw new Error(NEEDS_NEWER_VSCODE);
  }
}

function isLockFailure(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "EBUSY" || code === "EPERM" || /database is locked|SQLITE_BUSY/i.test(error instanceof Error ? error.message : String(error));
}

/** Copies the database with its write-ahead log and shared memory files, when present, into `into`. */
async function copyDatabase(source: string, into: string): Promise<string> {
  const copy = path.join(into, "zotero.sqlite");
  await fs.copyFile(source, copy);
  for (const suffix of ["-wal", "-shm"]) {
    await fs.copyFile(source + suffix, copy + suffix).catch((error: unknown) => {
      if ((error as { code?: unknown }).code !== "ENOENT") { throw error; }
    });
  }
  return copy;
}

/** @returns the string value of a Firefox-style `user_pref("name", "value")` line, if any. */
function readPref(prefs: string, name: string): string | undefined {
  const escaped = name.replace(/\./g, "\\.");
  const found = new RegExp(`user_pref\\("${escaped}",\\s*("(?:[^"\\\\]|\\\\.)*")\\)`).exec(prefs);
  if (!found?.[1]) { return undefined; }
  try { return JSON.parse(found[1]) as string; } catch { return undefined; }
}

/** @returns the folders that hold Zotero profiles on this system. */
function profileRoots(): string[] {
  const home = os.homedir();
  if (process.platform === "darwin") { return [path.join(home, "Library", "Application Support", "Zotero", "Profiles")]; }
  if (process.platform === "win32") { return [path.join(process.env["APPDATA"] ?? path.join(home, "AppData", "Roaming"), "Zotero", "Zotero", "Profiles")]; }
  return [path.join(home, ".zotero", "zotero")];
}

/** @returns the prefs.js texts to look at for `dataDir`: one inside it, and those of Zotero profiles whose data folder it is. */
async function readPrefsFiles(dataDir: string): Promise<string[]> {
  const texts: string[] = [];
  const own = await fs.readFile(path.join(dataDir, "prefs.js"), "utf8").catch(() => undefined);
  if (own !== undefined) { texts.push(own); }
  for (const root of profileRoots()) {
    for (const profile of await fs.readdir(root).catch(() => [])) {
      const text = await fs.readFile(path.join(root, profile, "prefs.js"), "utf8").catch(() => undefined);
      const profileData = text === undefined ? undefined : readPref(text, "extensions.zotero.dataDir") ?? path.join(os.homedir(), "Zotero");
      if (text !== undefined && profileData !== undefined && path.resolve(profileData) === path.resolve(dataDir)) { texts.push(text); }
    }
  }
  return texts;
}

/** @returns the base folder of Zotero's linked attachments (`attachments:` paths), when a profile of this data folder sets one. */
async function findBaseAttachmentPath(dataDir: string): Promise<string | undefined> {
  for (const text of await readPrefsFiles(dataDir)) {
    const base = readPref(text, "extensions.zotero.baseAttachmentPath");
    if (base) { return base; }
  }
  return undefined;
}

function groupBy<Row>(rows: readonly Row[], keyOf: (row: Row) => number): Map<number, Row[]> {
  const groups = new Map<number, Row[]>();
  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

function buildCollectionTree(rows: readonly queries.CollectionRow[]): MigrationCollection[] {
  const nodes = new Map<string, MigrationCollection>(rows.map((row) => [row.key, { key: row.key, name: row.name, children: [] }]));
  const roots: MigrationCollection[] = [];
  for (const row of rows) {
    const node = nodes.get(row.key);
    const parent = row.parentKey === null ? undefined : nodes.get(row.parentKey);
    if (node) { (parent?.children ?? roots).push(node); }
  }
  return roots;
}

function creatorName(row: CreatorRow): string {
  return row.fieldMode === 1 ? (row.lastName ?? "") : `${row.firstName ?? ""} ${row.lastName ?? ""}`.trim();
}

function namesOf(creators: readonly CreatorRow[], creatorType: string): string[] {
  return creators.filter((row) => row.creatorType === creatorType).map(creatorName).filter((name) => name !== "");
}

function buildFields(key: string, values: ReadonlyMap<string, string>, creators: readonly CreatorRow[]): MigrationFields {
  const pick = (names: readonly string[] | undefined): string | undefined => names?.map((name) => values.get(name)).find((value) => value !== undefined && value !== "");
  const optional: Partial<Record<keyof MigrationFields, string | number | undefined>> = { year: deriveZoteroYear(values.get("date")) };
  for (const [target, names] of Object.entries(ZOTERO_FIELD_SOURCES)) { optional[target as keyof MigrationFields] = pick(names); }
  optional.arxiv = readZoteroExtra(values.get("extra"), "arXiv") ?? deriveArxiv(optional.url === undefined ? [] : [String(optional.url)], optional.doi === undefined ? undefined : String(optional.doi));
  return buildMigrationFields({ title: values.get("title") || key, authors: namesOf(creators, "author") }, namesOf(creators, "editor"), optional);
}

/** @returns the path of an attachment relative to the data folder, absolute, or undefined with a problem recorded when it cannot be placed. */
function resolveAttachmentPath(row: AttachmentRow, baseAttachmentPath: string | undefined, problems: MigrationProblem[], itemKey: string): string | undefined {
  const stored = row.path ?? "";
  if (row.linkMode === 2 && stored.startsWith("attachments:")) {
    const relative = stored.slice("attachments:".length);
    if (baseAttachmentPath === undefined) { problems.push({ itemKey, message: `Linked file base folder unknown: ${relative}` }); return undefined; }
    return path.join(baseAttachmentPath, ...relative.split("/"));
  }
  if (row.linkMode === 2) { return stored === "" ? undefined : stored; }
  if (stored.startsWith("storage:")) { return `storage/${row.key}/${stored.slice("storage:".length)}`; }
  return undefined;
}

function buildAttachments(rows: readonly AttachmentRow[], titles: ReadonlyMap<number, ReadonlyMap<string, string>>, baseAttachmentPath: string | undefined, problems: MigrationProblem[], itemKey: string): Array<{ itemID: number; attachment: MigrationAttachment }> {
  const built: Array<{ itemID: number; attachment: MigrationAttachment }> = [];
  for (const row of rows) {
    if (row.linkMode > 2) { continue; }
    const sourcePath = resolveAttachmentPath(row, baseAttachmentPath, problems, itemKey);
    if (sourcePath === undefined) { continue; }
    built.push({ itemID: row.itemID, attachment: { sourcePath, mime: row.contentType ?? "application/octet-stream", title: titles.get(row.itemID)?.get("title") || baseNameOf(sourcePath) } });
  }
  return built;
}

/** @returns the annotation a row stands for, or undefined when its position is not the JSON Zotero writes. */
function buildAnnotation(row: AnnotationRow, attachmentPath: string): MigrationAnnotation | undefined {
  const kind = ZOTERO_ANNOTATION_KINDS.get(row.type);
  let position: { pageIndex?: unknown; rects?: unknown };
  try { position = JSON.parse(row.position) as typeof position; } catch { return undefined; }
  if (kind === undefined || typeof position.pageIndex !== "number") { return undefined; }
  return {
    id: row.key, kind, attachmentPath, pageIndex: position.pageIndex,
    rects: Array.isArray(position.rects) ? (position.rects as MigrationAnnotation["rects"]) : [],
    ...(row.text ? { text: row.text } : {}), ...(row.comment ? { comment: row.comment } : {}), ...(row.color ? { color: row.color } : {}),
    created: row.dateAdded, modified: row.dateModified,
  };
}

/** Reads every item of the personal library from an open connection to the copy. */
function readLibrary(db: ZoteroConnection, dataDir: string, baseAttachmentPath: string | undefined): MigrationLibrary {
  const version = queries.readSchemaVersion(db);
  if (version === undefined || version < OLDEST_SCHEMA) { throw new Error(`This Zotero database is too old (schema ${version ?? "unknown"}); open it once in Zotero 6 or 7.`); }

  const problems: MigrationProblem[] = [];
  const values = new Map<number, Map<string, string>>();
  for (const row of queries.readFields(db)) { values.set(row.itemID, (values.get(row.itemID) ?? new Map()).set(row.fieldName, row.value)); }
  const creators = groupBy(queries.readCreators(db), (row) => row.itemID);
  const tags = groupBy(queries.readTags(db), (row) => row.itemID);
  const collectionKeys = groupBy(queries.readCollectionItems(db), (row) => row.itemID);
  const notes = groupBy(queries.readChildNotes(db), (row) => row.parentItemID);
  const attachments = groupBy(queries.readAttachments(db), (row) => row.parentItemID);
  const annotations = groupBy(queries.readAnnotations(db), (row) => row.parentItemID);

  const items = queries.readTopItems(db).map((row): MigrationItem => {
    const itemValues = values.get(row.itemID) ?? new Map<string, string>();
    const itemTags = tags.get(row.itemID) ?? [];
    const built = buildAttachments(attachments.get(row.itemID) ?? [], values, baseAttachmentPath, problems, row.key);
    const citeKey = readZoteroExtra(itemValues.get("extra"), "Citation Key");
    return {
      key: row.key,
      entryType: deriveZoteroEntryType(row.typeName),
      fields: buildFields(row.key, itemValues, creators.get(row.itemID) ?? []),
      ...(citeKey === undefined ? {} : { citeKey }),
      tags: itemTags.filter((tag) => tag.type === 0).map((tag) => tag.name),
      keywords: itemTags.filter((tag) => tag.type === 1).map((tag) => tag.name),
      collectionKeys: (collectionKeys.get(row.itemID) ?? []).map((entry) => entry.collectionKey),
      notes: (notes.get(row.itemID) ?? []).map((note) => ({ format: "html", text: note.note, created: note.dateAdded })),
      attachments: built.map((entry) => entry.attachment),
      annotations: built.filter((entry) => isPdfAttachment(entry.attachment)).flatMap((entry) => (annotations.get(entry.itemID) ?? []).flatMap((annotation) => buildAnnotation(annotation, entry.attachment.sourcePath) ?? [])),
      dateAdded: row.dateAdded,
    };
  });

  const standalone = queries.countStandaloneNotes(db);
  if (standalone > 0) { problems.push({ message: `${standalone} standalone notes not imported` }); }
  return { source: { kind: "zotero", name: path.basename(dataDir) }, collections: buildCollectionTree(queries.readCollections(db)), items, problems };
}

/**
 * Reads the personal library of the Zotero data folder `dataDir` through a copy of zotero.sqlite in a fresh temp folder (under `options.tempDir`, or the system's), which is removed afterwards.
 * Attachment paths come out as `storage/<key>/<file>` relative to `dataDir`, or absolute for linked files.
 * @throws ZoteroLockedError when Zotero holds the database; Error when zotero.sqlite is missing, older than schema 121, or node:sqlite is not available.
 */
export async function readZoteroDatabase(dataDir: string, options: { tempDir?: string | undefined } = {}): Promise<MigrationLibrary> {
  const original = path.join(dataDir, "zotero.sqlite");
  if (!(await fs.stat(original).catch(() => undefined))?.isFile()) { throw new Error(`No zotero.sqlite in ${dataDir}`); }
  const open = await loadSqlite();
  const parent = options.tempDir ?? os.tmpdir();
  await fs.mkdir(parent, { recursive: true });
  const work = await fs.mkdtemp(path.join(parent, "labshelf-zotero-"));
  try {
    const copy = await copyDatabase(original, work);
    const db = open(copy);
    try {
      return readLibrary(db, dataDir, await findBaseAttachmentPath(dataDir));
    } finally {
      db.close();
    }
  } catch (error) {
    throw isLockFailure(error) ? new ZoteroLockedError() : error;
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}
