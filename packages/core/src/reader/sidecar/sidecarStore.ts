// Defines the per-paper sidecar and the stores over it: the on-disk store and the in-memory preview store.
import { KeyedQueue } from "../../async/index.js";
import { isReaderThemeRef, normalizeReaderView, type ReaderThemeRef, type ReaderView, type Annotation, ANNOTATION_COLORS, type AnnotationColor, type AnnotationPosition } from "../../model/index.js";
import { normalizeReadingPosition, type ReadingState } from "./readingState.js";
import type { ILogger, SidecarPort } from "../../ports/index.js";
import { normalizePdfText } from "../../text/index.js";

// Defines the per-paper sidecar (data.json: annotations, theme, reading position, view mode) every app reads and writes.
// INVARIANT: every app reads and writes the same data.json, so the format must not drift.

export interface PaperSidecar {
  annotations: Annotation[];
  /** A preset name or `custom:<id>`; a custom ref whose theme is gone reads as auto without rewriting the file. */
  theme: ReaderThemeRef;
  /** Last reading position; absent until the paper has been opened in the reader. */
  reading?: ReadingState;
  /** Scroll and spread mode; absent until the reader changes them. Kept apart from `reading`, which position saves replace whole. */
  view?: ReaderView;
  /** Annotations the user removed, so a stale copy of the file cannot bring them back. Absent when there are none. */
  deleted?: DeletedAnnotation[];
}

interface DeletedAnnotation {
  id: string;
  /** ISO time of the deletion, comparable with an annotation's `updatedAt`. */
  deletedAt: string;
}

/** How long a deletion marker is kept; a stale copy older than this is assumed not to exist. */
const DELETION_MARKER_DAYS = 90;

function isDeletionMarker(value: unknown): value is DeletedAnnotation {
  if (!value || typeof value !== "object") { return false; }
  const marker = value as Record<string, unknown>;
  return typeof marker["id"] === "string" && typeof marker["deletedAt"] === "string"
    && Number.isFinite(Date.parse(marker["deletedAt"]));
}

/**
 * @returns the markers deleted within `DELETION_MARKER_DAYS` before `now`.
 */
function removeStaleDeletionMarkers(markers: DeletedAnnotation[], now: string): DeletedAnnotation[] {
  const cutoff = new Date(Date.parse(now) - DELETION_MARKER_DAYS * 86_400_000).toISOString();
  return markers.filter((m) => m.deletedAt >= cutoff);
}

/**
 * @returns the sidecar of a paper that has never been opened.
 */
export function createEmptyPaperSidecar(): PaperSidecar {
  return { annotations: [], theme: "auto" };
}

/**
 * Defensive normalization so a corrupt or hand-edited sidecar never throws and never half-applies.
 * @returns clean PaperSidecar; unknown or malformed fields fall back to their defaults.
 */
export function normalizePaperSidecar(parsed: unknown): PaperSidecar {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) { return createEmptyPaperSidecar(); }
  const obj = parsed as Record<string, unknown>;
  // An entry of the retired type `note` is neither read nor rewritten: notes live in notes.qmd now.
  const annotations = Array.isArray(obj["annotations"])
    ? (obj["annotations"].filter(
        (a) => a && typeof a === "object" && typeof (a as Annotation).id === "string" && (a as { type?: unknown }).type !== "note",
      ) as Annotation[])
    : [];
  const theme = isReaderThemeRef(obj["theme"]) ? obj["theme"] : "auto";
  const data: PaperSidecar = { annotations, theme };
  const reading = normalizeReadingPosition(obj["reading"]);
  if (reading) { data.reading = reading; }
  const view = normalizeReaderView(obj["view"]);
  if (view) { data.view = view; }
  const deleted = Array.isArray(obj["deleted"]) ? obj["deleted"].filter(isDeletionMarker).map(({ id, deletedAt }) => ({ id, deletedAt })) : [];
  if (deleted.length > 0) { data.deleted = deleted; }
  return data;
}

