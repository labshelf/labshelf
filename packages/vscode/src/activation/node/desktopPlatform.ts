// Builds the desktop platform: Node adapters, the Node Writing registrations, the library flows over the user's disk, the sharing host and the cell hosts.
import * as vscode from "vscode";
import { provideSettingsDesktop } from "../settingsPanel.js";

import { registerLibraryImportCommands } from "../../command/node/libraryImportCommands.js";
import { registerCollab } from "../../collab/node/index.js";
import { applyLibraryChoice, listSidebarLibraryChoices, nodeSharedLibraryConfig, offerLibraryMove, runMoveLibraryCommand } from "../../library/node/index.js";
import { createPendingImport } from "../../library/node/sharedLibraryConfig.js";
import { registerShareLinks } from "../../share/node/index.js";
import { sharingWebviews } from "../../share/index.js";
import { createVscodeShareHost, serveShareOn } from "../../share/node/index.js";
import { createSessionLogger, createVscodeTex, registerCheckCommand, registerLatexBuild } from "../../writing/build/node/index.js";
import { registerDeckExport } from "./exportDeck.js";
import { registerRegenerateFigure } from "../../writing/projects/node/index.js";
import { createOutputSourceHost } from "../../writing/outputs/node/index.js";
import { registerAddExistingFolder, registerTypstLanguage, type RegisterPlatformWriting } from "../../writing/projects/index.js";
import { registerTemplates } from "../../writing/templates/node/index.js";
import { registerTypstBuild } from "../../writing/typst/node/index.js";
import { registerCompareVersionsCommand, registerProjectHistory } from "../../writing/history/node/index.js";
import { createNodeDictionaryStore, createStylePreviewHandler } from "../../writing/sourceEditor/node/index.js";
import type { CellHosts, ExtensionPlatform } from "../extensionPlatform.js";
import { createVsCodeEquationPort, postFetch, type EquationPortDeps, type Pix2texHost } from "../../equations/equationPort.js";
import { createAiSettingsStoreOnce } from "../../ai/aiSettingsStore.js";
import { aiKeyRecordsFile, createAiKeyHost, createPix2texHost } from "./desktopAiHosts.js";
import { createVsCodePaperObjects } from "../../library/index.js";
import { registerNativeHostCommands } from "./nativeHost/index.js";
import * as os from "node:os";
import * as path from "node:path";
import { FileProjectVersionStore, Logger, cellTimeoutMs, createAiVisionTableReader, createProjectContent, formatError, type EquationPort, type ICellRunner, type ILogger, type ReaderHostPorts, type RunCellPort, type SettingsTabStatus } from "@labshelf/core";
import {
  mergeText,
  NodeLibraryFileSystem,
  nodePathOps,
  NodePdfOpener,
  exportWithPandoc,
  createSharedPandocProvider,
  createNodeSidecarPort,
  createNodePaperNotesPort,
  createNodeReaderThemesPort,
  createNodeEditorPrefsPort,
  createDeviceLocalLayout,
  openAiStorage,
  resolveConflictCopy,
  resolveProjectConflictCopy,
  scanLibraryConflicts,
  createProjectWriteTracking,
  FileLogSink,
  createNodeCellRunner,
  noteWorkingDir,
  createSharedPythonProvider,
  locateTool,
  type PythonProvider,
  readRootPageMap,
  createNodePaperPdf,
} from "@labshelf/core/node";
import {
  createOcrEngine,
  createTextLayerBuilder,
  hostPdfjs,
  findPdfjs,
} from "../../reader/node/index.js";
import type { HostAdapters } from "../hostAdapters.js";

