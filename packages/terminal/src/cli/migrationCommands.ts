// `labshelf import-library` and `export-library`: bring a library from Zotero, Mendeley, Paperpile or a BibTeX/RIS/CSL export in, and write
// the library out as the zip those tools import. The TUI's :import-library and :export-library call the same steps.
import { promises as fs } from "node:fs";
import * as path from "node:path";

import {
  PaperSidecarStore, applyMigration, buildLibraryExport, convertZoteroAnnotations, countImportOutcomes, createZipSource,
  deriveImportCountSentences, detectMigrationInput, formatError, planMigration, readMigrationSource,
} from "@labshelf/core";
import type { DetectedInput, MigrationLibrary, MigrationPlan, MigrationResult, MigrationSource, MigrationSourceKind } from "@labshelf/core";
import { createFolderSource, createNodeSidecarPort, readZoteroDatabase as readRealZoteroDatabase, ZoteroLockedError } from "@labshelf/core/node";

import type { AppContext } from "../compositionRoot.js";
import { formatTruncated } from "../screen/index.js";
import { readStringFlag, type CliArgs } from "./args.js";
import { UsageError, type Output } from "./usage.js";

const TITLE_WIDTH = 60;
const FROM_KINDS = ["zotero", "mendeley", "paperpile", "bibtex", "ris", "csl"] as const;
type FromKind = typeof FROM_KINDS[number];

/** The extension-to-kind map for a single file; the detector in core picks by extension order instead. */
const FILE_KINDS: Record<string, "bibtex" | "ris" | "csl" | "rdf"> = { ".bib": "bibtex", ".ris": "ris", ".txt": "ris", ".json": "csl", ".rdf": "rdf" };

/** What is read and planned, ready to show or to apply. */
export interface PreparedImport { library: MigrationLibrary; source: MigrationSource; label: string; plan: MigrationPlan }

/** A source that cannot be imported, with the sentence that tells the person why; the commands print it and exit 1. */
export class ImportSourceError extends Error {}

type ReadZotero = typeof readRealZoteroDatabase;
type ImportDeps = { readZoteroDatabase?: ReadZotero | undefined; signal?: AbortSignal | undefined };

function readFromFlag(raw: string | undefined): FromKind | undefined {
  if (raw === undefined) { return undefined; }
  const kind = FROM_KINDS.find((known) => known === raw.toLowerCase());
  if (!kind) { throw new UsageError(`--from takes ${FROM_KINDS.join(", ")}, not "${raw}"`); }
  return kind;
}

/** @returns the library of a Zotero data folder, with the folder as its source */
async function readZotero(folder: string, deps: ImportDeps): Promise<{ library: MigrationLibrary; source: MigrationSource; label: string }> {
  try {
    const library = await (deps.readZoteroDatabase ?? readRealZoteroDatabase)(folder, {});
    return { library, source: createFolderSource(folder), label: "Zotero" };
  } catch (error) {
    if (error instanceof ZoteroLockedError) { throw new ImportSourceError(error.message); }
    throw error;
  }
}

/** The kind `--from` forces on an export file; the others only name the tool. */
function forcedReader(input: DetectedInput, from: FromKind | undefined): DetectedInput {
  if (input.kind === "none" || input.kind === "zotero-db") { return input; }
  return from === "bibtex" || from === "ris" || from === "csl" ? { kind: from, path: input.path } : input;
}

async function readExport(source: MigrationSource, input: DetectedInput, label: string, from: FromKind | undefined): Promise<{ library: MigrationLibrary; source: MigrationSource; label: string }> {
  if (input.kind === "none") { throw new ImportSourceError(`Nothing to import in ${label}.`); }
  const kind: MigrationSourceKind | undefined = from === "zotero" || from === "mendeley" || from === "paperpile" ? from : undefined;
  return { library: await readMigrationSource(source, forcedReader(input, from), kind ? { kind } : {}), source, label };
}

