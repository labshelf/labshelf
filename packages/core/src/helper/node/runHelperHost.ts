// Runs one helper session: the native hello on stdio, then project, build and TeX messages on the loopback socket.
// CONTRACT: documents/contracts/helper.md#transport
import { spawn } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";

import { formatError } from "../../errors/index.js";
import type { ILogger } from "../../ports/index.js";
import { MAX_PRINT_HTML_BYTES, MAX_SOCKET_MESSAGE_BYTES, PROTOCOL_VERSION, type HelperHost, type HelperPrintFailure, type TexToolchain } from "../helperMessages.js";
import { parseDeckSize, type DeckSize } from "../../decks/index.js";
import { createSharedChromiumProvider, findSystemChromium, printDeckPdf } from "../../decks/node/index.js";
import { TypstCompilerHost } from "../../typst/node/index.js";
import { createSharedTexProvider, downloadVerified, resolveSharedToolsDir, runCancellable } from "../../latex/node/index.js";
import { createManagedPix2texProvider, createPix2texRunner, type Pix2texProvider, type Pix2texRunner } from "../../equations/node/index.js";
import { bundledCellDrivers, createNodeCellRunner, createSharedPythonProvider, locatePreferredTool, locateTool, type NodeCellRunnerOptions, type PythonProvider } from "../../qmd/compute/node/index.js";
import type { HelperLogger } from "./helperPrivacy.js";
import { createProjectHandlers, createTemplatePublishHandlers, createTexInstallHandlers } from "./projectHandlers.js";
import { createBuildHandlers } from "./helperBuild.js";
import { answerHello, createHelperAnswerer, HELPER_CAPABILITIES, SITE_HELPER_CAPABILITIES, runHelperLoop, type HelloAnswer, type HelperAnswerer, type HelperHandler, type HelperHandlers, type HelperSend } from "./helperHandlers.js";
import { createLibraryProjects } from "./helperProjects.js";
import { createFrameWriter, type HelperServer } from "./helperConnection.js";
import { createOcrHandlers } from "./ocrHandlers.js";
import { createAiKeyRecordHandlers } from "./aiKeyRecordHandlers.js";
import { createSourceHandlers } from "./sourceHandlers.js";
import { createFolderRegistry, type FolderRegistry } from "./folderRegistry.js";
import { createFetchHandlers } from "./fetchHandlers.js";
import { createFsHandlers, trackWatches } from "./fsHandlers.js";
import { watchLibrary } from "../../bridge/node/hostSession.js";
import { pickFolderNative } from "../../writing/outputLinks/node/index.js";
import { createCellHandlers } from "./cellHandlers.js";
import { createHelperToolsPort, createToolsHandlers } from "./toolsHandlers.js";

const MODULE = "helper-python";

// Answers the socket's deck print messages: printPdf prints the payload HTML through Chromium and replies pdfPrinted (the PDF
// as payload) or printFailed; cancelPrint aborts a run by its request id.
// CONTRACT: documents/contracts/helper.md#messages
export interface PrintHandlerDeps { print: (html: string, size: DeckSize, signal: AbortSignal) => Promise<Uint8Array | { error: "noChromium" | "failed"; message: string }> }

const SILENT: ILogger = { log: async () => undefined, error: async () => undefined };
const NO_CHROMIUM = "No Chromium-based browser was found. Install Chrome or Chromium to export PDFs.";

/** Prints through the system Chromium, else the managed one when installed; the Helper never installs it. The page size comes from the HTML's @page rule. */
async function printWithChromium(html: string, _size: DeckSize, signal: AbortSignal): ReturnType<PrintHandlerDeps["print"]> {
  const managed = async () => {
    // status() only reads the tools folder, so the provider downloads nothing and logs nothing worth keeping.
    const status = await createSharedChromiumProvider({ env: process.env, platform: process.platform, homeDir: os.homedir(), logger: SILENT, fetchImpl: fetch }).status();
    return status.installed ? status.executable : undefined;
  };
  const chromium = await findSystemChromium(managed);
  if (!chromium) { return { error: "noChromium", message: NO_CHROMIUM }; }
  try {
    return await printDeckPdf(html, { chromium: chromium.path, signal });
  } catch (error) {
    return { error: "failed", message: formatError(error) };
  }
}

