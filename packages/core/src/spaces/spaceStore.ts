// Lists, reads and changes Spaces through the library file system, notifying listeners after each change.
import { createListeners } from "../events/index.js";
import { formatError } from "../errors/index.js";
import { createLibraryLayout } from "../library/index.js";
import type { ILogger, LibraryFileSystem } from "../ports/index.js";
import type { PathOps } from "../path/index.js";
import {
  type Glossary,
  type GlossaryReadResult,
  type GlossaryTerm,
  type Space,
  type SpaceDeskKind,
  type SpacePaperInfo,
  type SpaceReadResult,
  type SpaceSourceRef,
  createEntryId,
  deriveSpaceId,
  placeOfSpace,
  parseGlossaryFile,
  serializeSpaceFile,
} from "./space.js";
import { parseEntryIds, parseSpaceFile } from "./parseSpaceFile.js";
import { adoptSuggestion, hideSuggestion, overrideEntry } from "../glossary/inherit/mutations.js";
import type { TermPatch } from "./spaceMutationParse.js";
import * as edit from "./spaceMutations.js";
import { createSpaceNotesStore, runSerially, type SpaceNotesStore, type StoreContext } from "./spaceNotesStore.js";
import { createSpaceDiscussionsStore, type SpaceDiscussionsStore } from "./spaceDiscussionsStore.js";
import { updateGlossary, updateSpace, type AgreementInput, type ReadySpace, type SpaceDateInput, type TermInput } from "./spaceMutations.js";


export interface SpaceStoreOptions {
  /** The library folder. */
  readonly root: string;
  readonly fs: LibraryFileSystem;
  readonly paths: Pick<PathOps, "join">;
  readonly logger: ILogger;
  /** ISO timestamp for createdAt and addedAt; the wall clock when absent. */
  readonly now?: () => string;
}

export { runSerially, type StoreContext };

export const SPACE_STORE_MODULE = "spaces/store";

/** Thrown when a write is refused because the file is from a newer version or could not be understood. */
export class SpaceReadOnlyError extends Error {
  override readonly name = "SpaceReadOnlyError";
  constructor(readonly path: string, readonly reason: string) {
    super(`${path} is read-only: ${reason}`);
  }
}

export async function readSpaceFile(ctx: StoreContext, id: string): Promise<SpaceReadResult> {
  const path = ctx.layout.spaceFilePath(id);
  let result: SpaceReadResult;
  try {
    result = parseSpaceFile(await ctx.fs.readText(path), { id, path });
  } catch (error) {
    result = { state: "unreadable", id, path, reason: formatError(error) };
  }
  if (result.state === "unreadable") {
    await ctx.logger.log("WARN", SPACE_STORE_MODULE, "Space is unreadable", { path, reason: result.reason });
  } else {
    for (const warning of result.warnings) { await ctx.logger.log("WARN", SPACE_STORE_MODULE, warning, { path }); }
  }
  return result;
}

export async function readGlossaryFile(ctx: StoreContext, id: string): Promise<GlossaryReadResult> {
  const path = ctx.layout.glossaryFilePath(id);
  let result: GlossaryReadResult;
  try {
    result = parseGlossaryFile(await ctx.fs.exists(path) ? await ctx.fs.readText(path) : undefined);
  } catch (error) {
    const empty = parseGlossaryFile(undefined);
    const reason = `glossary.json could not be read: ${formatError(error)}`;
    result = { ...empty, readOnlyReason: reason };
    await ctx.logger.log("WARN", SPACE_STORE_MODULE, "Glossary is unreadable", { path, reason });
  }
  for (const warning of result.warnings) { await ctx.logger.log("WARN", SPACE_STORE_MODULE, warning, { path }); }
  return result;
}

/** Every folder of spaces/ that holds a space.json, hidden entries skipped, sorted by id. */
async function readAllSpaces(ctx: StoreContext): Promise<SpaceReadResult[]> {
  const names = (await ctx.fs.listDir(ctx.layout.spacesRoot())).filter((name) => !name.startsWith(".")).sort();
  const results: SpaceReadResult[] = [];
  for (const name of names) {
    const stat = await ctx.fs.stat(ctx.layout.spaceDir(name));
    if (!stat?.isDirectory || !(await ctx.fs.exists(ctx.layout.spaceFilePath(name)))) { continue; }
    results.push(await readSpaceFile(ctx, name));
  }
  return results;
}


/** TRAP: another device may create the same folder between the listing and the write, so the id is re-checked last. */
async function freeSpaceId(ctx: StoreContext, name: string, taken: Set<string>): Promise<string> {
  let id = deriveSpaceId(name, taken);
  while (await ctx.fs.exists(ctx.layout.spaceDir(id))) {
    taken.add(id);
    id = deriveSpaceId(name, taken);
  }
  return id;
}

