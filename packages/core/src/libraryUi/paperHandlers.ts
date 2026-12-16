// Answers the library UI's paper changes shared by every host (tags, note, move, remove, the detail pane) over the LibraryUiHost port each app builds.
import type { PaperRecord } from "../model/index.js";
import { formatError } from "../errors/index.js";
import { checkCiteKey, type PaperFieldsPatch } from "../library/index.js";
import { countCiteKeyUses, formatRenameNotice, renameCiteKeyUses, type CiteKeyRenameIo } from "./citeKeyRename.js";
import { createCellRuns, unsupportedNoteFileReply, type CellLanguage, type CellRequest, type NoteFileReply, type NoteFileRequest, type PaperNotesStore, type RunCellPort } from "../qmd/index.js";
import type { MathRequest, MathResult } from "../qmd/compute/index.js";
import { paperNoteKey } from "./paperEvalMath.js";
import type { HostToUi, PaperDetails, PaperNoteView } from "./protocol/index.js";
import { deriveCleanTags, formatKeptFieldNotice, moveNotice, removeNotice, titleResolver, trashNotice, type BatchError } from "./copy.js";

/** What the shared paper handlers need from the app hosting the library UI. */
export interface LibraryUiHost {
  /** The records of `ids` that exist, in the order given. */
  papers(ids: readonly string[]): Promise<readonly PaperRecord[]>;
  post(message: HostToUi): void | Promise<void>;
  notice(kind: "info" | "ok" | "error", text: string): void;
  /** Pushes the library to the UI again after a change; a no-op where the library pushes its own changes. */
  refresh(): Promise<void>;
  /** `add` and `remove` are already trimmed. */
  editTags(ids: readonly string[], add: string[], remove: string[]): Promise<{ failed: readonly BatchError[] }>;
  /** Writes the hand-edited fields of one paper (metadata.yaml and bib.bib); throws when it cannot. */
  setFields?(id: string, patch: PaperFieldsPatch): Promise<void>;
  /** Every paper of the library, for the cite key's uniqueness; without it a cite key change is refused. */
  library?(): Promise<readonly PaperRecord[]>;
  /** The IO that counts and rewrites a cite key's uses; undefined (or absent) where the host cannot, and only the key changes. */
  citeKeyRename?(): CiteKeyRenameIo | undefined;
  /** The paper notes; a host without it serves read-only notes. */
  readonly notes?: PaperNotesStore;
  trashPapers(papers: readonly PaperRecord[]): Promise<{ done: readonly string[]; failed: readonly BatchError[] }>;
  /** Sets (`trashed`) or clears the in-app Trash marker of the papers; their folders stay. */
  setTrashed(papers: readonly PaperRecord[], trashed: boolean): Promise<{ done: readonly string[]; failed: readonly BatchError[] }>;
  movePapers(ids: readonly string[], target: string): Promise<{ done: readonly string[]; failed: readonly BatchError[] }>;
  /** The folder name a move notice shows, or undefined for the library root. */
  folderName(target: string): string | undefined;
  details(paper: PaperRecord): Promise<PaperDetails>;
  /** Runs a note's code cell; absent means the host has no runner and the notes show no Run button. */
  readonly runCell?: RunCellPort;
  /** Restarts one note's process for a language; absent where the host has no runner. */
  readonly restartCell?: (noteKey: string, language: CellLanguage) => Promise<void>;
  /** Evaluates or checks one piece of prose math on a note's session; absent where the host has no runner, and paper.evalMath answers a failed result. */
  readonly runMath?: (request: MathRequest, signal?: AbortSignal) => Promise<MathResult>;
  /** Installs the Python that cells run with, as the missing-python prompt asks. */
  installPython?(): void;
  /** Answers a file request of paper `paperId`'s note (its assets/ folder); absent means the pane answers that note files are not supported. */
  noteFiles?(paperId: string, request: NoteFileRequest): Promise<NoteFileReply>;
}

/** Request ids are made by each view, so one registry serves every library UI host. */
const paperRuns = createCellRuns();

export { evalPaperMath } from "./paperEvalMath.js";