const failed = (send: HelperSend, id: string, reason: HelperPrintFailure, message: string) => send({ v: PROTOCOL_VERSION, id, type: "printFailed", reason, message });

/** printPdf and cancelPrint over one map of running prints; `deps.print` replaces the Chromium printer. */
export function createPrintHandlers(deps?: Partial<PrintHandlerDeps>): Record<"printPdf" | "cancelPrint", HelperHandler> {
  const print = deps?.print ?? printWithChromium;
  const running = new Map<string, AbortController>();
  // INVARIANT: the controller is registered before any await, because the dispatcher runs a cancelPrint without waiting for this run.
  const printPdf: HelperHandler = async (message, send, payload) => {
    if (message.type !== "printPdf") { throw new Error(`printPdf handler received ${message.type}`); }
    const { id } = message;
    const html = payload ?? new Uint8Array();
    if (html.length > MAX_PRINT_HTML_BYTES) { failed(send, id, "limit", "The deck is too large to print through LabShelf Helper."); return; }
    const size = parseDeckSize(message.size);
    if (!size) { failed(send, id, "failed", `"${message.size}" is not a deck size.`); return; }
    const controller = new AbortController();
    running.set(id, controller);
    try {
      const result = await print(new TextDecoder().decode(html), size, controller.signal).catch((error: unknown) => ({ error: "failed" as const, message: formatError(error) }));
      if (controller.signal.aborted) { failed(send, id, "failed", "Cancelled."); return; }
      if (!(result instanceof Uint8Array)) { failed(send, id, result.error, result.message); return; }
      if (result.length > MAX_SOCKET_MESSAGE_BYTES) { failed(send, id, "limit", "The PDF is too large to send through LabShelf Helper."); return; }
      send({ v: PROTOCOL_VERSION, id, type: "pdfPrinted", bytes: result.length }, result);
    } finally {
      running.delete(id);
    }
  };
  const cancelPrint: HelperHandler = (message) => {
    if (message.type !== "cancelPrint") { throw new Error(`cancelPrint handler received ${message.type}`); }
    running.get(message.requestId)?.abort();
    return Promise.resolve();
  };
  return { printPdf, cancelPrint };
}

export interface PythonHandlersOptions { python: PythonProvider; texStatus(): Promise<TexToolchain>; helperVersion: string; host: HelperHost; logger: ILogger }

export function createPythonHandlers(options: PythonHandlersOptions): { installPython: HelperHandler } {
  const { python, logger } = options;
  const installPython: HelperHandler = async (message, send) => {
    if (message.type !== "installPython") { throw new Error(`installPython handler received ${message.type}`); }
    const { id } = message;
    const onProgress = (_text: string, fraction?: number) =>
      send({ v: PROTOCOL_VERSION, id, type: "progress", phase: "python", message: "Installing Python", ...(fraction === undefined ? {} : { fraction }) });
    try {
      const status = await python.install(onProgress);
      send({
        v: PROTOCOL_VERSION, id, type: "ready", protocol: PROTOCOL_VERSION, helperVersion: options.helperVersion, host: options.host,
        tex: await options.texStatus(), python: status.state, capabilities: [...HELPER_CAPABILITIES],
      });
    } catch (error) {
      await logger.error(MODULE, error, { step: "python", id });
      send({ v: PROTOCOL_VERSION, id, type: "error", code: "python-install-failed", message: formatError(error) });
    }
  };
  return { installPython };
}

/** The `--install-python` mode of the helper binary: installs Python through `provider` and returns the process exit code; failures are reported through `write`, never thrown. */
export async function runInstallPython(provider: PythonProvider, write: (message: string) => void): Promise<number> {
  try {
    const status = await provider.install((message) => write(message));
    if (status.state !== "installed") {
      write("Python install failed: the install finished without a usable Python");
      return 1;
    }
    write(`Python ${status.version} installed`);
    return 0;
  } catch (error) {
    write(`Python install failed: ${formatError(error)}`);
    return 1;
  }
}

