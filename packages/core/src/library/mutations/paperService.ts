/** Changes and reads papers already in the library, and lists and describes the files of a paper folder: disk first through the core mutations, then the index and its events. */
import { formatError } from "../../errors/index.js";
import type { ILogger, LibraryFileSystem } from "../../ports/index.js";
import { BIBLIOGRAPHIC_FIELDS, type PaperRecord } from "../../model/index.js";
import type { LibraryStore } from "../libraryStore.js";
import { createPaperFiles } from "../layout.js";
import { listPaperFiles } from "../paperFiles.js";
import type { PaperFilesState } from "../paperFiles.js";
import { updatePaperTags, movePapers, resolveReferences, movePapersToTrash, updatePaperFields, describePaperFileOnFileSystem, setPapersTrashed } from "./paperMutations.js";
import type { MoveOutcome, PaperFieldsUpdate } from "./paperMutations.js";
import { withResolvedMetadata, type PaperRecordMetadata, type PdfParse } from "./paperImport.js";
import { writePaperRecord, type BatchOutcome, type MutationContext } from "./paperRecordWrite.js";

/** Where the service announces a paper whose indexed state it corrected; the app turns it into its own event. */
export interface PaperUpdateSink {
  paperUpdated: { fire(paper: PaperRecord): void };
}

// The hand-edited fields (paper.setFields): a change to any of them is a change to announce.
const EDITED_FIELDS = [...BIBLIOGRAPHIC_FIELDS, "title", "citeKey"] as const;

/** Tells whether a paper's `paper.pdf` is present; asked at action time, so the app decides how it treats symlinks. */
export type PdfPresence = (pdfPath: string) => Promise<boolean>;

export class PaperService {
  constructor(
    private readonly ctx: MutationContext,
    private readonly store: LibraryStore,
    private readonly reindex: () => Promise<unknown>,
    private readonly events: PaperUpdateSink,
    private readonly parse: PdfParse,
    private readonly pdfPresent: PdfPresence,
  ) {}

  listPapers(): Promise<PaperRecord[]> {
    return Promise.resolve([...this.store.snapshot.papers.values()].map((entry) => entry.record));
  }

  findPaper(paperId: string): Promise<PaperRecord | undefined> {
    return Promise.resolve(this.store.snapshot.papers.get(paperId)?.record);
  }

  /** @returns every paper no registry confirmed, worth re-resolving or filling in by hand */
  async listUnresolvedPapers(): Promise<PaperRecord[]> {
    return (await this.listPapers()).filter((paper) => !paper.doi);
  }

  /** @returns the paper's paper.pdf, or null when the id is unknown or the paper has no PDF */
  async resolvePdfPath(paperId: string): Promise<string | null> {
    const paper = await this.findPaper(paperId);
    if (!paper || paper.hasPdf === false || !(await this.pdfExists(paper))) {
      return null;
    }
    return createPaperFiles(paper.path, this.ctx.paths.join).pdf;
  }

  // Asked at action time rather than trusting the indexed flag, so a PDF added or removed outside the app is seen.
  pdfExists(paper: PaperRecord): Promise<boolean> {
    return this.pdfPresent(createPaperFiles(paper.path, this.ctx.paths.join).pdf);
  }

  /**
   * Corrects a stale hasPdf flag in the index; hasPdf is derived, so metadata.yaml is never touched.
   * @returns the current record and its real hasPdf, or undefined when the paper is unknown
   */
  async reconcilePdf(paperId: string): Promise<{ paper: PaperRecord; hasPdf: boolean } | undefined> {
    const current = await this.findPaper(paperId);
    if (!current) { return undefined; }
    const hasPdf = await this.pdfExists(current);
    if (current.hasPdf === hasPdf) { return { paper: current, hasPdf }; }
    const updated: PaperRecord = { ...current, hasPdf };
    // This check runs on every "open PDF" command, so it must stay cheap: announce the correction directly instead
    // of a full reindex. The store's own hasPdf self-corrects on the next real reload, same as any other transient
    // staleness window the store already has.
    this.announceUpdate(updated);
    return { paper: updated, hasPdf };
  }

