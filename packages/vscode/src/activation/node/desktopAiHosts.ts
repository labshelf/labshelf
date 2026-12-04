// The desktop's AI hosts: the AI settings and keys the reader's AI source reads, pix2tex over the managed install or a system Python, and the
// machine-wide record of the apps that hold an AI key.
import * as vscode from "vscode";
import * as os from "node:os";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { formatError, normalizeAiKeyRecords, resolveAiUse, AI_DEFAULT_VISION_MODELS, type AiKeyRecords, type EquationPort, type ILogger } from "@labshelf/core";
import {
  BuildCancelled, createManagedPix2texProvider, createPix2texRunner, createPix2texSource, createSharedPythonProvider, deviceAiKeyRecordsPath, downloadVerified,
  locateTool, PIX2TEX_PIN, pix2texPlatform, readOptionalFile, resolveSharedToolsDir, runCancellable, writeFileAtomic, type Pix2texProvider, type Pix2texRunner,
} from "@labshelf/core/node";
import type { AiKeyHost, Pix2texHost } from "../../equations/equationPort.js";
import type { AiSettingsStore } from "../../ai/aiSettingsStore.js";

/**
 * The reader's AI host over the app's AI settings: the AI method is usable when it is off (nothing to offer) or resolves to a connection;
 * adding a key opens the AI category of Settings.
 */
export function createAiKeyHost(store: AiSettingsStore): AiKeyHost {
  return {
    credentials: store.credentials,
    settings: () => store.read(),
    usable: () => {
      const { settings, keys } = store.cached();
      return !settings.readImages.ai || typeof resolveAiUse(settings, settings.readImages, (id) => keys.includes(id), AI_DEFAULT_VISION_MODELS) !== "string";
    },
    addKey: async () => {
      await vscode.commands.executeCommand("labshelf.settings", "ai");
      return false;
    },
  };
}

/** The machine-wide AI key records (provider, app, date; never a key), in the device state folder shared with LabShelf Helper. */
export const aiKeyRecordsFile = {
  async read(): Promise<AiKeyRecords> {
    const text = await readOptionalFile(deviceAiKeyRecordsPath()).catch(() => undefined);
    if (text === undefined) return { records: [] };
    try { return normalizeAiKeyRecords(JSON.parse(text)); } catch { return { records: [] }; }
  },
  async write(records: AiKeyRecords): Promise<void> {
    const file = deviceAiKeyRecordsPath();
    await fs.mkdir(path.dirname(file), { recursive: true });
    await writeFileAtomic(file, `${JSON.stringify(records, null, 2)}\n`);
  },
};

const PIX2TEX_MODULE = "equations/pix2tex";
const CAN_IMPORT_TIMEOUT_MS = 60_000;

/** LabShelf's managed pix2tex in the shared tools folder; build it once per extension and pass it to the pix2tex host and the Tools port. */
export function createManagedPix2tex(logger: ILogger): Pix2texProvider {
  const python = createSharedPythonProvider({ env: process.env, platform: process.platform, homeDir: os.homedir(), logger, fetchImpl: fetch });
  return createManagedPix2texProvider({
    root: path.join(resolveSharedToolsDir(process.env, process.platform, os.homedir()), "pix2tex"),
    platform: process.platform, arch: process.arch, python, run: runCancellable, logger,
    download: (url, sha256, signal) => downloadVerified(url, sha256, fetch, signal),
  });
}

/**
 * The pix2tex source over the setting, the managed install and a system Python, with the offer and the install of the managed one; the worker is
 * disposed with the extension. Installing here is the reader's and the AI card's shortcut; Settings > Tools installs and removes the same `managed`.
 */
export function createPix2texHost(context: vscode.ExtensionContext, logger: ILogger, managed: Pix2texProvider): Pix2texHost {
  const runner = createPix2texRunner({
    // The setting is read at each lookup, so a change applies to the next read.
    settingPython: () => vscode.workspace.getConfiguration("labshelf.equations").get<string>("pix2texPython")?.trim() || undefined,
    managed,
    locatePython: () => locateTool("python"),
    canImport: async (interpreter) => (await runCancellable(interpreter, ["-c", "import pix2tex.cli"], os.tmpdir(), new AbortController().signal, { timeoutMs: CAN_IMPORT_TIMEOUT_MS, logger })).code === 0,
    spawn: (command, args, env) => spawn(command, args, { env, stdio: "pipe", windowsHide: true }),
    logger,
  });
  context.subscriptions.push({ dispose: () => runner.dispose() });
  return {
    source: createPix2texSource(runner),
    offer: () => offerPix2tex(managed, runner),
    install: createInstallPix2tex(managed, logger),
    status: async () => ((await runner.find()) !== undefined ? "installed" : (await managed.status()) === "unsupported" ? "unsupported" : "missing"),
    read: (png) => runner.read(png),
  };
}

/** @returns "install" only when the managed install is missing and no runner finds a Python with pix2tex; "none" where there is no managed install for this platform. */
async function offerPix2tex(managed: Pix2texProvider, runner: Pix2texRunner): Promise<"install" | "none"> {
  return (await managed.status()) === "missing" && (await runner.find()) === undefined ? "install" : "none";
}

/** @returns the installer of the managed pix2tex: a cancellable progress notification titled with the download size; a second call while one runs joins it instead of starting another. */
function createInstallPix2tex(managed: Pix2texProvider, logger: ILogger): NonNullable<EquationPort["installPix2tex"]> {
  let running: Promise<boolean> | undefined;
  return (onProgress, signal) => {
    running ??= installPix2texWithProgress(managed, logger, onProgress, signal).finally(() => { running = undefined; });
    return running;
  };
}

async function installPix2texWithProgress(managed: Pix2texProvider, logger: ILogger, onProgress: (message: string, fraction?: number) => void, outer?: AbortSignal): Promise<boolean> {
  const key = pix2texPlatform(process.platform, process.arch);
  const megabytes = key === undefined ? undefined : PIX2TEX_PIN.platforms[key]?.downloadMb;
  const title = megabytes === undefined ? "Installing pix2tex for LabShelf" : `Installing pix2tex for LabShelf (about ${megabytes} MB)`;
  try {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true }, async (progress, token) => {
      const abort = new AbortController();
      const cancel = token.onCancellationRequested(() => abort.abort());
      const relay = (): void => abort.abort();
      outer?.addEventListener("abort", relay, { once: true });
      if (outer?.aborted) { abort.abort(); }
      let reported = 0;
      try {
        await managed.install((message, fraction) => {
          const done = Math.round((fraction ?? reported / 100) * 100);
          progress.report({ message, increment: Math.max(0, done - reported) });
          reported = Math.max(reported, done);
          onProgress(message, fraction);
        }, abort.signal);
      } finally {
        cancel.dispose();
        outer?.removeEventListener("abort", relay);
      }
    });
    return true;
  } catch (error) {
    if (error instanceof BuildCancelled) { return false; }
    await logger.error(PIX2TEX_MODULE, error, { step: "install pix2tex" });
    void vscode.window.showErrorMessage(`pix2tex could not be installed — ${formatError(error)}`);
    return false;
  }
}