export interface HelperHostOptions {
  dataDir: string;
  logger: HelperLogger;
  helperVersion: string;
  /** The program running the loop, which `ready` names. */
  host: HelperHost;
  /** The process's command-line arguments; Chrome passes the caller's origin among them, Firefox the manifest path. */
  args: readonly string[];
  /** The typst.ts compiler's WASM, which each composition root locates in its own bundle. */
  typstWasm(): Promise<Uint8Array>;
  /** The program and arguments that start this helper's `--biber` mode; latexmk then runs biber's WASM build through it. Native biber when absent. */
  biber?: readonly string[];
  /** The cell driver scripts, which each composition root locates in its own bundle; beside this module when absent. */
  cellDrivers?: NodeCellRunnerOptions["drivers"];
  /** The pix2tex worker script and requirements folder, which the executable writes to disk; beside the equations module when absent. */
  pix2texFiles?: { workerScript: string; requirementsDir: string };
  /** The managed Python the helper installs and reports; the shared one when absent. */
  python?: PythonProvider;
  /** Runs after the hello opened the session. */
  afterHello?: () => void;
  /** Runs once when the page's `hello` is refused for its protocol version; the host waits for it before exiting. */
  afterVersionRejected?: () => Promise<void>;
  input?: AsyncIterable<Uint8Array>;
  output?: NodeJS.WritableStream;
}

const callerOriginIn = (args: readonly string[]) => args.find((arg) => arg.startsWith("chrome-extension://"));

/** Starts `task` on the first `run` only, logs its failure through `onError`, and lets the caller await it. */
function runOnce(task: (() => Promise<void>) | undefined, onError: (error: unknown) => Promise<void> | void) {
  let started: Promise<void> | undefined;
  return {
    run: () => { started ??= (task?.() ?? Promise.resolve()).catch(onError); },
    settled: async () => { await started; },
  };
}

/** A project id resolves to the folder of the open project, `paper:<id>` to the temp folder; anything else is unknown. */
function resolveCellCwd(scope: string, rootOf: (projectId: string) => string | undefined): string | undefined {
  return scope.startsWith("paper:") ? os.tmpdir() : rootOf(scope);
}

type LibraryProjects = ReturnType<typeof createLibraryProjects>;

/** The build handlers and the template publishing, which share one Typst compiler host factory and the optional native biber. */
function createBuildAndPublish(options: HelperHostOptions, projects: LibraryProjects, tex: ReturnType<typeof createSharedTexProvider>) {
  const { dataDir, logger } = options;
  const packageDirs = { data: path.join(dataDir, "typst-packages", "local"), cache: path.join(dataDir, "typst-packages", "cache") };
  const openTypst = (withFontDownload: <T>(run: () => Promise<T>) => Promise<T>): TypstCompilerHost =>
    new TypstCompilerHost({ wasm: options.typstWasm, fontsDir: path.join(dataDir, "typst-fonts"), packageDirs, withFontDownload });
  // PLATFORM: latexmk runs `$biber` through cmd.exe on Windows, which the POSIX-quoted command does not suit, so Windows keeps native biber.
  const biber = process.platform === "win32" ? undefined : options.biber;
  const builds = createBuildHandlers({ dataDir, logger, projects, tex, openTypst, ...(biber && { biber }) });
  const publishing = createTemplatePublishHandlers({ dataDir, logger, fetch, build: {
    logger, tex, typst: openTypst((run) => run()), ...(biber && { biber }),
  } });
  return { builds, publishing };
}

/** The cell runner over the located Python (else the managed one) and the located Wolfram and R tools, with the handlers that serve the page. */
function createCells(python: PythonProvider, projects: LibraryProjects, logger: HelperLogger, drivers: NodeCellRunnerOptions["drivers"] | undefined) {
  const runner = createNodeCellRunner({
    python, drivers: drivers ?? bundledCellDrivers(), logger,
    locate: (language) => locatePreferredTool(language === "python" ? "python" : language === "mathematica" ? "wolframscript" : "Rscript", { python }),
  });
  const cells = createCellHandlers({ runner, resolveCwd: (scope) => resolveCellCwd(scope, projects.rootOf), logger });
  return { runner, cells };
}

const CAN_IMPORT_TIMEOUT_MS = 30_000;

