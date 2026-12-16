/** sources_outline: what a source holds and where, without its text. */
// CONTRACT: documents/contracts/sources-mcp.md#sources_outline
import { detectSections } from "../../ai/index.js";
import { isRecord, isString } from "../../guards/index.js";
import { parseJsonObject } from "../../json/index.js";
import { ToolRefusal } from "../../mcp/index.js";
import type { PaperRecord } from "../../model/index.js";
import { outlineSymbols } from "../anchors/index.js";
import { splitLines } from "../anchors/textLines.js";
import { deriveSourceKind } from "../kind.js";
import { checkSourcePath, formatPages } from "./sourceLocator.js";
import { readNotes } from "./sourceNotes.js";
import type { SourceReader } from "./sourceReader.js";
import { UNTRUSTED_NOTICE, clip, takePage } from "./toolPages.js";

export interface OutlineRequest { record: PaperRecord; path?: string | undefined; cursor?: string | undefined; fetch: boolean }

type Fields = Record<string, unknown>;

const LIST_LIMIT = 200;
const DATASET_LIMIT = 100;
const COLUMN_LIMIT = 40;
const NAME_CHARS = 200;
const UNPROVED_NOTE = "unproved marks a declaration whose own text holds sorry, or an axiom. What it depends on is not checked.";

const lineRange = ({ start, end }: { start: number; end: number }): string => `L${start}-L${end}`;

// ---- repos ----

interface FolderEntry { name: string; type: "folder" | "file"; files?: number; bytes?: number }

/** What stands directly in `folder` ("" for the root), folders first. */
function listFolder(files: readonly { path: string; bytes: number }[], folder: string): FolderEntry[] {
  const prefix = folder === "" ? "" : `${folder}/`;
  const folders = new Map<string, number>();
  const direct: FolderEntry[] = [];
  for (const { path, bytes } of files) {
    if (!path.startsWith(prefix)) { continue; }
    const [name, ...below] = path.slice(prefix.length).split("/");
    if (below.length > 0) { folders.set(name!, (folders.get(name!) ?? 0) + 1); } else { direct.push({ name: name!, type: "file", bytes }); }
  }
  return [...[...folders].map(([name, count]): FolderEntry => ({ name, type: "folder", files: count })), ...direct];
}

async function readmeHeading(reader: SourceReader, record: PaperRecord, files: readonly { path: string }[]): Promise<Fields> {
  const readme = files.find(({ path }) => /^readme(?:\.[^/]*)?$/i.test(path))?.path;
  if (readme === undefined) { return {}; }
  try {
    const { text } = await reader.repoFile(record, readme, { fetch: false });
    const heading = outlineSymbols(readme, text)[0]?.name ?? splitLines(text).find((line) => line.trim() !== "")?.trim();
    return { readme: { path: readme, ...(heading ? { heading: clip(heading, NAME_CHARS) } : {}) } };
  } catch (error) {
    // A README too large or not text leaves only its path.
    if (error instanceof ToolRefusal) { return { readme: { path: readme } }; }
    throw error;
  }
}

async function outlineFile(reader: SourceReader, record: PaperRecord, path: string, cursor: string | undefined): Promise<Fields> {
  const { text } = await reader.repoFile(record, path, { fetch: false });
  const symbols = outlineSymbols(path, text).map(({ name, kind, lines, level, unproved }) => ({
    name: clip(name, NAME_CHARS), kind, lines: lineRange(lines), ...(level ? { level } : {}), ...(unproved ? { unproved } : {}),
  }));
  const { items, total, nextCursor } = takePage(symbols, cursor, LIST_LIMIT);
  const unproved = symbols.filter((symbol) => symbol.unproved).length;
  return {
    path, totalLines: splitLines(text).length, symbols: items, totalSymbols: total, ...(nextCursor ? { nextCursor } : {}),
    ...(/\.lean$/i.test(path) ? { unprovedCount: unproved, note: UNPROVED_NOTE } : {}),
    ...(total === 0 ? { note: "No declarations or headings were recognised in this file. Read it with sources_read." } : {}),
  };
}

