// Builds the Tools settings for VS Code: the core tools service over the shared providers (LabShelf's R included), the caches this extension and the open library keep,
// Reveal through the system's file manager, a VS Code terminal for the Wolfram ID sign-in, and the lookup of each notes-cell program under the path settings and stored choice.
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";

import { createToolsPortHost, EPRINT_CACHE_DIR, type ILogger, type SettingsTabStatus, type ToolId, type ToolsPort } from "@labshelf/core";
import {
  createManagedPix2texProvider, createSharedPythonProvider, createSharedToolDrivers, createToolsService, downloadVerified, resolveSharedToolsDir, runCancellable, isToolChoiceUnmet, locatePreferredTool, locateTool, type PythonProvider, type ToolCacheLocation, type ToolChoiceUnmet,
} from "@labshelf/core/node";

/** The OS cache folder Typst keeps downloaded packages in. PLATFORM: each OS has its own cache root. */
function typstPackagesDir(): string {
  const home = os.homedir();
  if (process.platform === "darwin") return path.join(home, "Library", "Caches", "typst", "packages");
  if (process.platform === "win32") return path.join(process.env["LOCALAPPDATA"] || path.join(home, "AppData", "Local"), "typst", "packages");
  return path.join(process.env["XDG_CACHE_HOME"] || path.join(home, ".cache"), "typst", "packages");
}

/** The caches of this extension, plus those of the open library when one is open. None holds user data; `words.txt` (the user's words) is kept. */
function cacheLocations(context: vscode.ExtensionContext, libraryRoot: () => string | undefined): ToolCacheLocation[] {
  const storage = context.globalStorageUri.fsPath;
  const caches: ToolCacheLocation[] = [
    { id: "typstFonts", label: "Typst fonts", description: "Fonts downloaded for Typst projects.", path: path.join(storage, "typst", "fonts") },
    { id: "typstPackages", label: "Typst packages", description: "Packages your Typst projects import, shared with the Typst program.", path: typstPackagesDir() },
    { id: "dictionaries", label: "Downloaded dictionaries", description: "Spelling dictionaries downloaded on request. Your own words are kept.", path: path.join(storage, "dictionaries"), keep: ["words.txt"] },
    { id: "ocr", label: "OCR language data", description: "Language data for reading scanned PDFs, downloaded again on first use.", path: path.join(storage, "ocr-cache") },
  ];
  const root = libraryRoot();
  if (root) {
    caches.push(
      { id: "arxiv", label: "arXiv sources", description: "arXiv e-print sources fetched to read equations, in this library.", path: path.join(root, EPRINT_CACHE_DIR) },
      { id: "templatesCommunity", label: "Community templates", description: "The community template catalog and its thumbnails, in this library.", path: path.join(root, ".research", "templates", "community") },
      { id: "templatesUniverse", label: "Typst Universe templates", description: "The Typst Universe catalog and its thumbnails, in this library.", path: path.join(root, ".research", "templates", "universe") },
    );
  }
  return caches;
}

const PATH_SETTINGS: ReadonlyArray<[ToolId, string]> = [["python", "cells.pythonPath"], ["r", "cells.rscriptPath"], ["wolfram", "cells.wolframscriptPath"]];

/** The ToolsPort the Settings tab's Tools and Caches cards read, built once per extension. */
export function createVscodeToolsPort(context: vscode.ExtensionContext, logger: ILogger, libraryRoot: () => string | undefined): ToolsPort & { dispose(): void } {
  const env = process.env;
  const platform = process.platform;
  const homeDir = os.homedir();
  const shared = { env, platform, homeDir, logger, fetchImpl: fetch };
  const toolsDir = resolveSharedToolsDir(env, platform, homeDir);
  const python = createSharedPythonProvider(shared);
  const pix2tex = createManagedPix2texProvider({
    root: path.join(toolsDir, "pix2tex"), platform, arch: process.arch, python, run: runCancellable, logger,
    download: (url, sha256, signal) => downloadVerified(url, sha256, fetch, signal),
  });
  const drivers = createSharedToolDrivers({ toolsDir, env, platform, homeDir, logger, python, pix2tex });
  const service = createToolsService({
    toolsDir, drivers, logger,
    overrides: () => Object.fromEntries(PATH_SETTINGS.map(([id, key]) => [id, vscode.workspace.getConfiguration().get<string>(`labshelf.${key}`)?.trim() ?? ""])),
    caches: () => cacheLocations(context, libraryRoot),
    reveal: async (target) => { await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(target)); },
    openTerminal: async (name, executable, args) => { vscode.window.createTerminal({ name, shellPath: executable, shellArgs: args }).show(); },
  });
  return createToolsPortHost({ ...service, toolsDir, forget: service.forgetVersions });
}

