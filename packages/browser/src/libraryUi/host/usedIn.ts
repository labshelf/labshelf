/**
 * The detail pane's Used in lists for the browser page: the projects that cite a paper, the notes that link to it and the Spaces that hold it.
 * The note index and the backlinks are built on the first request and kept; a change to what they read rebuilds them after a pause, and the UI
 * is told to ask again only when the lists came out different.
 */
import {
  collectNoteTexts, deriveNoteUses, deriveSpaceUses, indexNoteLinks, formatError,
  type BacklinkMap, type CiteKeyRenameIo, type ILogger, type NoteLinkIndex, type NoteRef, type NoteSource, type PaperRecord, type PaperUses, type SpaceReadResult,
} from "@labshelf/core";

/** What the lists read and what the notes open in; the page supplies it. */
export interface UsedInSource {
  notes: NoteSource;
  /** The citations of the page's projects by cite key. */
  backlinks(): Promise<BacklinkMap>;
  spaces(): readonly SpaceReadResult<unknown>[];
  /** False hides the section: the page cannot open projects (its Projects are not loaded). */
  available(): boolean;
  /** Calls `listener` when a paper's notes, a project, a Space or the library may have changed; returns the stop function. */
  watch(listener: () => void): () => void;
  /** Opens a project file in an editor tab, at the zero-based `line` when given. */
  openProjectFile(project: string, file: string, line?: number): void;
  /** What renaming a cite key counts and rewrites, but the paper notes, which the host adds; absent where only the key changes. */
  citeKeyRename?(): Omit<CiteKeyRenameIo, "paperNotes">;
}

export interface UsedIn {
  /** The lists of the paper; undefined where the page cannot answer the open messages. */
  of(paper: PaperRecord): Promise<PaperUses | undefined>;
  dispose(): void;
}

/** How long changes are gathered before the lists are built again. */
const USED_IN_REBUILD_MS = 1000;

interface Built { index: NoteLinkIndex; backlinks: BacklinkMap }

/** @param changed called when a rebuild gave other lists than the ones last shown */
export function createUsedIn(source: UsedInSource, log: ILogger, changed: () => void, delayMs: number = USED_IN_REBUILD_MS): UsedIn {
  let built: Promise<Built> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const build = async (): Promise<Built> => ({
    index: indexNoteLinks(await collectNoteTexts(source.notes)),
    backlinks: await source.backlinks(),
  });
  const signature = (value: Built): string => JSON.stringify([[...value.index], [...value.backlinks], source.spaces()]);
  const rebuild = async (previous: Promise<Built>): Promise<void> => {
    const before = await previous.then(signature, () => undefined);
    const next = build();
    built = next;
    const after = await next.then(signature, (error: unknown) => { void log.error("libraryUi/usedIn", error, { action: "rebuild", message: formatError(error) }); return undefined; });
    if (after !== undefined && after !== before) changed();
  };
  // Nothing is built before the first request, so a change before it costs nothing.
  const stop = source.watch(() => {
    if (!built) return;
    const previous = built;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; void rebuild(previous); }, delayMs);
  });
  return {
    async of(paper) {
      if (!source.available()) return undefined;
      let ready: Built;
      try {
        ready = await (built ??= build());
      } catch (error) {
        built = undefined;
        void log.error("libraryUi/usedIn", error, { action: "build", message: formatError(error) });
        return undefined;
      }
      return {
        projects: [...ready.backlinks.get(paper.citeKey) ?? []],
        notes: deriveNoteUses(ready.index, paper.citeKey, paper.id),
        spaces: deriveSpaceUses(source.spaces(), paper.id),
      };
    },
    dispose() { stop(); if (timer !== undefined) clearTimeout(timer); },
  };
}

export interface NoteTargets {
  openProjectFile(project: string, file: string, line?: number): void;
  openSpace(id: string, tab: "papers" | "notes"): void;
  openPaperNotes?: ((id: string) => void) | undefined;
}

/** Opens the note a Used in row names: a paper's notes, a project note file or the notes of a Space. */
export function openNote(ref: NoteRef, targets: NoteTargets): void {
  switch (ref.kind) {
    case "paper": targets.openPaperNotes?.(ref.id); return;
    case "project": targets.openProjectFile(ref.id, ref.file); return;
    // The Space's notes tab lists its notes; a note has no tab of its own on this page.
    case "space": targets.openSpace(ref.id, "notes"); return;
  }
}
