// Implements the shared library config over the config file in the user's config folder, and asks where the library should live on first run.
import * as os from "node:os";
import * as vscode from "vscode";

import { formatError, type ILogger, type SidebarLibraryChoice } from "@labshelf/core";
import {
  createDeviceLocalLayout,
  detectSyncFolders,
  detectLibraryFolder,
  listLibraryFolders,
  readSharedLibraryRoot,
  resolveLibraryDir,
  resolveSharedConfigPath,
  updateSharedConfig,
  type SyncFolder,
} from "@labshelf/core/node";
import type { SharedLibraryConfig } from "../location.js";

export const nodeSharedLibraryConfig: SharedLibraryConfig = {
  readRoot: () => readSharedLibraryRoot(),
  recordRoot: async (root, logger) => { await updateSharedConfig({ libraryRoot: root }, undefined, logger); },
  path: () => resolveSharedConfigPath(),
};

type FirstRunChoice =
  | { kind: "folder"; path: string; label: string; detail: string }
  | { kind: "browse"; label: string }
  | { kind: "guide"; label: string };

export function listFirstRunChoices(detected: readonly SyncFolder[], home: string): FirstRunChoice[] {
  return [
    ...listLibraryFolders(detected, home).map((folder): FirstRunChoice => ({ kind: "folder", ...folder })),
    { kind: "browse", label: "Choose a folder…" },
    { kind: "guide", label: "How to sync between computers…" },
  ];
}

export interface PickLibraryRootDeps {
  sharedLibraryConfig: SharedLibraryConfig;
  createLogger(appLogPath: string): ILogger;
}

type PickedChoice = vscode.QuickPickItem & { choice: FirstRunChoice };

async function browseForFolder(): Promise<string | undefined> {
  const folders = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: "Select library folder",
    title: "LabShelf: Choose Library Folder",
  });
  const picked = folders?.[0];
  return picked ? resolveLibraryDir(picked.fsPath) : undefined;
}

// An existing library is opened as it is, so the user never ends up with two libraries by accident.
async function confirmExistingLibrary(target: string): Promise<boolean> {
  const info = await detectLibraryFolder(target);
  if (!info.isLibrary) { return true; }
  const answer = await vscode.window.showInformationMessage(
    `Found your library with ${info.paperCount} papers. Open it?`, { modal: true }, "Open",
  );
  return answer === "Open";
}

async function record(target: string, deps: PickLibraryRootDeps): Promise<vscode.Uri | undefined> {
  const logger = deps.createLogger(createDeviceLocalLayout(target).appLogPath);
  try {
    await deps.sharedLibraryConfig.recordRoot(target, logger);
    await logger.log("INFO", "firstRun", "Library location chosen", { root: target });
    return vscode.Uri.file(target);
  } catch (error) {
    await logger.error("firstRun", error, { action: "record library root", root: target });
    await vscode.window.showErrorMessage(`LabShelf: Failed to use ${target}: ${formatError(error)}`);
    return undefined;
  }
}

// The folder a non-guide choice stands for, once the user has confirmed it; undefined when they cancelled.
async function resolveTarget(choice: Exclude<FirstRunChoice, { kind: "guide" }>): Promise<string | undefined> {
  const target = choice.kind === "folder" ? choice.path : await browseForFolder();
  return target && await confirmExistingLibrary(target) ? target : undefined;
}

async function currentChoices(): Promise<FirstRunChoice[]> {
  const home = os.homedir();
  return listFirstRunChoices(await detectSyncFolders({ home, env: process.env, platform: process.platform }), home);
}

/** @returns the chosen library root, or undefined when the user cancelled or the choice could not be saved */
export async function pickLibraryRoot(deps: PickLibraryRootDeps): Promise<vscode.Uri | undefined> {
  for (;;) {
    const items: PickedChoice[] = (await currentChoices()).map((choice) => ({
      label: choice.label, ...(choice.kind === "folder" ? { detail: choice.detail } : {}), choice,
    }));
    const picked = await vscode.window.showQuickPick(items, { title: "LabShelf: Where should your library live?" });
    if (!picked) { return undefined; }
    if (picked.choice.kind === "guide") {
      await vscode.commands.executeCommand("labshelf.syncGuide");
      continue;
    }
    const target = await resolveTarget(picked.choice);
    if (target) { return record(target, deps); }
  }
}

// The choices with the ids the sidebar sends back: the folders by position, then "browse" and "guide".
async function identifiedChoices(): Promise<{ id: string; choice: FirstRunChoice }[]> {
  let folderIndex = 0;
  return (await currentChoices()).map((choice) => ({ id: choice.kind === "folder" ? `folder:${folderIndex++}` : choice.kind, choice }));
}

/** The first-run choices as the sidebar lists them; the ids are what applyLibraryChoice takes back. */
export async function listSidebarLibraryChoices(): Promise<SidebarLibraryChoice[]> {
  return (await identifiedChoices()).map(({ id, choice }): SidebarLibraryChoice =>
    choice.kind === "folder" ? { id, label: choice.label, detail: choice.detail } : { id, label: choice.label });
}

/** Applies one choice clicked in the sidebar like the first-run quick pick would. @returns the chosen root, or undefined for the guide, a cancel, an unknown id or a failed save */
export async function applyLibraryChoice(id: string, deps: PickLibraryRootDeps): Promise<vscode.Uri | undefined> {
  const choice = (await identifiedChoices()).find((c) => c.id === id)?.choice;
  if (!choice) { return undefined; }
  if (choice.kind === "guide") {
    await vscode.commands.executeCommand("labshelf.syncGuide");
    return undefined;
  }
  const target = await resolveTarget(choice);
  return target ? record(target, deps) : undefined;
}
