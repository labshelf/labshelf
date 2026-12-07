// Decides where the library lives for the user: why no folder is in use, a re-check, the pick of a folder on disk, the Helper and the trial.
import type { ILogger } from "@labshelf/core";
import { attachPickedDir, refreshFromFiles, refreshStoredLibraryLocation, startTrialLibrary, type LibraryLocation } from "../libraryFileSystem";
import { runsOnSite } from "../../platform/extensionPort";
import { sendPickedDirChange, writePickedDir } from "../pickedDir";

/** A location without a folder or the Mirror: the trial store or none yet. */
export type BrowserSource = Exclude<LibraryLocation, { kind: "folder" | "mirror" }>;

export function describeSourceReason(source: BrowserSource): string {
  if (source.kind === "trial") return "This is the trial library, kept in this browser. Move it to a folder to keep it safe.";
  switch (source.reason) {
    case "not-chosen": return "No folder is chosen yet.";
    case "helper-unavailable": return "LabShelf Helper is not running or not paired with this browser, so its folder cannot be opened.";
  }
}

export async function refreshLibraryLocation(logger: ILogger): Promise<LibraryLocation> {
  const source = await refreshStoredLibraryLocation();
  await logger.log("INFO", "library.libraryLocation", "library source rechecked", { kind: source.kind });
  if (source.kind === "folder") await refreshFromFiles(logger);
  return source;
}

/** PLATFORM: Chromium browsers open folders on disk; Firefox does not, so there the only folder is the Helper's. */
export const canPickFolder = (): boolean => typeof window.showDirectoryPicker === "function";

/** PLATFORM: the Helper serves folders to the site only (the site Helper client), and every browser can reach it there. */
export const canUseHelper = (): boolean => runsOnSite();

/** PLATFORM: the trial store lives on the site: the origin's private file system where the browser has one, else IndexedDB. */
export const canUseTrial = (): boolean => runsOnSite();

/** Starts the trial library in this page; it is chosen elsewhere once it holds files. */
export async function startTrial(logger: ILogger): Promise<LibraryLocation> {
  const source = await startTrialLibrary();
  await logger.log("INFO", "library.libraryLocation", "trial library started");
  return source;
}

/** Opens the folder picker for the library folder; needs a click. @returns undefined when the user closes the picker */
export async function askLibraryDirectory(): Promise<FileSystemDirectoryHandle | undefined> {
  try {
    // The id makes the picker open where the user picked last time.
    return await window.showDirectoryPicker!({ id: "labshelf-library", mode: "readwrite" });
  } catch (err) {
    if ((err as { name?: unknown }).name === "AbortError") return undefined;
    throw err;
  }
}

/** Needs a click. @returns undefined when the user closes the picker */
export async function pickLibraryFolder(logger: ILogger): Promise<LibraryLocation | undefined> {
  const handle = await askLibraryDirectory();
  if (!handle) return undefined;
  await writePickedDir(handle);
  sendPickedDirChange();
  const source = await attachPickedDir();
  await logger.log("INFO", "library.libraryLocation", "library folder picked", { name: handle.name });
  await refreshFromFiles(logger);
  return source;
}