const UNREADABLE_NOTE = "The commit has these files, but this computer cannot keep their names apart (upper and lower case, or accents), so they cannot be read or quoted here.";

async function outlineRepo(reader: SourceReader, { record, path = "", cursor, fetch }: OutlineRequest): Promise<Fields> {
  const { origin, commit, tag, ref, license, toolchain } = reader.repoSource(record);
  const folder = path.replace(/^\.?\/+|\/+$/g, "").replace(/^\.$/, "");
  if (folder !== "") { checkSourcePath(folder); }
  const { files, truncated, ambiguous = [] } = await reader.repoFiles(record, { fetch });
  const identity = { origin, commit, ...(tag ? { tag } : {}), ...(ref ? { ref } : {}), ...(license ? { license } : {}), ...(toolchain ? { toolchain } : {}) };
  // An ambiguous file is refused with its reason when it is read.
  if (ambiguous.includes(folder) || files.some((file) => file.path === folder)) { return { ...identity, ...await outlineFile(reader, record, folder, cursor) }; }
  const entries = listFolder(files, folder);
  const unreadable = ambiguous.filter((file) => folder === "" || file.startsWith(`${folder}/`));
  if (entries.length === 0 && unreadable.length === 0) { throw new ToolRefusal(folder === "" ? "The repository has no files at this commit." : `${record.id} has no file or folder ${folder} at this commit. Leave out path to see the top folder.`); }
  const { items, total, nextCursor } = takePage(entries, cursor, LIST_LIMIT);
  return {
    ...identity, ...(folder === "" ? await readmeHeading(reader, record, files) : {}), folder: folder === "" ? "." : folder,
    entries: items, totalEntries: total, ...(unreadable.length ? { unreadable: { total: unreadable.length, files: unreadable.slice(0, LIST_LIMIT), note: UNREADABLE_NOTE } } : {}), ...(nextCursor ? { nextCursor } : {}), ...(truncated ? { note: "The repository has more files than are listed." } : {}),
  };
}

// ---- datasets ----

function outlineDataset(reader: SourceReader, { record, path, cursor }: OutlineRequest): Fields {
  const { files, origin } = reader.datasetSource(record);
  const chosen = path === undefined ? files : files.filter((file) => file.path === path || file.path.startsWith(`${path.replace(/\/+$/, "")}/`));
  if (chosen.length === 0) { throw new ToolRefusal(`${record.id} has no file or folder ${path ?? ""}. Leave out path to see every file.`); }
  const { items, total, nextCursor } = takePage(chosen, cursor, DATASET_LIMIT);
  return {
    ...(origin ? { origin } : {}), totalFiles: total, totalBytes: chosen.reduce((sum, file) => sum + file.bytes, 0), ...(nextCursor ? { nextCursor } : {}),
    files: items.map(({ path: name, bytes, columns, stored }) => ({
      path: name, bytes, readable: stored, ...(columns ? { columnCount: columns.length, columns: columns.slice(0, COLUMN_LIMIT).map((column) => clip(column, 80)) } : {}),
    })),
    ...(items.some((file) => !file.stored) ? { note: "A file with readable false is only recorded: its bytes are outside the library, where these tools do not read." } : {}),
  };
}

// ---- web pages and transcripts ----

const SPEAKER = /^\W{0,4}(user|human|assistant|ai|system|chatgpt|claude|gemini|codex|copilot)\W{0,4}:/i;

/** Who speaks in one line of a session log. */
function roleOf(line: string): string | undefined {
  const entry = parseJsonObject(line);
  const holder = [entry?.["message"], entry?.["payload"], entry].find((value) => isRecord(value) && isString(value["role"]));
  return isRecord(holder) ? clip(String(holder["role"]), 40) : undefined;
}