/**
 * The exact bytes both extensions write: fixed key order, two-space indent, `reading`, `view` and `deleted` omitted until set,
 * markers sorted by id so two devices holding the same markers write the same bytes.
 * @returns the JSON text of the sidecar.
 */
export function serializePaperSidecar(data: PaperSidecar): string {
  const payload: PaperSidecar = { annotations: data.annotations, theme: data.theme };
  if (data.reading) { payload.reading = data.reading; }
  if (data.view) { payload.view = { scroll: data.view.scroll, spread: data.view.spread }; }
  if (data.deleted && data.deleted.length > 0) { payload.deleted = [...data.deleted].sort((a, b) => a.id.localeCompare(b.id)); }
  return JSON.stringify(payload, null, 2);
}

/**
 * The order the reader lists annotations in: by page, then by creation time.
 * @returns a negative number when `a` comes first, positive when `b` does, 0 when they tie.
 */
export function compareAnnotations(a: Annotation, b: Annotation): number {
  return a.pageNumber - b.pageNumber || a.createdAt.localeCompare(b.createdAt);
}

/** Loads, modifies and saves the per-paper sidecar, serializing the work per paper. */

/**
 * Throws when the page number is not a positive integer.
 */
function validatePageNumber(pageNumber: number): void {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    throw new Error(`Invalid page number: ${pageNumber}. Must be a positive integer`);
  }
}

/**
 * @returns the color, typed; throws for anything outside ANNOTATION_COLORS.
 */
function validateAnnotationColor(color: string): AnnotationColor {
  if (!ANNOTATION_COLORS.includes(color as AnnotationColor)) {
    throw new Error(`Invalid annotation color: ${color}. Must be one of: ${ANNOTATION_COLORS.join(", ")}`);
  }
  return color as AnnotationColor;
}

/**
 * @returns a position whose x, y, width and height are normalized to the page (0..1); throws otherwise.
 */
export function checkAnnotationPosition(pos: unknown): AnnotationPosition {
  if (!pos || typeof pos !== "object" || Array.isArray(pos)) {
    throw new Error("Position must be an object with x, y, width, height");
  }
  const p = pos as Record<string, unknown>;
  const { x, y, width, height } = p;
  if (typeof x !== "number" || typeof y !== "number" || typeof width !== "number" || typeof height !== "number") {
    throw new Error("Position fields x, y, width, height must be numbers");
  }
  if (x < 0 || y < 0 || width <= 0 || height <= 0 || x > 1 || y > 1 || x + width > 1 || y + height > 1) {
    throw new Error("Position values must be normalized (0.0-1.0) and width/height must be positive");
  }
  return { x, y, width, height };
}

/** A highlight to import: the same fields `addHighlight` takes, plus the dates the source gave it. */
export interface ImportedAnnotation { pageNumber: number; content: string; color: string; position?: unknown; style?: "underline" | undefined; createdAt: string; updatedAt: string }

export interface PaperSidecarStoreOptions {
  now?: () => string;
  newId?: () => string;
  /** Receives a warning when a sidecar cannot be parsed and loads as empty. */
  logger?: ILogger;
}

/**
 * Load-modify-save over one sidecar per paper. Every mutator of a paper runs in a per-paper queue: the reader saves the
 * reading position while scrolling, and without serialization a position write racing an annotation write drops one.
 */
export class PaperSidecarStore {
  private readonly queue = new KeyedQueue();
  private readonly now: () => string;
  private readonly newId: () => string;
  private readonly logger: ILogger | undefined;

  constructor(private readonly port: SidecarPort, options: PaperSidecarStoreOptions = {}) {
    this.now = options.now ?? (() => new Date().toISOString());
    this.newId = options.newId ?? (() => globalThis.crypto.randomUUID());
    this.logger = options.logger;
  }

  /**
   * @returns the paper's sidecar, or empty data when it is absent or unreadable.
   */
  async load(paperId: string): Promise<PaperSidecar> {
    return (await this.read(paperId)).data;
  }