/** The pix2tex runner and the managed provider over the helper's shared tools folder and `python`; the system Python is tried last and no setting names one. */
function createPix2tex(python: PythonProvider, logger: HelperLogger, files: HelperHostOptions["pix2texFiles"]): { runner: Pix2texRunner; provider: Pix2texProvider } {
  const env = process.env;
  const platform = process.platform;
  const provider = createManagedPix2texProvider({
    root: path.join(resolveSharedToolsDir(env, platform, os.homedir()), "pix2tex"), platform, arch: process.arch, python,
    run: runCancellable, download: (url, sha256, signal) => downloadVerified(url, sha256, fetch, signal), logger,
    ...(files && { requirementsDir: files.requirementsDir }),
  });
  const runner = createPix2texRunner({
    settingPython: () => undefined,
    managed: provider,
    locatePython: () => locateTool("python"),
    canImport: async (executable) => (await runCancellable(executable, ["-c", "import pix2tex"], os.tmpdir(), new AbortController().signal, { timeoutMs: CAN_IMPORT_TIMEOUT_MS })).code === 0,
    spawn: (command, args, workerEnv) => spawn(command, args, { env: workerEnv, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }),
    ...(files && { workerScript: files.workerScript }),
    logger,
  });
  return { runner, provider };
}

type HelperParts = {
  projects: LibraryProjects;
  builds: ReturnType<typeof createBuildAndPublish>["builds"];
  publishing: ReturnType<typeof createBuildAndPublish>["publishing"];
  cells: ReturnType<typeof createCells>["cells"];
  pix2tex: ReturnType<typeof createPix2tex>;
  tex: ReturnType<typeof createSharedTexProvider>;
  python: PythonProvider;
  tools: ReturnType<typeof createToolsHandlers>;
};

/** The answerer that routes every helper request to the handlers of the parts built for this run. */
function createDispatcher(
  { dataDir, logger, helperVersion, host }: Pick<HelperHostOptions, "dataDir" | "logger" | "helperVersion" | "host">,
  { projects, builds, publishing, cells, pix2tex, tex, python, tools }: HelperParts,
  siteHandlers: HelperHandlers = {},
) {
  return createHelperAnswerer(
    {
      ...siteHandlers,
      ...createProjectHandlers({ dataDir, projects, forgetBuilds: builds.forget }),
      compile: builds.compile, cancel: builds.cancel,
      ...publishing.handlers,
      ...createTexInstallHandlers({ tex, helperVersion, host, logger }),
      runCell: cells.runCell, cancelCell: cells.cancelCell, restartCell: cells.restartCell, evalMath: cells.evalMath, listVariables: cells.listVariables,
      ...createPythonHandlers({ python, texStatus: () => tex.status(), helperVersion, host, logger }),
      ...createPrintHandlers(),
      ...createOcrHandlers({
        ...pix2tex,
        readyFields: async () => ({ helperVersion, host, tex: await tex.status(), python: (await python.status()).state }),
        logger,
      }),
      ...createSourceHandlers({ logger }),
      toolsRequest: tools.toolsRequest,
      ...createAiKeyRecordHandlers({ logger }),
    },
    logger,
  );
}

type HelperSession = {
  dispatcher: ReturnType<typeof createDispatcher>;
  tex: ReturnType<typeof createSharedTexProvider>;
  python: PythonProvider;
  /** Cancels the running builds and stops the template publishing. */
  stop(): void;
  /** Waits for the accepted messages, then disposes the runners and tools; `beforeProjects` runs just before the projects close. */
  finish(beforeProjects?: () => Promise<void>): Promise<void>;
};

/** The handlers only an authenticated site socket gets (helper.md#messages): siteReady and the library folder and fs messages over the shared registry. */
type SiteExtras = { handlers: HelperHandlers; stop(): void };

function createSiteExtras(options: HelperHostOptions, registry: FolderRegistry, tex: ReturnType<typeof createSharedTexProvider>, python: PythonProvider): SiteExtras {
  const { logger, helperVersion, host } = options;
  const watches = trackWatches(watchLibrary);
  const siteReady: HelperHandler = async (message, send) => {
    send({ v: PROTOCOL_VERSION, id: message.id, type: "ready", protocol: PROTOCOL_VERSION, helperVersion, host, tex: await tex.status(), python: (await python.status()).state, capabilities: [...SITE_HELPER_CAPABILITIES] });
  };
  return {
    handlers: { siteReady, ...createFsHandlers({ registry, pickFolder: () => pickFolderNative(), watch: watches.watch, logger }), ...createFetchHandlers({ logger }) },
    stop: watches.stopAll,
  };
}