/** @returns the new Space, written under an id no folder of spaces/ uses */
function createSpaceFile(ctx: StoreContext, name: string): Promise<Space> {
  const trimmed = name.trim();
  if (trimmed === "") { return Promise.reject(new Error("A Space needs a name.")); }
  return runSerially(ctx, ctx.layout.spacesRoot(), async () => {
    const taken = new Set(await ctx.fs.listDir(ctx.layout.spacesRoot()));
    const id = await freeSpaceId(ctx, trimmed, taken);
    try {
      await ctx.fs.ensureDir(ctx.layout.spaceDir(id));
      const space: Space = { id, name: trimmed, createdAt: ctx.now(), folders: [], papers: [], projects: [], dates: [],
        invalid: { folders: [], papers: [], projects: [], dates: [] }, extra: {},
      };
      await ctx.fs.writeText(ctx.layout.spaceFilePath(id), serializeSpaceFile(space));
      await ctx.logger.log("INFO", SPACE_STORE_MODULE, "Space created", { spaceId: id });
      return space;
    } catch (error) {
      const path = ctx.layout.spaceFilePath(id);
      await ctx.logger.log("ERROR", SPACE_STORE_MODULE, "Space creation failed", { spaceId: id, path, error: formatError(error) });
      throw new Error(`Creating the Space failed for ${path}: ${formatError(error)}`, { cause: error });
    }
  });
}

function trashSpaceFolder(ctx: StoreContext, id: string): Promise<void> {
  return runSerially(ctx, id, async () => {
    const dir = ctx.layout.spaceDir(id);
    try {
      if (!(await ctx.fs.exists(ctx.layout.spaceFilePath(id)))) { throw new Error("the Space does not exist"); }
      await ctx.fs.trash(dir);
    } catch (error) {
      await ctx.logger.log("ERROR", SPACE_STORE_MODULE, "Space deletion failed", { spaceId: id, path: dir, error: formatError(error) });
      throw new Error(`Deleting the Space failed for ${dir}: ${formatError(error)}`, { cause: error });
    }
    await ctx.logger.log("INFO", SPACE_STORE_MODULE, "Space moved to trash", { spaceId: id });
  });
}

/** INVARIANT: a valid id is one plain, visible folder name, so it never reaches a path outside spaces/<id>/. */
async function requireSpaceId(ctx: StoreContext, id: string, action: string): Promise<void> {
  if (id !== "" && !/[/\\]/.test(id) && !id.startsWith(".")) { return; }
  await ctx.logger.log("ERROR", SPACE_STORE_MODULE, `${action} refused: invalid space id`, { spaceId: id });
  throw new Error(`${action} refused: ${JSON.stringify(id)} is not a valid space id.`);
}

const keep = (space: Space): { space: Space; value: undefined } => ({ space, value: undefined });
const idOf = (result: SpaceReadResult): string => (result.state === "ready" ? result.space.id : result.id);

/** An id no entry of the glossary uses, readable or not. */
const newTermId = (glossary: Glossary): string =>
  createEntryId(new Set([...glossary.terms.map((term) => term.id), ...parseEntryIds(glossary.invalidTerms)]));

/** The updated glossary with the old entry's fields a term draft cannot carry put back; the adopted term id stays while the source paper does. */
function withEntryFieldsKept(before: Glossary, after: Glossary, termId: string): Glossary {
  const old = before.terms.find((term) => term.id === termId);
  if (old === undefined) { return after; }
  const { kind, aliases, origin, confidence, anchor, overridden, hidden, edited } = old;
  const adopted = old.source?.termId;
  const keep = (term: GlossaryTerm): GlossaryTerm => ({
    ...term,
    ...(kind === undefined ? {} : { kind }), ...(aliases === undefined ? {} : { aliases }),
    ...(origin === undefined ? {} : { origin }), ...(confidence === undefined ? {} : { confidence }),
    ...(anchor === undefined ? {} : { anchor }), ...(overridden === undefined ? {} : { overridden }),
    ...(hidden === undefined ? {} : { hidden }), ...(edited === undefined ? {} : { edited }),
    ...(adopted !== undefined && term.source !== undefined && term.source.paperId === old.source?.paperId ? { source: { ...term.source, termId: adopted } } : {}),
  });
  return { ...after, terms: after.terms.map((term) => (term.id === termId ? keep(term) : term)) };
}

export class SpaceStore {
  private readonly ctx: StoreContext;
  /** The notes of each Space: `spaces/<id>/notes/<slug>.qmd`. */
  readonly notes: SpaceNotesStore;
  /** The discussion threads of each Space: `spaces/<id>/discussions/<slug>.qmd`. */
  readonly discussions: SpaceDiscussionsStore;
  private spaces: SpaceReadResult[] = [];
  private readonly listeners = createListeners();