async function readPicked(picked: string, from: FromKind | undefined, deps: ImportDeps): Promise<{ library: MigrationLibrary; source: MigrationSource; label: string }> {
  const label = path.basename(picked);
  const extension = path.extname(picked).toLowerCase();
  const stat = await fs.stat(picked).catch(() => undefined);
  if (!stat) { throw new ImportSourceError(`${picked} does not exist.`); }
  if (!stat.isDirectory() && extension === ".zip") {
    const source = createZipSource(new Uint8Array(await fs.readFile(picked)), label);
    const input = await detectMigrationInput(source);
    if (input.kind === "zotero-db") { throw new ImportSourceError("A Zotero database inside a zip cannot be read. Unzip it and choose the folder."); }
    return readExport(source, input, label, from);
  }
  if (!stat.isDirectory()) {
    if (extension === ".sqlite") { return readZotero(path.dirname(picked), deps); }
    const kind = FILE_KINDS[extension];
    // The papers go into "From <file name>", not "From <the folder it sits in>".
    const source = { ...createFolderSource(path.dirname(picked)), name: path.basename(picked, path.extname(picked)) };
    return readExport(source, kind ? { kind, path: label } : { kind: "none" }, label, from);
  }
  const source = createFolderSource(picked);
  const input = await detectMigrationInput(source);
  if (input.kind === "zotero-db") { return readZotero(path.join(picked, path.dirname(input.path)), deps); }
  return readExport(source, input, label, from);
}

/**
 * Reads what the person picked (a Zotero data folder or its zotero.sqlite, an export folder, a .zip or a .bib/.ris/.txt/.json/.rdf file) and plans the import.
 * @returns the library with its plan; rejects with an ImportSourceError when there is nothing to import or Zotero holds its database
 */
export async function prepareImport(ctx: AppContext, picked: string, from?: string | undefined, deps: ImportDeps = {}): Promise<PreparedImport> {
  const read = await readPicked(path.resolve(picked), readFromFlag(from), deps);
  const mutations = ctx.papers.mutationContext();
  const takenRootNames = await mutations.fs.listDir(mutations.papersRoot);
  const plan = planMigration(read.library, [...ctx.store.snapshot.papers.values()].map((entry) => entry.record), { takenRootNames });
  return { ...read, plan };
}

const STATE_WORDS: Record<MigrationPlan["items"][number]["state"], string> = { "new": "new", "held": "held", "attach-pdf": "add PDF", "problem": "problem" };

/**
 * @returns the lines that say what importing would do: the heading, the non-zero counts and, with `items`, a table of State, Folder and Title
 * (`items.limit` rows at most, titles cut to 60 characters)
 */
export function describeImport(prepared: PreparedImport, items?: { limit?: number | undefined }): string[] {
  const { plan } = prepared;
  const lines = [`Import from ${prepared.label} into ${plan.rootFolder}`, ...deriveImportCountSentences(plan.counts).map((sentence) => `  ${sentence}`)];
  if (!items) { return lines; }
  const shown = plan.items.slice(0, items.limit ?? plan.items.length);
  const rows = shown.map((item) => [STATE_WORDS[item.state], item.folder, formatTruncated(item.problem ? `${item.title} (${item.problem})` : item.title, TITLE_WIDTH)]);
  const header = ["State", "Folder", "Title"];
  const widths = [0, 1].map((column) => Math.max(...[header, ...rows].map((row) => row[column]!.length)));
  const cells = (row: string[]): string => `${row[0]!.padEnd(widths[0]!)}  ${row[1]!.padEnd(widths[1]!)}  ${row[2]!}`.trimEnd();
  lines.push("", cells(header), ...rows.map(cells));
  if (shown.length < plan.items.length) { lines.push(`… and ${plan.items.length - shown.length} more`); }
  return lines;
}

/**
 * Imports the prepared plan through the library's mutation context and reloads the store.
 * @returns the result, also when cancelled part-way
 */
export async function applyImport(ctx: AppContext, prepared: PreparedImport, options: { signal?: AbortSignal | undefined; onProgress?: ((done: number, total: number, title: string) => void) | undefined }): Promise<MigrationResult> {
  const mutations = ctx.papers.mutationContext();
  const sidecar = new PaperSidecarStore(createNodeSidecarPort(ctx.paths.layout, ctx.logger));
  try {
    return await applyMigration(mutations, prepared.library, prepared.plan, {
      source: prepared.source, libraryRoot: mutations.papersRoot, sidecar, takenIds: () => ctx.store.snapshot.papers.keys(),
      convertAnnotations: convertZoteroAnnotations, signal: options.signal, onProgress: options.onProgress,
    });
  } finally {
    await ctx.store.reload();
  }
}

