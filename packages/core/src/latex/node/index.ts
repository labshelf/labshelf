/** Exports the Node side of the LaTeX domain: finding programs, verified downloads, archive unpacking, the shared managed-tools folder and lock, the managed TeX with its providers and installers, the pinned single-program tool installer, and running biber for latexmk, and running a LaTeX build with its previews. */
export { findExecutable, envValue, subdirs } from "./systemTex.js";
export { downloadVerified, extractArchive } from "./verify.js";
export { resolveSharedToolsDir, withToolLock, isToolLocked, findManagedTex, readTexLiveYear, createManagedTexProvider, TexInstallError, createSharedTexProvider } from "./managedTex.js";
export type { ToolsDirLockOptions, ManagedTex, ManagedTexKind, ManagedTexProvider, ManagedTexProviderOptions, TexInstaller, TexProgress, SharedTexProviderOptions } from "./managedTex.js";
export { deriveProgressFraction, runTexTool, TEX_MODULE, createTexLiveProfile, createTlmgr, isRollover, TlmgrError, installTexLive, installTinyTex, resolveManagedTexDir, withStagingDir, findSingleTopDir, removeQuarantine } from "./texInstallers.js";
export type { TexToolRun, Tlmgr, TexInstallDeps, TexInstallRun, RunFile } from "./texInstallers.js";
export { findBiberAssetsInFolder, runBiber } from "../biber/node/index.js";
export { BuildCancelled, ProcessTimedOut, runCancellable, createKillSwitch } from "./run.js";
export type { CancellableOptions, RunOutcome, KillSwitch } from "./run.js";
export { createPinnedToolProvider, findPinEntry } from "./pinnedTool.js";
export { readToolPreferences, readToolPreference, writeToolPreference, TOOL_PREFERENCES_FILE } from "./toolPreferences.js";
export type { ToolPreferences } from "./toolPreferences.js";
export type { PinnedTool, PinnedToolEntry, PinnedToolOptions, PinnedToolProvider, PinnedToolStatus } from "./pinnedTool.js";
export { runLatexBuild } from "./build.js";
export type { LatexBuildRequest } from "./build.js";
export { readSectionBuildStates, writeSectionBuildStatePackage } from "./preview.js";
export { readDeckPageMap, writePageMarksPackage } from "./pageMarks.js";
