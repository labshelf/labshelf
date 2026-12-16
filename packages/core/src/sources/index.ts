/** Exports the kinds of library items, the identity each kind carries, how it is validated and compared, and the versions of a repo. */
export { SOURCE_KINDS, SOURCE_KIND_LABEL, deriveSourceEntryType, deriveSourceKind, isPaperItem, isShareableItem, isSourceKind } from "./kind.js";
export type { SourceKind } from "./kind.js";
export { DESCRIPTION_MAX_LENGTH, mergeSourceDetails, normalizeDescription, parseSourceDetails, serializeSourceDetails } from "./details.js";
export type {
  DatasetFile, DatasetSource, RepoSource, SourceDetails, TalkSource, TranscriptSource, WebSource,
} from "./details.js";
export { SOURCE_ERROR_CODES, describeSourceError } from "./errorCode.js";
export type { SourceErrorCode } from "./errorCode.js";
export { deriveRepoName, deriveSourceIdentity, deriveSourceUrl, normalizeRepoOrigin, normalizeWebUrl } from "./identity.js";
export type { SourceIdentityFields } from "./identity.js";
export { listOtherVersions } from "./versions.js";
export { createBroughtNote, planBroughtNotes } from "./bringNotes.js";
export type { AnchoredNote, BringGroup, BringNotesInput, BroughtNote, BroughtNotePlan } from "./bringNotes.js";
export { createLineCitation } from "./lineCitation.js";
export type { LineCitation } from "./lineCitation.js";
export { createTextAnchor, describeTextAnchor, findRenames, formatTextAnchor, outlineSymbols, parseTextAnchor, quoteMatches, resolveTextAnchor, restoreTextAnchor } from "./anchors/index.js";
export type {
  AnchorPlace, AnchorResolution, AnchorSearchScope, AnchorTarget, LineRange, OutlineKind, OutlineSymbol, TextAnchor, TextAnchorRef, TextQuote,
} from "./anchors/index.js";
export { parseViewerMessage } from "./viewer/guard.js";
export { createViewerController } from "./viewer/controller.js";
export type { ViewerController, ViewerControllerOptions } from "./viewer/controller.js";
export { createViewerNoteWrites } from "./viewer/port.js";
export type { ViewerHostPort, ViewerItemPort, ViewerListing, ViewerNoteWrites } from "./viewer/port.js";
export type {
  BringCandidate, HostToViewer, ViewerFailure, ViewerFile, ViewerFileContent, ViewerNote, ViewerPlace, ViewerSource, ViewerToHost, ViewerVersion,
} from "./viewer/protocol.js";