/** Registers the Writing commands and builds that need Node: figures, external project folders, LaTeX and Typst builds, checks, version compare, the project history and the template gallery. */
export const registerNodeWriting: RegisterPlatformWriting = ({ context, host, projects, activeSource, figures, previews, diagnostics, reader, onFindings, includeOnlyTarget }) => {
  const output = vscode.window.createOutputChannel("LabShelf Figures");
  context.subscriptions.push(output);
  registerRegenerateFigure({ context, host, figures, output });
  registerDeckExport(context, { logger: createSessionLogger(host) });
  registerAddExistingFolder({ context, host, projects });
  const tex = createVscodeTex(host);
  const latex = registerLatexBuild({ context, host, tex, projects, previews, diagnostics, ...(includeOnlyTarget && { includeOnlyTarget }) });
  const typst = registerTypstBuild({ context, host, tex, projects, previews, diagnostics, hasPreview: (folder) => previews.hasPreview(folder) });
  const builders = { latex, typst: typst.builds };
  registerCheckCommand({ context, host, projects, builders, pdfjs: hostPdfjs, ...(onFindings && { onFindings }) });
  registerCompareVersionsCommand({ context, host, tex, projects, builders, pdfjs: hostPdfjs, reader });
  registerTemplates({ context, host, tex, projects, builders });
  registerTypstLanguage({ context, logger: createSessionLogger(host), projects });
  const history = registerProjectHistory({ context, host, projects, activeSource });
  return {
    builders, history, stylePreview: (deps) => createStylePreviewHandler({ ...deps, tex, typst: typst.compiler }),
    readPageMap: async (project, root, logger) => await readRootPageMap(project, root, projects.data, logger),
  };
};

/** Builds the extension's logger: the rotating app.log file, with the extension host console as the fallback channel when the sink fails. */
export function createExtensionLogger(appLogPath: string): ILogger {
  return new Logger([new FileLogSink(appLogPath)], {
    onSinkError: (error, entry) => {
      console.error("LabShelf: failed to write a log entry", { module: entry.module, message: entry.message, error });
    },
  });
}

export function createNodeAdapters(context: vscode.ExtensionContext): HostAdapters {
  const fs = new NodeLibraryFileSystem();
  return {
    paths: nodePathOps,
    fs,
    uriOf: (target) => vscode.Uri.file(target),
    createLogger: createExtensionLogger,
    pdfOpener: new NodePdfOpener(hostPdfjs),
    pdfjs: hostPdfjs,
    createPdfTextServices: (logger) => {
      const ocr = createOcrEngine(context, logger);
      return { ocr, textLayerBuilder: createTextLayerBuilder(ocr) };
    },
    createSidecarPort: createNodeSidecarPort,
    createPaperNotesPort: createNodePaperNotesPort,
    createReaderThemesPort: createNodeReaderThemesPort,
    createEditorPrefsPort: createNodeEditorPrefsPort,
    openAiStorage,
    textMerge: mergeText,
    deviceLayout: createDeviceLocalLayout,
    createProjectWriteTracking: (root, logger) => createProjectWriteTracking(fs, root, logger),
    createProjectData: (logger, deviceDirs, projectFs) => createProjectContent({ fs: projectFs, path: nodePathOps, logger, deviceDirs }),
    scanLibraryConflicts: (root, logger) =>
      scanLibraryConflicts(root, new FileProjectVersionStore(fs, nodePathOps, createDeviceLocalLayout(root).mergeBasesDir), logger,
        (file) => { void vscode.window.showInformationMessage(`Combined changes from another device in ${path.basename(file)}.`); }),
    resolveConflictCopy: (copy, resolution, logger, root) => {
      if (resolution === "mergeAutomatically" || resolution === "notAVersion") {
        const store = new FileProjectVersionStore(fs, nodePathOps, createDeviceLocalLayout(root).mergeBasesDir);
        return resolveProjectConflictCopy(copy, resolution, { root, store, logger });
      }
      return resolveConflictCopy(copy, resolution, logger, createProjectWriteTracking(fs, () => root, logger));
    },
    convertDocument: exportWithPandoc,
    pandoc: (logger) => createSharedPandocProvider({ env: process.env, platform: process.platform, homeDir: os.homedir(), logger, fetchImpl: fetch }),
    sharedLibraryConfig: nodeSharedLibraryConfig,
    reader: { locatePdfjs: findPdfjs, isMac: process.platform === "darwin" },
  };
}