/** @returns what an import did, as lines: the countImportOutcomes summary, then what was lost or went wrong */
export function describeImportResult(result: MigrationResult): string[] {
  const summary = countImportOutcomes(result.outcomes);
  const lines = [`${result.cancelled ? "Import cancelled. " : ""}${summary.text}`];
  if (result.skippedAnnotations > 0) { lines.push(`Highlights not imported: ${result.skippedAnnotations} (ink or text).`); }
  return [...lines, ...result.problems];
}

/** Aborts the controller on Ctrl-C (and when `signal` aborts) until the returned function is called. */
export function abortOnInterrupt(signal: AbortSignal | undefined): { controller: AbortController; release: () => void } {
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  if (signal?.aborted) { abort(); }
  signal?.addEventListener("abort", abort);
  process.on("SIGINT", abort);
  return { controller, release: () => { process.off("SIGINT", abort); signal?.removeEventListener("abort", abort); } };
}

/**
 * `labshelf import-library <path> [--from <tool>] [--dry-run]`: prints what the import does and, unless --dry-run, imports it.
 * @returns the exit code
 */
export async function runImportLibrary(ctx: AppContext, args: CliArgs, io: Output, deps: ImportDeps = {}): Promise<number> {
  const picked = args.positionals[0];
  if (!picked) { throw new UsageError("import-library needs a path: a Zotero data folder, an export folder, a .zip or a .bib/.ris/.json file"); }
  const dryRun = args.flags["dry-run"] === true;
  let prepared: PreparedImport;
  try {
    prepared = await prepareImport(ctx, picked, readStringFlag(args.flags, "from"), deps);
  } catch (error) {
    if (!(error instanceof ImportSourceError)) { throw error; }
    io.err(error.message);
    return 1;
  }
  io.out(describeImport(prepared, dryRun ? {} : undefined).join("\n"));
  if (dryRun) { return 0; }
  const { controller, release } = abortOnInterrupt(deps.signal);
  if (controller.signal.aborted) { release(); return 130; }
  try {
    const result = await applyImport(ctx, prepared, {
      signal: controller.signal, onProgress: (done, total, title) => io.err(`Importing ${done + 1} of ${total}: "${title}"`),
    });
    io.out(describeImportResult(result).join("\n"));
    if (result.cancelled) { return 130; }
    return result.outcomes.some((outcome) => outcome.status === "failed") ? 1 : 0;
  } finally {
    release();
  }
}

/**
 * Builds the export zip of the library, or of the library folder `options.folder` (relative to papers/), at `output`.
 * @returns the number of papers in it
 */
export async function writeLibraryExport(
  ctx: AppContext, output: string,
  options: { folder?: string | undefined; embed: boolean; now?: (() => Date) | undefined; signal?: AbortSignal | undefined },
): Promise<number> {
  const mutations = ctx.papers.mutationContext();
  const sidecar = new PaperSidecarStore(createNodeSidecarPort(ctx.paths.layout, ctx.logger));
  const folder = options.folder?.replace(/^papers\/?/, "").replace(/^\/+|\/+$/g, "");
  const bundle = await buildLibraryExport(mutations, [...ctx.store.snapshot.papers.values()].map((entry) => entry.record), {
    folder: folder || undefined, embed: options.embed, date: (options.now ?? (() => new Date()))(), signal: options.signal,
    readAnnotations: (id) => sidecar.getAnnotations(id),
  });
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, bundle.bytes);
  return bundle.count;
}

/**
 * `labshelf export-library [--folder <path>] [--no-embed] -o <file.zip>`: writes the library as a zip other tools import.
 * @returns the exit code
 */
export async function runExportLibrary(ctx: AppContext, args: CliArgs, io: Output, deps: { now?: (() => Date) | undefined; signal?: AbortSignal | undefined } = {}): Promise<number> {
  const output = readStringFlag(args.flags, "output");
  if (!output) { throw new UsageError("export-library needs -o <file.zip>"); }
  const target = path.resolve(output);
  try {
    const count = await writeLibraryExport(ctx, target, {
      folder: readStringFlag(args.flags, "folder"), embed: args.flags["no-embed"] !== true, now: deps.now, signal: deps.signal,
    });
    io.out(`Exported ${count} ${count === 1 ? "paper" : "papers"} to ${target}`);
    return 0;
  } catch (error) {
    if (deps.signal?.aborted) { io.err("Export cancelled."); return 130; }
    io.err(`Could not export the library: ${formatError(error)}`);
    return 1;
  }
}
