/** Exports the Node side of sources: adding each kind of item, the checkouts of repos, the checks on datasets and the tools agents read them with. */
import { HTTPS_TRANSPORT } from "./repoGit.js";
import { createRepoActions } from "./repos.js";
import { createSnapshotReaders } from "./snapshotFiles.js";
import { createSourceToolsOver } from "./sourceTools.js";

// createRepoActions and the transport type stay private, so no host can let git use another protocol than https.
export const { addRepo, ensureSnapshot, checkForUpdate, addVersion } = createRepoActions(HTTPS_TRANSPORT);
export const { listSnapshotFiles, readSnapshotFile } = createSnapshotReaders(ensureSnapshot);
/** The MCP tools over the library's sources. */
export const createSourceTools = createSourceToolsOver({ ensureSnapshot, listSnapshotFiles, readSnapshotFile });
export { SOURCE_TOOLS_INSTRUCTIONS } from "./sourceTools.js";
export type { SourceToolsDeps } from "./sourceReader.js";
export { addDataset, verifyDataset } from "./datasets.js";
export { addWeb } from "./web.js";
export { addTranscript } from "./transcripts.js";
export { addBook, addTalk } from "./references.js";
export { DEFAULT_SOURCE_LIMITS } from "./env.js";
export type { AddSourceOptions, AddSourceOutcome, HostLookup, SourceLimits, SourceReadEnv, SourcesEnv } from "./env.js";
export type { AddRepoInput, RepoItem, SnapshotResult, SourceUnavailable, UpdateCheck } from "./repos.js";
export type { SnapshotFile, SnapshotListing, SnapshotRead, SnapshotReadOptions } from "./snapshotFiles.js";
export type { AddDatasetInput, DatasetFileCheck, DatasetFileStatus } from "./datasets.js";
export type { AddWebInput } from "./web.js";
export type { AddTranscriptInput } from "./transcripts.js";
export type { AddBookInput, AddTalkInput } from "./references.js";