// --- Notes-cell programs ---

type CellLanguage = "python" | "mathematica" | "r";

/** The managed Python of the cell hosts, LabShelf's copy when the stored choice asks for it. */
let cellPython: PythonProvider | undefined;

/** Records the managed Python the cell hosts built, so lookups under a LabShelf choice find it. */
export function setCellPython(python: PythonProvider): void {
  cellPython = python;
}

/** The tool and path setting of a cell language. */
function cellToolSetting(language: CellLanguage): { tool: "python" | "wolframscript" | "Rscript"; setting: string; override: string | undefined } {
  const [tool, setting] = language === "python" ? ["python", "pythonPath"] as const
    : language === "mathematica" ? ["wolframscript", "wolframscriptPath"] as const : ["Rscript", "rscriptPath"] as const;
  return { tool, setting, override: vscode.workspace.getConfiguration("labshelf.cells").get<string>(setting)?.trim() || undefined };
}

/** Finds python, wolframscript or Rscript under the stored choice of copy; the path setting is read at each call, and an empty one searches. */
function locateCellTool(language: CellLanguage): Promise<string | ToolChoiceUnmet | undefined> {
  const { tool, override } = cellToolSetting(language);
  return locatePreferredTool(tool, { ...(override ? { override } : {}), ...(cellPython ? { python: cellPython } : {}) });
}

/**
 * The tool a new cell process launches, read at each launch so a changed setting applies to the next process (after Restart).
 * A set path that is not a file is an error the run shows, never a silent switch to another interpreter; a chosen copy that is missing is passed on as ToolChoiceUnmet.
 */
export async function launchCellTool(language: CellLanguage): Promise<string | ToolChoiceUnmet | undefined> {
  const { setting, override } = cellToolSetting(language);
  const found = await locateCellTool(language);
  if (override && !isToolChoiceUnmet(found) && found !== override) throw new Error(`labshelf.cells.${setting} is set to ${override}, which is not a file. Correct it or clear it in Settings.`);
  return found;
}

const CELL_TOOLS: Readonly<Record<string, CellLanguage>> = { "cells.pythonPath": "python", "cells.rscriptPath": "r", "cells.wolframscriptPath": "mathematica" };

/** Where the program of a path setting is, in words, for Settings: a cell language's tool, or the Python of pix2tex when one is set. */
export async function describeTool(id: string): Promise<SettingsTabStatus | undefined> {
  const override = vscode.workspace.getConfiguration().get<string>(`labshelf.${id}`)?.trim() ?? "";
  const language = CELL_TOOLS[id];
  const found = language ? await locateCellTool(language) : override ? await locateTool("python", { override, env: {} }) : undefined;
  if (isToolChoiceUnmet(found)) return { text: found.message, tone: "error" };
  // A cell language's run stops at a wrong path (launchCellTool); pix2tex's Python still falls back.
  if (override !== "" && found !== override) return { text: `Nothing found at ${override}${found && !language ? `; ${found} is used instead` : ""}`, tone: "error" };
  if (found) return { text: override ? `Found ${found}` : `Found ${found} automatically`, tone: "ok" };
  if (!language) return { text: "Uses LabShelf's own pix2tex, installed when first needed, or a Python on PATH that has it", tone: "idle" };
  return { text: language === "python" ? "No Python found; LabShelf offers to install its own when a cell first runs" : "Not found on this computer", tone: "idle" };
}
