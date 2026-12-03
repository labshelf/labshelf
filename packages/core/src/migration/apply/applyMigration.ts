/** Writes a MigrationPlan into the library: folders, new papers with their PDFs, files, notes and annotations, and PDFs for held papers. */
import { formatError } from "../../errors/index.js";
import { createPaper, isPdfBytes, readPaperOnFileSystem, writePaperRecord, type ImportOutcome } from "../../library/index.js";
import { PAPER_NOTES_FILE, PDF_FILE } from "../../library/layout.js";
import type { MutationContext } from "../../library/mutations/paperRecordWrite.js";
import type { Annotation } from "../../model/index.js";
import { addItem, newItemId, parseAnchor, parseItemFile, serializeItemFile, type ItemAnchor, type ItemFile } from "../../qmd/item/index.js";
import type { ImportedAnnotation } from "../../reader/sidecar/sidecarStore.js";
import { htmlToMarkdown } from "../formats/index.js";
import type { MigrationAnnotation, MigrationItem, MigrationLibrary } from "../model.js";
import type { MigrationPlan } from "../plan/planMigration.js";
import type { MigrationSource } from "../source/port.js";
import { baseNameOf, derivePaperInput, isPdfAttachment } from "./paperInput.js";

export interface ConvertedAnnotations { highlights: Array<ImportedAnnotation & { comment?: string | undefined }>; items: Array<{ anchor: string; body: string; created?: string | undefined }>; skipped: number }

export interface ApplyMigrationDeps { source: MigrationSource; libraryRoot: string; sidecar: { importAnnotations(paperId: string, entries: readonly ImportedAnnotation[]): Promise<Annotation[]> }; takenIds(): Iterable<string>; convertAnnotations?: ((annotations: readonly MigrationAnnotation[], pdf: Uint8Array) => Promise<ConvertedAnnotations>) | undefined; signal?: AbortSignal | undefined; onProgress?: ((done: number, total: number, title: string) => void) | undefined }

export interface MigrationResult { outcomes: ImportOutcome[]; rootFolder: string; cancelled: boolean; skippedAnnotations: number; problems: string[] }

type PlannedItem = MigrationPlan["items"][number];

/** What one run accumulates across its items. */
interface RunState { claimedIds: string[]; skippedAnnotations: number; problems: string[] }

/** @returns the bytes of a PDF in the source, or undefined (with a problem line) when it is missing or not a PDF */
async function readPdf(source: MigrationSource, path: string, state: RunState): Promise<Uint8Array | undefined> {
  try {
    const bytes = await source.read(path);
    if (isPdfBytes(bytes)) { return bytes; }
  } catch {
    // A missing file is reported below, like one that is not a PDF.
  }
  state.problems.push(`PDF not found: ${path}`);
  return undefined;
}

/** @returns the attachments other than the paper's PDF, read from the source; one that cannot be read is left out with a problem line */
async function readExtraFiles(item: MigrationItem, pdfPath: string | undefined, source: MigrationSource, state: RunState): Promise<Array<{ name: string; bytes: Uint8Array }>> {
  const files: Array<{ name: string; bytes: Uint8Array }> = [];
  for (const attachment of item.attachments) {
    if (attachment.sourcePath === pdfPath) { continue; }
    try {
      files.push({ name: baseNameOf(attachment.sourcePath), bytes: await source.read(attachment.sourcePath) });
    } catch (error) {
      state.problems.push(`File not found: ${attachment.sourcePath} (${formatError(error)})`);
    }
  }
  return files;
}

/** @returns the anchor of an item in a form the file accepts; one in no known form is written without an anchor */
function toItemAnchor(raw: string): ItemAnchor {
  const parsed = parseAnchor(raw);
  return parsed.kind === "unknown" ? { kind: "none" } : parsed;
}

interface NoteToAdd { anchor?: ItemAnchor; body: string; created?: string | undefined }

/** @returns the file with the notes appended in order, each under a new id */
function appendNotes(file: ItemFile, notes: readonly NoteToAdd[]): ItemFile {
  return notes.reduce((current, note) => addItem(current, {
    id: newItemId(), body: note.body,
    ...(note.anchor ? { anchor: note.anchor } : {}),
    ...(note.created ? { created: note.created } : {}),
  }), file);
}