export function createDesktopPlatform(context: vscode.ExtensionContext): ExtensionPlatform {
  const adapters = createNodeAdapters(context);
  let pix2tex: Pix2texHost | undefined;
  // Built by the first reader or Settings, with the logger of the library open then.
  const pix2texHost = (logger: ILogger): Pix2texHost => (pix2tex ??= createPix2texHost(context, logger));
  const store = createAiSettingsStoreOnce(context);
  const ai = createAiKeyHost(store);
  // A choice can be made before the import commands are registered, so a migrate choice waits for them.
  const pendingImport = createPendingImport();
  const libraryChoiceDeps = { ...adapters, startImport: pendingImport.start };
  return {
    adapters,
    registerWriting: registerNodeWriting,
    browseLibraryRoot: () => applyLibraryChoice("browse", libraryChoiceDeps),
    libraryChoices: { list: listSidebarLibraryChoices, choose: (id) => applyLibraryChoice(id, libraryChoiceDeps) },
    afterSavedLibraryOpened: offerLibraryMove,
    createCellHosts,
    // One pix2tex runner for the extension, built on the first call (it keeps that call's logger): its worker process is shared by every reader and stops with the extension.
    createEquationPort: (deps: EquationPortDeps): EquationPort => createVsCodeEquationPort({ ...deps, pix2tex: pix2texHost(deps.logger), ai }),
    // The crops run pdf.js on the native canvas in this process; tables read from an image use the same AI settings as equations.
    createPaperObjects: (deps) => createVsCodePaperObjects({
      ...deps, pdf: createNodePaperPdf(hostPdfjs), readImages: async () => (await store.read()).readImages,
      tableVision: (logger) => createAiVisionTableReader({ settings: () => store.read(), credentials: ai.credentials, fetch: postFetch, logger }),
    }),
    createDictionaries: createNodeDictionaryStore,
    createOutputSources: (extensionContext, logger) => {
      const output = vscode.window.createOutputChannel("LabShelf Outputs");
      const host = createOutputSourceHost({ globalState: extensionContext.globalState, workspaceState: extensionContext.workspaceState, output, logger });
      extensionContext.subscriptions.push(output, host);
      return host;
    },
    registerPlatformCommands: (extensionContext, controller, projects, spaces) => {
      extensionContext.subscriptions.push(vscode.commands.registerCommand("labshelf.moveLibrary", () => runMoveLibraryCommand(controller)));
      // Keys are added in the AI category of Settings, by connection.
      extensionContext.subscriptions.push(vscode.commands.registerCommand("labshelf.setAiApiKey", () => ai.addKey()));
      provideSettingsDesktop({
        status: describeTool,
        records: aiKeyRecordsFile,
        pix2tex: () => {
          const logger = controller.currentServices()?.logger;
          return pix2tex ?? (logger ? pix2texHost(logger) : undefined);
        },
      });
      registerNativeHostCommands(extensionContext, adapters);
      // Importing a library reads Zotero's database and the person's folders and zips from disk, so only the desktop host has it.
      registerLibraryImportCommands(extensionContext, () => controller.require());
      const collab = registerCollab(extensionContext, controller, projects, spaces);
      const sharing = createVscodeShareHost(controller, collab, collab.logger);
      registerShareLinks(extensionContext, controller, sharing);
      extensionContext.subscriptions.push(sharingWebviews.serve((webview) => serveShareOn(webview, sharing, collab.logger)));
      // Registered last by startExtension, so every command the import uses (the list tab, the preview answers) exists now.
      pendingImport.commandsRegistered((error) => {
        const logger = controller.currentServices()?.logger;
        if (logger) { void logger.error("firstRun", error, { action: "import library" }); } else { console.error("LabShelf: the library import failed", error); }
      });
    },
  };
}

const MODULE = "qmd/runCell";
const PREVIEW_TIMEOUT_MS = 20_000;

/** The shared Python and the cell runner built once, as the ports the note hosts run cells and install Python through. */
function createCellHosts(context: vscode.ExtensionContext, logger: ILogger): CellHosts {
  const python = createSharedPythonProvider({ env: process.env, platform: process.platform, homeDir: os.homedir(), logger, fetchImpl: fetch });
  // The bundle copies the driver beside extension.js.
  const out = path.join(context.extensionPath, "out");
  const drivers = { python: path.join(out, "cellDriver.py"), mathematica: path.join(out, "cellDriver.wl"), r: path.join(out, "cellDriver.R") };
  const runner = createNodeCellRunner({ python, drivers, logger, locate: locateCellTool });
  // Deactivation stops every cell process the runner started.
  context.subscriptions.push({ dispose: () => runner.dispose() });
  return {
    runCell: createRunCellPort(runner),
    restartCell: (noteKey, language) => runner.restart(noteKey, language),
    variables: (noteKey, language) => runner.variables?.(noteKey, language) ?? Promise.resolve({ state: "none" }),
    installPython: createInstallPython(python, logger),
  };
}