  /** @returns the paper after the patch, or undefined when it is unknown or its folder holds no paper */
  async updatePaperFields(paperId: string, patch: PaperFieldsUpdate): Promise<PaperRecord | undefined> {
    const result = await this.writeFields(paperId, patch);
    if (result?.changed) { await this.reindex(); }
    return result?.next;
  }

  /** Sets one status on several papers with a single reindex. @returns the ids that are unknown or hold no paper */
  async updatePapersStatus(paperIds: string[], status: PaperRecord["status"]): Promise<string[]> {
    const failed: string[] = [];
    let anyChanged = false;
    for (const id of paperIds) {
      const result = await this.writeFields(id, { status });
      if (!result) { failed.push(id); } else if (result.changed) { anyChanged = true; }
    }
    if (anyChanged) { await this.reindex(); }
    return failed;
  }

  /** Adds and removes tags on several papers. @returns the papers changed and the failures */
  async editTags(paperIds: string[], add: string[], remove: string[]): Promise<BatchOutcome> {
    const { refs, failed: unknown } = await this.refsFor(paperIds);
    const outcome = await updatePaperTags(this.ctx, refs, add, remove);
    let anyChanged = false;
    for (const written of outcome.records) {
      const current = refs.find((ref) => ref.id === written.id)?.record;
      if (current && this.resolveOwnedFields(current, written).changed) { anyChanged = true; }
    }
    // One reindex for the whole batch, not one per paper.
    if (anyChanged) { await this.reindex(); }
    return { done: outcome.done, failed: [...unknown, ...outcome.failed] };
  }

  /** Overwrites a paper's bibliographic fields with resolved ones. @returns the updated paper, or undefined when unknown */
  async applyResolvedMetadata(paperId: string, metadata: PaperRecordMetadata): Promise<PaperRecord | undefined> {
    const current = await this.findPaper(paperId);
    return current && this.rewriteRecord(withResolvedMetadata(current, metadata));
  }

  /**
   * Re-reads a paper's PDF through the import pipeline, for records imported offline or before the pipeline improved.
   * @returns the updated paper, or undefined when nothing better was found
   */
  async refreshMetadataFromPdf(paperId: string): Promise<PaperRecord | undefined> {
    const paper = await this.findPaper(paperId);
    if (!paper) { return undefined; }
    let bytes: Uint8Array;
    try {
      bytes = await this.ctx.fs.readFile(createPaperFiles(paper.path, this.ctx.paths.join).pdf);
    } catch {
      return undefined;
    }
    if (bytes.byteLength === 0) { return undefined; }
    const parsed = await this.parse(bytes, paper.citeKey);
    // A second guess is not better than the guess already stored.
    if (parsed.confidence === "low" || (!parsed.doi && parsed.confidence !== "high")) { return undefined; }
    return this.applyResolvedMetadata(paperId, parsed);
  }

  /** Rewrites a record's files, keeping the reading status and tags the files hold, then updates the index. */
  async rewriteRecord(record: PaperRecord): Promise<PaperRecord> {
    const written = await writePaperRecord(this.ctx, record, { ownsStatus: false });
    await this.reindex();
    return written;
  }

  /** @returns how many papers had their metadata.yaml and bib.bib rewritten */
  async regenerateBibTeX(): Promise<number> {
    const papers = await this.listPapers();
    for (const paper of papers) {
      await writePaperRecord(this.ctx, paper, { ownsStatus: false });
    }
    return papers.length;
  }

  /** Sends paper folders to the trash; a paper whose trash fails stays in the index. @returns what was trashed and the failures */
  async trashPapers(paperIds: string[]): Promise<BatchOutcome> {
    const { refs, failed: unknown } = await this.refsFor(paperIds);
    const outcome = await movePapersToTrash(this.ctx, refs);
    if (outcome.done.length > 0) { await this.reindex(); }
    return { done: outcome.done, failed: [...unknown, ...outcome.failed] };
  }