/** @returns the item's own notes, HTML ones converted to Markdown */
function itemNotes(item: MigrationItem): NoteToAdd[] {
  return item.notes.map((note) => ({ body: note.format === "html" ? htmlToMarkdown(note.text) : note.text, created: note.created }));
}

/** @returns the annotations to convert for the PDF, or undefined when there is no converter or nothing to convert (counting what is lost) */
async function convertForPdf(item: MigrationItem, pdfPath: string | undefined, pdf: Uint8Array | undefined, deps: ApplyMigrationDeps, state: RunState): Promise<ConvertedAnnotations | undefined> {
  const annotations = pdfPath === undefined ? item.annotations : item.annotations.filter((annotation) => annotation.attachmentPath === pdfPath);
  if (annotations.length === 0) { return undefined; }
  if (!deps.convertAnnotations || !pdf) { state.skippedAnnotations += annotations.length; return undefined; }
  try {
    const converted = await deps.convertAnnotations(annotations, pdf);
    state.skippedAnnotations += converted.skipped;
    return converted;
  } catch (error) {
    state.skippedAnnotations += annotations.length;
    state.problems.push(`Annotations of ${item.fields.title} not converted: ${formatError(error)}`);
    return undefined;
  }
}

/** Writes the converted highlights in one sidecar call and adds a notes.qmd item for each comment, anchored to its stored highlight. */
async function writeHighlights(ctx: MutationContext, folder: string, paperId: string, file: ItemFile, converted: ConvertedAnnotations, deps: ApplyMigrationDeps): Promise<void> {
  if (converted.highlights.length === 0) { return; }
  const stored = await deps.sidecar.importAnnotations(paperId, converted.highlights.map(({ comment: _comment, ...entry }) => entry));
  const comments: NoteToAdd[] = [];
  converted.highlights.forEach((highlight, index) => {
    const id = stored[index]?.id;
    if (highlight.comment && id) { comments.push({ anchor: { kind: "highlight", annotationId: id }, body: highlight.comment, created: highlight.createdAt }); }
  });
  if (comments.length === 0) { return; }
  await ctx.fs.writeFile(ctx.paths.join(folder, PAPER_NOTES_FILE), new TextEncoder().encode(serializeItemFile(appendNotes(file, comments))));
}

async function addNewItem(ctx: MutationContext, library: MigrationLibrary, planned: PlannedItem, item: MigrationItem, deps: ApplyMigrationDeps, state: RunState): Promise<ImportOutcome> {
  const pdfAttachment = item.attachments.find(isPdfAttachment);
  const pdf = pdfAttachment ? await readPdf(deps.source, pdfAttachment.sourcePath, state) : undefined;
  const attachments = await readExtraFiles(item, pdf ? pdfAttachment?.sourcePath : undefined, deps.source, state);
  const converted = await convertForPdf(item, pdf ? pdfAttachment?.sourcePath : undefined, pdf, deps, state);

  const notes = [...itemNotes(item), ...(converted?.items ?? []).map((note) => ({ anchor: toItemAnchor(note.anchor), body: note.body, created: note.created }))];
  const file = appendNotes(parseItemFile(""), notes);
  const input = derivePaperInput(item, planned.tags);
  const record = await createPaper(ctx, [...deps.takenIds(), ...state.claimedIds], ctx.paths.join(deps.libraryRoot, planned.folder), {
    ...input,
    sourceName: pdfAttachment ? input.sourceName : library.source.name,
    ...(pdf ? { pdf } : {}),
    attachments,
    ...(notes.length > 0 ? { notes: serializeItemFile(file) } : {}),
  });
  state.claimedIds.push(record.id);
  if (converted) {
    try {
      await writeHighlights(ctx, record.path, record.id, file, converted, deps);
    } catch (error) {
      state.problems.push(`Highlights of ${item.fields.title} not written: ${formatError(error)}`);
    }
  }
  return { status: "added", record, needsReview: false, input: planned.title };
}