  // `unreadable` is the raw text of a file that exists but did not parse, which a write would destroy.
  private async read(paperId: string): Promise<{ data: PaperSidecar; unreadable: string | null }> {
    const text = await this.port.read(paperId);
    if (text === null) { return { data: createEmptyPaperSidecar(), unreadable: null }; }
    try {
      return { data: normalizePaperSidecar(JSON.parse(text) as unknown), unreadable: null };
    } catch (error) {
      void this.logger?.log("WARN", "sidecar", "Sidecar is not valid JSON; loading it as empty", { paperId, error: String(error) });
      return { data: createEmptyPaperSidecar(), unreadable: text };
    }
  }

  // A truncated or conflict-marked file loads as empty; keep its text aside before the first write replaces it.
  private async preserveUnreadable(paperId: string, text: string): Promise<void> {
    const suffix = this.now().replace(/[^0-9A-Za-z-]/g, "");
    try {
      if (!this.port.preserveUnreadable) {
        void this.logger?.log("WARN", "sidecar", "This sidecar port cannot keep a copy of an unreadable sidecar; it is being overwritten", { paperId });
        return;
      }
      await this.port.preserveUnreadable(paperId, text, suffix);
      void this.logger?.log("WARN", "sidecar", "Kept a copy of the unreadable sidecar before overwriting it", { paperId, suffix });
    } catch (error) {
      // Not being able to keep a copy must not stop the user from annotating.
      void this.logger?.error("sidecar", error, { paperId, action: "preserve unreadable sidecar" });
    }
  }

  private async mutate<T>(paperId: string, change: (data: PaperSidecar) => T | null): Promise<T | null> {
    return this.queue.run(paperId, async () => {
      const { data, unreadable } = await this.read(paperId);
      const result = change(data);
      if (result !== null) {
        if (data.deleted) { data.deleted = removeStaleDeletionMarkers(data.deleted, this.now()); }
        if (unreadable !== null) { await this.preserveUnreadable(paperId, unreadable); }
        await this.port.write(paperId, serializePaperSidecar(data));
      }
      return result;
    });
  }

  /**
   * @returns the paper's annotations, by page then creation time.
   */
  async getAnnotations(paperId: string): Promise<Annotation[]> {
    return [...(await this.load(paperId)).annotations].sort(compareAnnotations);
  }

  /**
   * Validates: known color, positive integer page, non-empty text, normalized position. The text is stored as prose (`normalizePdfText`).
   * @returns the stored highlight.
   */
  async addHighlight(
    paperId: string,
    pageNumber: number,
    content: string,
    color: string,
    position?: unknown,
    style?: "underline",
  ): Promise<Annotation> {
    const at = this.now();
    const annotation = this.buildHighlight(paperId, { pageNumber, content, color, position, style, createdAt: at, updatedAt: at });
    await this.mutate(paperId, (data) => { data.annotations.push(annotation); return annotation; });
    return annotation;
  }

  /**
   * Appends several highlights in one write, each with the dates it came with; validated like `addHighlight`, and nothing is
   * written when any entry is invalid. Existing annotations stay as they are.
   * @returns the stored highlights, in input order
   */
  async importAnnotations(paperId: string, entries: readonly ImportedAnnotation[]): Promise<Annotation[]> {
    if (entries.length === 0) { return []; }
    const annotations = entries.map((entry) => this.buildHighlight(paperId, entry));
    await this.mutate(paperId, (data) => { data.annotations.push(...annotations); return annotations; });
    return annotations;
  }

  private buildHighlight(paperId: string, entry: ImportedAnnotation): Annotation {
    const color = validateAnnotationColor(entry.color);
    validatePageNumber(entry.pageNumber);
    if (!entry.content.trim()) { throw new Error("Highlight content cannot be empty"); }
    const position = entry.position === undefined ? undefined : checkAnnotationPosition(entry.position);
    // Key order is the on-disk contract (library-format.md), so every app writes the same bytes.
    return {
      id: this.newId(), paperId, type: "highlight", pageNumber: entry.pageNumber, content: normalizePdfText(entry.content), color,
      ...(position ? { position } : {}),
      ...(entry.style ? { style: entry.style } : {}),
      createdAt: entry.createdAt, updatedAt: entry.updatedAt,
    };
  }