  constructor(options: SpaceStoreOptions) {
    const join = (base: string, ...segments: string[]) => options.paths.join(base, ...segments);
    this.ctx = {
      fs: options.fs, logger: options.logger, layout: createLibraryLayout(options.root, join),
      now: options.now ?? (() => new Date().toISOString().replace(/\.\d{3}Z$/, "Z")), writes: new Map(),
    };
    this.notes = createSpaceNotesStore(this.ctx);
    this.discussions = createSpaceDiscussionsStore(this.ctx);
  }

  /** The Spaces of the last reload or mutation, sorted by id. */
  list(): readonly SpaceReadResult[] { return this.spaces; }

  async read(id: string): Promise<SpaceReadResult> {
    await requireSpaceId(this.ctx, id, "Space read");
    return readSpaceFile(this.ctx, id);
  }

  async readGlossary(id: string): Promise<GlossaryReadResult> {
    await requireSpaceId(this.ctx, id, "Glossary read");
    return readGlossaryFile(this.ctx, id);
  }

  async reload(): Promise<readonly SpaceReadResult[]> {
    this.spaces = await readAllSpaces(this.ctx);
    this.notify();
    return this.spaces;
  }

  onChange(listener: () => void): () => void {
    return this.listeners.add(listener);
  }

  async createSpace(name: string): Promise<string> {
    const space = await createSpaceFile(this.ctx, name);
    this.remember({ state: "ready", path: this.ctx.layout.spaceFilePath(space.id), space, warnings: [] });
    return space.id;
  }

  async deleteSpace(id: string): Promise<void> {
    await requireSpaceId(this.ctx, id, "Space deletion");
    await trashSpaceFolder(this.ctx, id);
    this.spaces = this.spaces.filter((result) => idOf(result) !== id);
    this.notify();
  }

  /** Deletes forever every readable Space in Trash; unreadable Spaces are never emptied. */
  async emptyTrash(): Promise<void> {
    const trashed = this.spaces.filter((r) => r.state === "ready" && placeOfSpace(r.space) === "trash").map(idOf);
    for (const id of trashed) { await this.deleteSpace(id); }
  }

  setArchived(id: string, archived: boolean) { return this.change(id, archived ? "Space archived" : "Space unarchived", (s) => keep(edit.withArchived(s, archived))); }
  setTrashed(id: string, trashed: boolean) {
    return this.change(id, trashed ? "Space moved to Trash" : "Space restored", (s) => keep(edit.withTrashed(s, trashed, this.ctx.now())));
  }
  setShared(id: string, shared: string | undefined) { return this.change(id, shared ? "Space shared" : "Space unshared", (s) => keep(edit.withShared(s, shared))); }
  setPaperInfo(id: string, paperId: string, info: SpacePaperInfo) { return this.change(id, "Paper info set", (s) => keep(edit.withPaperInfo(s, paperId, info))); }
  setIcon(id: string, icon: string | undefined) { return this.change(id, icon ? "Space icon set" : "Space icon cleared", (s) => keep(edit.withIcon(s, icon))); }
  renameSpace(id: string, name: string) { return this.change(id, "Space renamed", (s) => keep(edit.withSpaceRenamed(s, name))); }
  setPurpose(id: string, purpose: string | undefined) { return this.change(id, "Purpose set", (s) => keep(edit.withPurpose(s, purpose))); }
  linkProject(id: string, projectId: string) { return this.change(id, "Project linked", (s) => keep(edit.withProject(s, projectId))); }
  unlinkProject(id: string, projectId: string) { return this.change(id, "Project unlinked", (s) => keep(edit.withProjectRemoved(s, projectId))); }

  /** Papers already in the Space are left where they are. */
  addPapers(id: string, paperIds: readonly string[], folder?: string) {
    return this.change(id, "Papers added", (s) => keep(edit.withPapers(s, paperIds, folder, this.ctx.now())));
  }
  removePaper(id: string, paperId: string) { return this.change(id, "Paper removed", (s) => keep(edit.withPaperRemoved(s, paperId))); }
  pinToDesk(id: string, kind: SpaceDeskKind, ref: string) { return this.change(id, "Pinned to desk", (s) => keep(edit.withDeskPin(s, kind, ref))); }
  unpinFromDesk(id: string, kind: SpaceDeskKind, ref: string) { return this.change(id, "Unpinned from desk", (s) => keep(edit.withDeskUnpin(s, kind, ref))); }
  /** A missing `folder` moves the reference to the Space root. */
  moveReference(id: string, paperId: string, folder?: string) {
    return this.change(id, "Reference moved", (s) => keep(edit.withMovedReference(s, paperId, folder)));
  }