/** @returns the folder of the paper with this id: directly under the library root, else the first folder of that name below it */
async function findPaperFolder(ctx: MutationContext, root: string, id: string): Promise<string | undefined> {
  const direct = ctx.paths.join(root, id);
  if ((await ctx.fs.stat(direct))?.isDirectory) { return direct; }
  for (const name of await ctx.fs.listDir(root)) {
    if (name.startsWith(".")) { continue; }
    const child = ctx.paths.join(root, name);
    if (!(await ctx.fs.stat(child))?.isDirectory) { continue; }
    const found = await findPaperFolder(ctx, child, id);
    if (found) { return found; }
  }
  return undefined;
}

/** Attaches the PDF to the held paper as the browser does: the file, then the record rewritten with an unknown version. */
async function attachPdf(ctx: MutationContext, planned: PlannedItem, deps: ApplyMigrationDeps, state: RunState): Promise<ImportOutcome> {
  const existingId = planned.heldPaperId ?? "";
  const input = planned.title;
  const pdf = planned.pdfPath === undefined ? undefined : await readPdf(deps.source, planned.pdfPath, state);
  if (!pdf) { return { status: "duplicate", existingId, input }; }
  const folder = await findPaperFolder(ctx, deps.libraryRoot, existingId);
  const record = folder === undefined ? undefined : await readPaperOnFileSystem(ctx, folder);
  if (!folder || !record) { throw new Error(`Paper not found: ${existingId}`); }
  await ctx.fs.writeFile(ctx.paths.join(folder, PDF_FILE), pdf);
  const { textLayer: _stale, ...current } = record;
  await writePaperRecord(ctx, { ...current, hasPdf: true, pdfVersion: null }, { ownsStatus: false });
  return { status: "duplicate", existingId, input };
}

async function applyItem(ctx: MutationContext, library: MigrationLibrary, planned: PlannedItem, items: ReadonlyMap<string, MigrationItem>, deps: ApplyMigrationDeps, state: RunState): Promise<ImportOutcome> {
  if (planned.state === "problem") { return { status: "skipped", input: planned.title }; }
  if (planned.state === "held") { return { status: "duplicate", existingId: planned.heldPaperId ?? "", input: planned.title }; }
  if (planned.state === "attach-pdf") { return attachPdf(ctx, planned, deps, state); }
  const item = items.get(planned.itemKey);
  if (!item) { throw new Error(`Item not in the library: ${planned.itemKey}`); }
  return addNewItem(ctx, library, planned, item, deps, state);
}

/**
 * Writes the plan item by item and stops between items when the signal aborts. One item that throws is reported as failed
 * and the run goes on.
 * @returns one outcome per item handled, whether the run was cancelled, and the problems found on the way
 */
export async function applyMigration(ctx: MutationContext, library: MigrationLibrary, plan: MigrationPlan, deps: ApplyMigrationDeps): Promise<MigrationResult> {
  for (const folder of plan.folders) {
    const dir = ctx.paths.join(deps.libraryRoot, folder);
    if (!(await ctx.fs.exists(dir))) { await ctx.fs.mkdir(dir); }
  }
  const items = new Map(library.items.map((item) => [item.key, item]));
  const state: RunState = { claimedIds: [], skippedAnnotations: 0, problems: [] };
  const outcomes: ImportOutcome[] = [];
  let cancelled = false;
  for (const [index, planned] of plan.items.entries()) {
    if (deps.signal?.aborted) { cancelled = true; break; }
    deps.onProgress?.(index, plan.items.length, planned.title);
    try {
      outcomes.push(await applyItem(ctx, library, planned, items, deps, state));
    } catch (error) {
      outcomes.push({ status: "failed", error: formatError(error), input: planned.title });
      await ctx.logger.log("WARN", "migration", "Migration item failed", { item: planned.itemKey, message: formatError(error) });
    }
  }
  return { outcomes, rootFolder: plan.rootFolder, cancelled, skippedAnnotations: state.skippedAnnotations, problems: state.problems };
}