/** Finds python, wolframscript or Rscript; the path setting is read at each launch, so a change applies to the next process, and an empty one searches. */
function locateCellTool(language: "python" | "mathematica" | "r"): Promise<string | undefined> {
  const [tool, setting] = language === "python" ? ["python", "pythonPath"] as const
    : language === "mathematica" ? ["wolframscript", "wolframscriptPath"] as const : ["Rscript", "rscriptPath"] as const;
  const override = vscode.workspace.getConfiguration("labshelf.cells").get<string>(setting)?.trim();
  return locateTool(tool, override ? { override } : {});
}

const CELL_TOOLS: Readonly<Record<string, "python" | "mathematica" | "r">> = { "cells.pythonPath": "python", "cells.rscriptPath": "r", "cells.wolframscriptPath": "mathematica" };

/** Where the program of a path setting is, in words, for Settings: a cell language's tool, or the Python of pix2tex when one is set. */
async function describeTool(id: string): Promise<SettingsTabStatus | undefined> {
  const override = vscode.workspace.getConfiguration().get<string>(`labshelf.${id}`)?.trim() ?? "";
  const language = CELL_TOOLS[id];
  const found = language ? await locateCellTool(language) : override ? await locateTool("python", { override, env: {} }) : undefined;
  if (override !== "" && found !== override) return { text: `Nothing found at ${override}${found ? `; ${found} is used instead` : ""}`, tone: "error" };
  if (found) return { text: override ? `Found ${found}` : `Found ${found} automatically`, tone: "ok" };
  if (!language) return { text: "Uses LabShelf's own pix2tex, installed when first needed, or a Python on PATH that has it", tone: "idle" };
  return { text: language === "python" ? "No Python found; LabShelf offers to install its own when a cell first runs" : "Not found on this computer", tone: "idle" };
}

/**
 * @returns the port the core hosts run cells through: the runner in the note file's folder (else the first workspace folder, else the temp folder),
 * with the `labshelf.cells.timeoutSeconds` limit read at each run, or a shorter one for a preview.
 * Its `runMath` evaluates prose math in the same runner, in the session of the request's note key.
 */
function createRunCellPort(runner: ICellRunner): RunCellPort & { runMath?: NonNullable<ReaderHostPorts["runMath"]> } {
  const runCell: RunCellPort = (request, signal) => {
    const cwd = noteWorkingDir(request.noteKey) ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.tmpdir();
    const timeoutMs = request.preview ? PREVIEW_TIMEOUT_MS : cellTimeoutMs(vscode.workspace.getConfiguration("labshelf.cells").get<unknown>("timeoutSeconds"));
    return runner.run(request, { cwd, signal, timeoutMs });
  };
  const runMath = runner.runMath;
  if (!runMath) { return runCell; }
  return Object.assign(runCell, { runMath: (request: Parameters<typeof runMath>[0], signal?: AbortSignal) => runMath.call(runner, request, signal) });
}

/** @returns an installer of the shared Python that shows its progress; a second call while one runs does nothing. Nothing re-runs after it. */
function createInstallPython(python: PythonProvider, logger: ILogger): () => void {
  let installing = false;
  return () => {
    if (installing) { return; }
    installing = true;
    void installWithProgress(python, logger).finally(() => { installing = false; });
  };
}

async function installWithProgress(python: PythonProvider, logger: ILogger): Promise<void> {
  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Installing Python for LabShelf cells" }, async (progress) => {
      let reported = 0;
      await python.install((message, fraction) => {
        const done = Math.round((fraction ?? reported / 100) * 100);
        progress.report({ message, increment: Math.max(0, done - reported) });
        reported = Math.max(reported, done);
      });
    });
    void vscode.window.showInformationMessage("Python is installed. Press Run again on the cell.");
  } catch (error) {
    await logger.error(MODULE, error, { step: "install python" });
    void vscode.window.showErrorMessage(`Python could not be installed — ${formatError(error)}`);
  }
}