  createFolder(id: string, name: string, parent?: string) { return this.change(id, "Folder created", (s) => edit.withFolder(s, name, parent)); }
  renameFolder(id: string, folderId: string, name: string) { return this.change(id, "Folder renamed", (s) => keep(edit.withRenamedFolder(s, folderId, name))); }
  /** References and child folders move to the folder's parent. */
  deleteFolder(id: string, folderId: string) { return this.change(id, "Folder deleted", (s) => keep(edit.withFolderRemoved(s, folderId))); }

  addDate(id: string, draft: SpaceDateInput) { return this.change(id, "Date added", (s) => edit.withDate(s, draft)); }
  updateDate(id: string, dateId: string, draft: SpaceDateInput) { return this.change(id, "Date updated", (s) => keep(edit.withUpdatedDate(s, dateId, draft))); }
  removeDate(id: string, dateId: string) { return this.change(id, "Date removed", (s) => keep(edit.withDateRemoved(s, dateId))); }
  setDone(id: string, dateId: string, done: boolean) { return this.change(id, "Task done set", (s) => keep(edit.withDone(s, dateId, done))); }

  /** Saves the message for `by`, or removes `by`'s save of it. */
  toggleSaved(id: string, ref: SpaceSourceRef, by: string) { return this.change(id, "Saved message toggled", (s) => keep(edit.withSavedToggled(s, ref, by, this.ctx.now()))); }
  /** Stamps that `by` opened the conversation at `path` now. */
  markSeen(id: string, path: string, by: string) { return this.change(id, "Conversation seen", (s) => keep(edit.withSeen(s, path, by, this.ctx.now()))); }
  addAgreement(id: string, draft: AgreementInput, by: string) { return this.change(id, "Agreement recorded", (s) => edit.withAgreement(s, draft, by, this.ctx.now())); }
  updateAgreement(id: string, agreementId: string, text: string) { return this.change(id, "Agreement updated", (s) => keep(edit.withAgreementText(s, agreementId, text))); }
  removeAgreement(id: string, agreementId: string) { return this.change(id, "Agreement removed", (s) => keep(edit.withAgreementRemoved(s, agreementId))); }

  addTerm(id: string, draft: TermInput) { return this.changeGlossary(id, "Term added", (g) => edit.withTerm(g, draft)); }
  /** Replaces what the draft carries; the entry fields a draft has no field for (kind, aliases, origin, anchor, the adopted term, ...) stay. */
  updateTerm(id: string, termId: string, draft: TermInput) {
    return this.changeGlossary(id, "Term updated", (g) => ({ glossary: withEntryFieldsKept(g, edit.withUpdatedTerm(g, termId, draft), termId), value: undefined }));
  }
  /** Adopts the source entry as an own entry and resolves to its id; an entry adopted already is kept and its id returned. */
  adoptTerm(id: string, sourceId: string, entry: GlossaryTerm) {
    return this.changeGlossary(id, "Term adopted", (g) => {
      const glossary = adoptSuggestion(g, sourceId, entry, newTermId(g));
      const own = glossary.terms.find((term) => term.source?.paperId === sourceId && term.source.termId === entry.id);
      return { glossary, value: own?.id };
    });
  }
  /** Records a hidden stub under the concept key, so its suggestion group stops showing. */
  hideSuggestion(id: string, key: string, label: string) {
    return this.changeGlossary(id, "Suggestion hidden", (g) => ({ glossary: hideSuggestion(g, key, label, newTermId(g)), value: undefined }));
  }
  /** Sets the patched fields; an adopted entry records them as overridden. */
  overrideTerm(id: string, termId: string, patch: TermPatch) {
    return this.changeGlossary(id, "Term overridden", (g) => {
      if (!g.terms.some((term) => term.id === termId)) { throw new Error(`Term ${termId} is not in this glossary.`); }
      return { glossary: overrideEntry(g, termId, patch), value: undefined };
    });
  }
  removeTerm(id: string, termId: string) {
    return this.changeGlossary(id, "Term removed", (g) => ({ glossary: edit.withTermRemoved(g, termId), value: undefined }));
  }

  private async change<T>(id: string, action: string, apply: (space: Space) => edit.Edited<T>): Promise<T> {
    await requireSpaceId(this.ctx, id, action);
    const { value, written } = await updateSpace(this.ctx, id, action, apply);
    this.remember(written);
    return value;
  }

  private async changeGlossary<T>(id: string, action: string, apply: (glossary: Glossary) => { glossary: Glossary; value: T }): Promise<T> {
    await requireSpaceId(this.ctx, id, action);
    const value = await updateGlossary(this.ctx, id, action, apply);
    this.notify();
    return value;
  }

  private remember(written: ReadySpace): void {
    const others = this.spaces.filter((result) => idOf(result) !== written.space.id);
    this.spaces = [...others, written].sort((a, b) => idOf(a).localeCompare(idOf(b)));
    this.notify();
  }

  private notify(): void {
    this.listeners.emit();
  }
}
