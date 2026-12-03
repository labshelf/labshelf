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
  | { kind: "folder"; path: string; label: string; detail: string; group: "synced" | "local"; name: string }
  | { kind: "browse"; label: string }
  | { kind: "migrate"; label: string; detail: string }
  | { kind: "guide"; label: string };

export function listFirstRunChoices(detected: readonly SyncFolder[], home: string): FirstRunChoice[] {
  return [
    ...listLibraryFolders(detected, home).map((folder): FirstRunChoice => ({ kind: "folder", ...folder })),
    { kind: "browse", label: "Choose a folder…" },
    { kind: "migrate", label: "Coming from Zotero, Mendeley or Paperpile?", detail: "Choose where your LabShelf library goes, then bring your papers in." },
    { kind: "guide", label: "How to sync between computers…" },
  ];
}

export interface PickLibraryRootDeps {
  sharedLibraryConfig: SharedLibraryConfig;
  createLogger(appLogPath: string): ILogger;
  /** Starts the library import a migrate choice asks for; without it labshelf.importLibrary runs right away. */
  startImport?(): Promise<void>;
}

async function runImportCommand(): Promise<void> {
  await vscode.commands.executeCommand("labshelf.importLibrary");
}

/**
 * Holds the import of a migrate choice made before the import commands exist (the first-run pick runs during
 * activation, before they are registered) and runs it once commandsRegistered is called; after that, start runs it at once.
 */
export function createPendingImport(run: () => Promise<void> = runImportCommand): {
  start(): Promise<void>;
  commandsRegistered(onError: (error: unknown) => void): void;
} {
  let registered = false;
  let pending = false;
  return {
    start: async () => {
      if (registered) { await run(); } else { pending = true; }
    },
    commandsRegistered: (onError) => {
      registered = true;
      if (!pending) { return; }
      pending = false;
      run().catch(onError);
    },
  };
}

type PickedChoice = vscode.QuickPickItem & { choice: FirstRunChoice };
type PickItem = PickedChoice | vscode.QuickPickItem;

const GROUP_TEXT = { synced: "Synced across your computers", local: "This computer only" } as const;
const BROWSE_LABEL ="Choose another folder…";
const GUIDE_LABEL = "How do I sync between computers?";

function separator(label: string): vscode.QuickPickItem {
  return { label, kind: vscode.QuickPickItemKind.Separator };
}

// The quick pick rows: the folders under a heading per group (a group without folders has none), then the other ways.
function pickItems(choices: readonly FirstRunChoice[]): PickItem[] {
  const items: PickItem[] = [];
  for (const group of ["synced", "local"] as const) {
    const folders = choices.filter((c): c is Extract<FirstRunChoice, { kind: "folder" }> => c.kind === "folder" && c.group === group);
    if (folders.length === 0) { continue; }
    items.push(separator(GROUP_TEXT[group]));
    for (const choice of folders) {
      items.push({ label: `${group === "synced" ? "$(cloud)" : "$(home)"} ${choice.name}`, description: choice.label, choice });
    }
  }
  items.push(separator(""));
  for (const choice of choices) {
    if (choice.kind === "browse") { items.push({ label: `$(folder-opened) ${BROWSE_LABEL}`, choice }); }
    else if (choice.kind === "migrate") { items.push({ label: choice.label, detail: choice.detail, choice }); }
    else if (choice.kind === "guide") { items.push({ label: `$(question) ${GUIDE_LABEL}`, choice }); }
  }
  return items;
}

const isChoiceItem = (item: PickItem | undefined): item is PickedChoice => item !== undefined && "choice" in item;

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

async function record(target: string, deps: PickLibraryRootDeps, logger: ILogger): Promise<vscode.Uri | undefined> {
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

// Records the confirmed folder; a migrate choice then starts the import over the library it just chose.
async function recordChoice(choice: FirstRunChoice, target: string, deps: PickLibraryRootDeps): Promise<vscode.Uri | undefined> {
  const logger = deps.createLogger(createDeviceLocalLayout(target).appLogPath);
  const root = await record(target, deps, logger);
  if (root && choice.kind === "migrate") { startImport(deps, logger); }
  return root;
}

// Not awaited: the import waits on the person's answers while the chosen library opens, and its failure never undoes the choice.
function startImport(deps: PickLibraryRootDeps, logger: ILogger): void {
  const run = async (): Promise<void> => { await (deps.startImport ?? runImportCommand)(); };
  run().catch((error: unknown) => { void logger.error("firstRun", error, { action: "import library" }); });
}

async function currentChoices(): Promise<FirstRunChoice[]> {
  const home = os.homedir();
  return listFirstRunChoices(await detectSyncFolders({ home, env: process.env, platform: process.platform }), home);
}

/** @returns the chosen library root, or undefined when the user cancelled or the choice could not be saved */
export async function pickLibraryRoot(deps: PickLibraryRootDeps): Promise<vscode.Uri | undefined> {
  for (;;) {
    const items = pickItems(await currentChoices());
    const picked: PickItem | undefined = await vscode.window.showQuickPick(items, {
      title: "LabShelf: Choose where to keep your papers",
      placeHolder: "Your PDFs and notes go in this folder. You can move it later.",
      matchOnDescription: true,
    });
    if (!isChoiceItem(picked)) { return undefined; }
    if (picked.choice.kind === "guide") {
      await vscode.commands.executeCommand("labshelf.syncGuide");
      continue;
    }
    const target = await resolveTarget(picked.choice);
    if (target) { return recordChoice(picked.choice, target, deps); }
  }
}

// The choices with the ids the sidebar sends back: the folders by position, then "browse", "migrate" and "guide".
async function identifiedChoices(): Promise<{ id: string; choice: FirstRunChoice }[]> {
  let folderIndex = 0;
  return (await currentChoices()).map((choice) => ({ id: choice.kind === "folder" ? `folder:${folderIndex++}` : choice.kind, choice }));
}

/** The first-run choices as the sidebar lists them; the ids are what applyLibraryChoice takes back. */
/** The sidebar's extra link to the sync guide's browser section: an addition to the folder, offered after the choices, not one of them. */
const BROWSER_CHOICE: SidebarLibraryChoice = { id: "browser", label: "Also open it from any browser (Cloudflare)" };

export async function listSidebarLibraryChoices(): Promise<SidebarLibraryChoice[]> {
  return [...(await identifiedChoices()).map(({ id, choice }): SidebarLibraryChoice => {
    switch (choice.kind) {
      case "folder": return choice.group === "local" ? { id, label: "Keep it local", detail: choice.label, role: "local" } : { id, label: choice.name, detail: choice.label, role: "place" };
      case "migrate": return { id, label: choice.label };
      case "browse": return { id, label: "Or choose a folder…", role: "browse" };
      case "guide": return { id, label: GUIDE_LABEL };
    }
  }), BROWSER_CHOICE];
}

/** Applies one choice clicked in the sidebar like the first-run quick pick would. @returns the chosen root, or undefined for the guide, a cancel, an unknown id or a failed save */
export async function applyLibraryChoice(id: string, deps: PickLibraryRootDeps): Promise<vscode.Uri | undefined> {
  if (id === BROWSER_CHOICE.id) {
    await vscode.commands.executeCommand("labshelf.syncGuide");
    return undefined;
  }
  const choice = (await identifiedChoices()).find((c) => c.id === id)?.choice;
  if (!choice) { return undefined; }
  if (choice.kind === "guide") {
    await vscode.commands.executeCommand("labshelf.syncGuide");
    return undefined;
  }
  const target = await resolveTarget(choice);
  return target ? recordChoice(choice, target, deps) : undefined;
}