export async function setPaperTags(host: LibraryUiHost, ids: readonly string[], add: readonly string[], remove: readonly string[]): Promise<void> {
  const { failed } = await host.editTags(ids, deriveCleanTags(add), deriveCleanTags(remove));
  await host.refresh();
  const first = failed[0];
  if (first) host.notice("error", formatKeptFieldNotice("tags", failed.length, first.error));
}

// The new cite key checked against the whole library, as the pane checked it; undefined when it can be used.
async function citeKeyProblem(host: LibraryUiHost, old: PaperRecord | undefined, id: string, key: string): Promise<string | undefined> {
  if (old?.citeKey === key) return undefined;
  if (!host.library) return "this app cannot check the cite key";
  return checkCiteKey(key, id, await host.library());
}

/** Answers `paper.citeKeyUses` with how many citations, files and notes use the paper's cite key; zeros where the host cannot look. */
export async function sendCiteKeyUses(host: LibraryUiHost, id: string): Promise<void> {
  const [paper] = await host.papers([id]);
  const io = paper ? host.citeKeyRename?.() : undefined;
  let uses = { citations: 0, files: 0, notes: 0 };
  if (paper && io) {
    try { uses = await countCiteKeyUses(io, paper.citeKey); } catch (error) { host.notice("error", `Could not count the uses of the cite key — ${formatError(error)}`); }
  }
  await host.post({ type: "citeKeyUses", id, ...uses });
}

/**
 * Writes the paper's edited fields, then pushes the library and the paper's details again; a failure is a notice and the
 * list shows the stored values. With `updateReferences`, a changed cite key is then rewritten in project sources, notes
 * and labshelf.yaml; the record is written first and a file that fails is named in the notice.
 */
export async function setPaperFields(host: LibraryUiHost, id: string, patch: PaperFieldsPatch, updateReferences = false): Promise<void> {
  let failure: string | undefined;
  const [old] = await host.papers([id]);
  const key = patch.citeKey ?? undefined;
  if (!host.setFields) { failure = "this app cannot edit these fields"; } else {
    try {
      const problem = key === undefined ? undefined : await citeKeyProblem(host, old, id, key);
      if (problem) throw new Error(problem);
      await host.setFields(id, patch);
    } catch (error) { failure = formatError(error); }
  }
  const io = updateReferences && !failure && old && key !== undefined && key !== old.citeKey ? host.citeKeyRename?.() : undefined;
  if (io && old && key !== undefined) {
    const library = host.library ? await host.library() : [];
    const papers = library.map((p) => (p.id === id ? { ...p, citeKey: key } : p));
    const notice = formatRenameNotice(await renameCiteKeyUses(io, old.citeKey, key, papers));
    host.notice(notice.kind, notice.text);
    await host.post({ type: "sidecarChanged", id: null });
  }
  await host.refresh();
  await sendPaperDetails(host, id);
  if (failure) host.notice("error", `The source could not be saved — ${failure}`);
}