/** The handlers and tools one helper run answers with; the stdio session and the site sockets share this composition. */
function createHelperSession(options: HelperHostOptions, site?: FolderRegistry): HelperSession {
  const { dataDir, logger, helperVersion, host } = options;
  const tex = createSharedTexProvider({ env: process.env, platform: process.platform, homeDir: os.homedir(), logger, fetchImpl: fetch });
  const python = options.python ?? createSharedPythonProvider({ env: process.env, platform: process.platform, homeDir: os.homedir(), logger, fetchImpl: fetch });
  const projects = createLibraryProjects({ logger });
  const { builds, publishing } = createBuildAndPublish(options, projects, tex);
  const { runner, cells } = createCells(python, projects, logger, options.cellDrivers);
  const pix2tex = createPix2tex(python, logger, options.pix2texFiles);
  const toolsPort = createHelperToolsPort({ dataDir, logger, python, pix2tex: pix2tex.provider });
  const tools = createToolsHandlers(toolsPort, logger);
  const extras = site && createSiteExtras(options, site, tex, python);
  const dispatcher = createDispatcher({ dataDir, logger, helperVersion, host }, { projects, builds, publishing, cells, pix2tex, tex, python, tools }, extras?.handlers);
  return {
    dispatcher, tex, python,
    stop: () => { extras?.stop(); builds.cancelAll(); publishing.dispose(); },
    finish: async (beforeProjects) => {
      await dispatcher.drain();
      await runner.dispose();
      pix2tex.runner.dispose();
      tools.dispose();
      toolsPort.dispose();
      await beforeProjects?.();
      await projects.closeAll();
    },
  };
}

/**
 * The answerers of the site sockets (helper.md#transport): every authenticated socket gets its own helper session, built when the
 * socket authenticates and ended by the answerer's `close` when the socket closes, so its builds, cells and projects end with it.
 * `dispose` ends every session still live.
 */
/** The site folder registry in the Helper data folder, owner-only. */
const SITE_FOLDERS_FILE = "site-folders.json";

export function createSiteAnswerers(options: HelperHostOptions): { answerer(): HelperAnswerer; dispose(): Promise<void> } {
  const live = new Set<() => Promise<void>>();
  // One registry for every site socket: a folder added on one is known to the others.
  const registry = createFolderRegistry(path.join(options.dataDir, SITE_FOLDERS_FILE));
  const end = async (session: HelperSession): Promise<void> => {
    session.stop();
    await session.finish();
  };
  return {
    answerer: () => {
      const session = createHelperSession(options, registry);
      let ending: Promise<void> | undefined;
      const close = (): Promise<void> => {
        live.delete(close);
        return (ending ??= end(session));
      };
      live.add(close);
      return { ...session.dispatcher, close };
    },
    dispose: async () => { await Promise.all([...live].map((close) => close())); },
  };
}

export async function runHelperHost(options: HelperHostOptions): Promise<void> {
  const { logger, helperVersion, host } = options;
  // INVARIANT: stdout carries frames only, so nothing in the helper may call console.log.
  const send = createFrameWriter(options.output ?? process.stdout, logger);
  const session = createHelperSession(options);
  const { dispatcher, tex, python } = session;
  let socket: HelperServer | undefined;
  const hello: HelloAnswer = async (message, reply) => {
    socket = await answerHello(message, reply, {
      helperVersion, host, texStatus: () => tex.status(), pythonStatus: () => python.status(), callerOrigin: callerOriginIn(options.args), logger, handle: dispatcher.handle,
    });
    if (socket) { options.afterHello?.(); }
    return socket !== undefined;
  };
  const rejection = runOnce(options.afterVersionRejected, (error) => logger.error("helper", error, { step: "afterVersionRejected" }));
  await logger.log("INFO", "helper", "Helper started", { version: helperVersion, host, dataDir: options.dataDir });
  try {
    await runHelperLoop(options.input ?? process.stdin, hello, send, logger, rejection.run);
  } finally {
    session.stop();
    await socket?.close();
    await session.finish(() => rejection.settled());
    await logger.log("INFO", "helper", "Input closed; helper exits");
  }
}