  /**
   * Changes an annotation's text, its colour, or both; its box, style and dates of creation stay.
   * @returns the updated annotation; throws when the content is empty, the colour unknown or the id unknown.
   */
  async updateAnnotation(paperId: string, id: string, changes: { content?: string | undefined; color?: AnnotationColor | undefined }): Promise<Annotation> {
    const { content } = changes;
    if (content !== undefined && !content.trim()) { throw new Error("Annotation content cannot be empty"); }
    const color = changes.color === undefined ? undefined : validateAnnotationColor(changes.color);
    const updated = await this.mutate(paperId, (data) => {
      const index = data.annotations.findIndex((a) => a.id === id);
      if (index === -1) { return null; }
      const next: Annotation = { ...data.annotations[index]!, ...(content !== undefined ? { content } : {}), ...(color ? { color } : {}), updatedAt: this.now() };
      data.annotations[index] = next;
      return next;
    });
    if (!updated) { throw new Error(`Annotation not found: ${id}`); }
    return updated;
  }

  /**
   * Removing an id that does not exist is a no-op and does not rewrite the file.
   * @returns true when an annotation was removed.
   */
  async deleteAnnotation(paperId: string, id: string): Promise<boolean> {
    const removed = await this.mutate(paperId, (data) => {
      const kept = data.annotations.filter((a) => a.id !== id);
      if (kept.length === data.annotations.length) { return null; }
      data.annotations = kept;
      data.deleted = [...(data.deleted ?? []).filter((m) => m.id !== id), { id, deletedAt: this.now() }];
      return true;
    });
    return removed === true;
  }

  /**
   * @returns the paper's stored reader theme ("auto" when never chosen).
   */
  async getTheme(paperId: string): Promise<ReaderThemeRef> {
    return (await this.load(paperId)).theme;
  }

  async setTheme(paperId: string, theme: ReaderThemeRef): Promise<void> {
    await this.mutate(paperId, (data) => { data.theme = theme; return true; });
  }

  /**
   * @returns the last reading position, or null when the paper was never opened.
   */
  async getReadingState(paperId: string): Promise<ReadingState | null> {
    return (await this.load(paperId)).reading ?? null;
  }

  async setReadingState(paperId: string, reading: ReadingState): Promise<void> {
    await this.mutate(paperId, (data) => { data.reading = reading; return true; });
  }

  async setView(paperId: string, view: ReaderView): Promise<void> {
    await this.mutate(paperId, (data) => { data.view = view; return true; });
  }
}

/** The part of the store the reader host uses: reads, plus the writes a host without a library may refuse. */
export type ReaderSidecarStore = Pick<
  PaperSidecarStore,
  "load" | "getAnnotations" | "addHighlight" | "updateAnnotation" | "deleteAnnotation" | "setTheme" | "setReadingState" | "setView"
>;

// Keeps a build preview's reading position and theme in memory for the life of its panel and refuses annotation writes.

export const PREVIEW_ANNOTATION_REFUSAL = "Annotations are not saved in a build preview.";

function memoryPort(): SidecarPort {
  const files = new Map<string, string>();
  return {
    read: async (paperId) => files.get(paperId) ?? null,
    write: async (paperId, text) => { files.set(paperId, text); },
  };
}

// The controller turns the rejection into a visible notice, so a refused annotation is never dropped silently.
const refuse = (): Promise<never> => Promise.reject(new Error(PREVIEW_ANNOTATION_REFUSAL));

export function createPreviewStore(): ReaderSidecarStore {
  const store = new PaperSidecarStore(memoryPort());
  return {
    load: (id) => store.load(id),
    getAnnotations: (id) => store.getAnnotations(id),
    setTheme: (id, theme) => store.setTheme(id, theme),
    setReadingState: (id, reading) => store.setReadingState(id, reading),
    setView: (id, view) => store.setView(id, view),
    addHighlight: refuse,
    updateAnnotation: refuse,
    deleteAnnotation: refuse,
  };
}