  /** Moves papers to the in-app Trash or restores them, with one reindex. @returns the papers changed and the failures */
  async setTrashed(paperIds: string[], trashed: boolean): Promise<BatchOutcome> {
    const { refs, failed: unknown } = await this.refsFor(paperIds);
    const outcome = await setPapersTrashed(this.ctx, refs, trashed);
    if (outcome.done.length > 0) { await this.reindex(); }
    return { done: outcome.done, failed: [...unknown, ...outcome.failed] };
  }

  /** Moves paper folders into targetDir and re-points their records. @returns the moves made and the failures */
  async movePapers(paperIds: string[], targetDir: string): Promise<MoveOutcome> {
    const { refs, failed: unknown } = await this.refsFor(paperIds);
    const outcome = await movePapers(this.ctx, refs, targetDir);
    if (outcome.moves.length > 0) { await this.reindex(); }
    return { ...outcome, failed: [...unknown, ...outcome.failed] };
  }

  // reconcilePdf's correction only ever changes hasPdf in memory; a reindex would undo the point of staying cheap.
  private announceUpdate(paper: PaperRecord): void {
    this.events.paperUpdated.fire(paper);
  }

  // The file's copy of the user's fields wins, but an unchanged paper is not re-announced: the list and the AI index
  // react to every update. The indexed hasPdf stays, since the indexer and this disk read count symlinks differently.
  // Callers reindex once for their whole batch, not once per paper here.
  private resolveOwnedFields(current: PaperRecord, written: PaperRecord): { next: PaperRecord; changed: boolean } {
    const { hasPdf: _diskHasPdf, ...fields } = written;
    const next: PaperRecord = { ...fields, ...(current.hasPdf === undefined ? {} : { hasPdf: current.hasPdf }) };
    const same = next.status === current.status
      && (next.tags ?? []).join("\n") === (current.tags ?? []).join("\n")
      && EDITED_FIELDS.every((key) => JSON.stringify(next[key]) === JSON.stringify(current[key]));
    return { next, changed: !same };
  }

  private async writeFields(paperId: string, patch: PaperFieldsUpdate): Promise<{ next: PaperRecord; changed: boolean } | undefined> {
    const current = await this.findPaper(paperId);
    const written = current && (await updatePaperFields(this.ctx, current.path, patch));
    return current && written ? this.resolveOwnedFields(current, written) : undefined;
  }

  private refsFor(paperIds: string[]): ReturnType<typeof resolveReferences> {
    return resolveReferences(paperIds, async (id) => {
      const record = this.store.snapshot.papers.get(id)?.record;
      return record && { path: record.path, record };
    });
  }
}

const LOG_MODULE = "library/paperFiles";

export class PaperFileService {
  constructor(
    private readonly fs: Pick<LibraryFileSystem, "listDir" | "stat">,
    private readonly findPaper: (id: string) => Promise<PaperRecord | undefined>,
    private readonly ctx: MutationContext,
    private readonly logger: ILogger,
    private readonly reindex: () => Promise<unknown>,
  ) {}

  /** @returns the paper folder's entries with their descriptions, or a failed state when the paper or folder is unreadable */
  async list(paperId: string): Promise<PaperFilesState> {
    const paper = await this.findPaper(paperId);
    if (!paper) {
      await this.logger.log("WARN", LOG_MODULE, "Files asked for a paper not in the library", { id: paperId });
      return { status: "failed", message: "The paper is not in the library" };
    }
    return listPaperFiles(this.fs, paper.path, paper.files, this.logger);
  }

  /**
   * Sets (trimmed) or clears one file's description; an empty description removes it.
   * @returns the fresh listing, or undefined when the paper is unknown or `name` is not one of its files
   */
  async describe(paperId: string, name: string, description: string): Promise<PaperFilesState | undefined> {
    const paper = await this.findPaper(paperId);
    try {
      if (!paper || !(await describePaperFileOnFileSystem(this.ctx, paper.path, name, description))) { throw new Error("The paper is not in the library"); }
    } catch (error) {
      await this.logger.log("WARN", LOG_MODULE, "File description refused", { id: paperId, name, path: paper?.path, message: formatError(error) });
      return undefined;
    }
    await this.reindex();
    return this.list(paperId);
  }
}