interface MessageRange { role: string; lines: string }

function listMessages(path: string, lines: readonly string[]): MessageRange[] {
  if (/\.jsonl$/.test(path)) {
    return lines.flatMap((line, index) => { const role = roleOf(line); return role ? [{ role, lines: lineRange({ start: index + 1, end: index + 1 }) }] : []; });
  }
  const starts = lines.flatMap((line, index) => { const role = SPEAKER.exec(line)?.[1]; return role ? [{ role: role.toLowerCase(), start: index + 1 }] : []; });
  return starts.map(({ role, start }, index) => ({ role, lines: lineRange({ start, end: (starts[index + 1]?.start ?? lines.length + 1) - 1 }) }));
}

async function outlineText(reader: SourceReader, { record, path, cursor }: OutlineRequest): Promise<Fields> {
  const file = await reader.fileText(record, path, { fetch: false });
  const lines = splitLines(file.text);
  const messages = deriveSourceKind(record) === "transcript" ? listMessages(file.path, lines) : [];
  const headings = messages.length > 0 ? [] : outlineSymbols(file.path, file.text).map(({ name, lines: range, level }) => ({ heading: clip(name, NAME_CHARS), level, lines: lineRange(range) }));
  const { items, total, nextCursor } = takePage<MessageRange | { heading: string }>(messages.length > 0 ? messages : headings, cursor, LIST_LIMIT);
  return {
    path: file.path, totalLines: lines.length, ...(messages.length > 0 ? { messages: items, totalMessages: total } : { headings: items, totalHeadings: total }),
    ...(nextCursor ? { nextCursor } : {}), ...(file.partial ? { note: "The file is larger than these tools read; only its start is listed." } : {}),
  };
}

// ---- papers, books and talks ----

async function outlinePdf(reader: SourceReader, { record, cursor }: OutlineRequest): Promise<Fields> {
  const pdf = await reader.pdfText(record);
  if (!pdf) { return { pages: 0, note: "No PDF of this item is on this computer, so it has no text to read." }; }
  if (pdf.list.length === 0) { return { pages: pdf.pageCount, note: "The PDF holds no text (it may be a scan), so it cannot be read or quoted." }; }
  const sections = detectSections(pdf.list).map(({ heading, page }) => ({ heading: clip(heading, NAME_CHARS), locator: formatPages(page, page) }));
  if (sections.length === 0) { return { pages: pdf.pageCount, note: "No sections were recognised. Read it by page, from p1." }; }
  const { items, total, nextCursor } = takePage(sections, cursor, LIST_LIMIT);
  return { pages: pdf.pageCount, sections: items, totalSections: total, sectionsFoundBy: "headings recognised in the PDF's text", ...(nextCursor ? { nextCursor } : {}) };
}

function outlineKind(reader: SourceReader, request: OutlineRequest): Promise<Fields> | Fields {
  switch (deriveSourceKind(request.record)) {
    case "repo": return outlineRepo(reader, request);
    case "dataset": return outlineDataset(reader, request);
    case "web": case "transcript": return outlineText(reader, request);
    default: return outlinePdf(reader, request);
  }
}

const GLOSSARY_LIMIT = 100;

/** The item's outline, with its glossary terms and the number of the user's notes. */
export async function outlineSource(reader: SourceReader, request: OutlineRequest): Promise<Fields> {
  const { record } = request;
  const outline = await outlineKind(reader, request);
  const terms = await reader.glossaryTerms(record);
  return {
    id: record.id, citeKey: record.citeKey, kind: deriveSourceKind(record), title: clip(record.title, 300), notice: UNTRUSTED_NOTICE, ...outline,
    glossary: { total: terms.length, terms: terms.slice(0, GLOSSARY_LIMIT).map(({ term, symbol }) => ({ term: clip(term, 120), ...(symbol ? { symbol: clip(symbol, 120) } : {}) })) },
    notes: (await readNotes(reader, record)).length,
  };
}
