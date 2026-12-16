// The messages between the source viewer page and its host: the pinned files of one source, the user's notes on their lines, and bringing notes from another version.
import type { LineRange } from "../anchors/index.js";
import type { BringGroup } from "../bringNotes.js";
import type { SourceErrorCode } from "../errorCode.js";
import type { SourceKind } from "../kind.js";

export interface ViewerVersion { id: string; commit: string; tag?: string; year?: string }

/** The source the page shows. `commit`, `origin`, `otherVersions` and `updatable` are for repositories. */
export interface ViewerSource {
  id: string;
  kind: SourceKind;
  title: string;
  citeKey: string;
  commit?: string;
  origin?: string;
  tag?: string;
  capturedAt?: string;
  otherVersions: ViewerVersion[];
  updatable: boolean;
}

export interface ViewerFile { path: string; bytes: number }

/** A note on lines. `attached` is false when the pinned text is not the text the note was written on. */
export interface ViewerNote {
  id: string;
  path: string;
  lines: LineRange;
  symbol?: string;
  body: string;
  author?: string;
  created?: string;
  attached: boolean;
}

export interface ViewerFailure { code: SourceErrorCode; error: string }

export type ViewerFileContent =
  | { status: "text"; text: string }
  | { status: "binary" | "too-large" | "missing" }
  | ({ status: "failed" } & ViewerFailure);

export interface ViewerPlace { path: string; lines: LineRange }

/** One note of the other version and where its text is in this one. `oldText` and `newText` are the lines themselves; `caution` says why a place is not certain. */
export interface BringCandidate {
  noteId: string;
  group: BringGroup;
  body: string;
  from: ViewerPlace;
  to?: ViewerPlace;
  candidates: ViewerPlace[];
  oldText?: string;
  newText?: string;
  preselected: boolean;
  alreadyBrought: boolean;
  caution?: string;
}

/** A request carries a `requestId`, and its answer carries the same one. In `bring.apply`, `to` is one of the places the plan offered, confirmed by the user. */
export type ViewerToHost =
  | { type: "ready" }
  | { type: "file.read"; requestId: string; path: string }
  | { type: "note.add"; requestId: string; path: string; lines: LineRange; body: string }
  | { type: "note.edit"; requestId: string; noteId: string; body: string }
  | { type: "note.delete"; requestId: string; noteId: string }
  | { type: "citation.copy"; requestId: string; path: string; lines: LineRange }
  | { type: "commit.copy"; requestId: string }
  | { type: "snapshot.fetch"; requestId: string }
  | { type: "update.check"; requestId: string }
  | { type: "version.open"; id: string }
  | { type: "link.open"; url: string }
  | { type: "bring.plan"; requestId: string; fromId: string }
  | { type: "bring.apply"; requestId: string; fromId: string; notes: { noteId: string; to: ViewerPlace }[] };

/** `source` answers `ready` and is sent again when the files arrive after a fetch; `notes` follows it and every change of the notes file. */
export type HostToViewer =
  | { type: "source"; source: ViewerSource; files: ViewerFile[]; truncated: boolean; startPath?: string; unavailable?: ViewerFailure }
  | { type: "notes"; notes: ViewerNote[] }
  | { type: "file.content"; requestId: string; path: string; content: ViewerFileContent }
  | { type: "done"; requestId: string }
  | { type: "failed"; requestId: string; error: string }
  | { type: "update.result"; requestId: string; changed: boolean; commit: string; tag?: string }
  | { type: "bring.plan.result"; requestId: string; fromId: string; candidates: BringCandidate[]; searchedAll: boolean };