async function changeNotes(host: LibraryUiHost, run: (notes: PaperNotesStore) => Promise<void>): Promise<boolean> {
  if (!host.notes) return false;
  try { await run(host.notes); return true; } catch (error) {
    host.notice("error", `The note could not be saved — ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

export async function addPaperNote(host: LibraryUiHost, id: string, body: string): Promise<void> {
  if (await changeNotes(host, async (notes) => { await notes.addItem(id, { body }); })) await sendPaperDetails(host, id);
}

/** Does not resend the details: the open editor holds the text. */
export async function editPaperNote(host: LibraryUiHost, id: string, itemId: string, body: string): Promise<void> {
  await changeNotes(host, (notes) => notes.editItem(id, itemId, body));
}

export async function removePaperNote(host: LibraryUiHost, id: string, itemId: string): Promise<void> {
  if (await changeNotes(host, (notes) => notes.removeItem(id, itemId))) await sendPaperDetails(host, id);
}

/** Moves paper folders under `target`; the titles in the notice are looked up after the move. */
export async function movePaperFolders(host: LibraryUiHost, ids: readonly string[], target: string): Promise<void> {
  const { done, failed } = await host.movePapers(ids, target);
  if (done.length) await host.refresh();
  const notice = moveNotice(done.length, failed, host.folderName(target), titleResolver(await host.papers(ids)));
  if (notice) host.notice(notice.kind, notice.text);
}

export async function removePapers(host: LibraryUiHost, ids: readonly string[]): Promise<void> {
  const papers = await host.papers(ids);
  const { done, failed } = await host.trashPapers(papers);
  await host.refresh();
  const notice = removeNotice(done, failed, titleResolver(papers));
  if (notice) host.notice(notice.kind, notice.text);
}

/** Moves papers to the in-app Trash (`trashed`) or restores them, then refreshes the library. */
export async function setPapersInTrash(host: LibraryUiHost, ids: readonly string[], trashed: boolean): Promise<void> {
  const papers = await host.papers(ids);
  const { done, failed } = await host.setTrashed(papers, trashed);
  await host.refresh();
  const notice = trashNotice(trashed, done, failed, titleResolver(papers));
  if (notice) host.notice(notice.kind, notice.text);
}

export async function sendPaperDetails(host: LibraryUiHost, id: string): Promise<void> {
  const [paper] = await host.papers([id]);
  if (!paper) return;
  const details = await host.details(paper);
  const notes = host.notes ? await readNoteViews(host.notes, id) : undefined;
  const canRunCells = !!(notes && host.runCell);
  const payload = notes ? { ...details, notes, ...(canRunCells ? { canRunCells } : {}) } : details;
  await host.post({ type: "details", id, details: payload, ...(canRunCells ? { canRunCells } : {}) });
}

/** Runs a note's cell, stores its output with the note, resends the details, then answers `paper.cellState`. */
export async function runPaperCell(host: LibraryUiHost, msg: { id: string; itemId: string; label: string; code: string; language: CellLanguage; requestId: string; params?: CellRequest["params"]; preview?: boolean }): Promise<void> {
  const { id, itemId, label, code, language, requestId, params, preview } = msg;
  const notes = host.notes;
  await paperRuns.run(notes ? host.runCell : undefined, { label, code, language, requestId, noteKey: paperNoteKey(id), ...(params ? { params } : {}), ...(preview ? { preview } : {}) }, {
    read: async () => {
      const item = notes ? (await notes.read(id)).segments.find((s) => s.kind === "item" && s.id === itemId) : undefined;
      return item?.kind === "item" ? item.body : undefined;
    },
    write: (body) => notes ? notes.editItem(id, itemId, body) : Promise.resolve(),
    push: () => sendPaperDetails(host, id),
    post: (state, info) => { void host.post({ type: "paper.cellState", requestId, state, ...info }); },
    preview: (result) => { void host.post({ type: "paper.cellPreview", requestId, result }); },
    fail: (error) => { host.notice("error", `The cell could not run — ${error instanceof Error ? error.message : String(error)}`); },
  });
}

/** Restarts the `language` process of the paper's notes; a host without a runner restarts nothing. */
export async function restartPaperCell(host: LibraryUiHost, msg: { id: string; language: CellLanguage }): Promise<void> {
  await host.restartCell?.(paperNoteKey(msg.id), msg.language);
}

export function cancelPaperCell(requestId: string): void {
  paperRuns.cancel(requestId);
}

export function installPaperPython(host: LibraryUiHost): void {
  host.installPython?.();
}

async function readNoteViews(store: PaperNotesStore, id: string): Promise<PaperNoteView[]> {
  const file = await store.read(id);
  return file.segments.flatMap((s) => s.kind !== "item" ? [] : [{
    id: s.id, anchor: s.attrs.find(([key]) => key === "anchor")?.[1] ?? "", body: s.body, created: s.created ?? "", author: s.author ?? "",
  }]);
}

/** Posts the host's answer to a paper note's file request, or an error reply without the hook, so the editor never waits. */
export async function answerPaperNoteFile(host: LibraryUiHost, message: { id: string; request: NoteFileRequest }, post: (reply: NoteFileReply) => void): Promise<void> {
  post(host.noteFiles ? await host.noteFiles(message.id, message.request) : unsupportedNoteFileReply(message.request));
}
