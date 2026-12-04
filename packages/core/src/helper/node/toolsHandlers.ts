// Runs the Settings page's Tools and Caches cards inside LabShelf Helper: the tools port over the shared providers and the Helper's data folder caches,
// and the toolsRequest handler that tunnels every tools.* message to it and sends the port's tools.* messages back in toolsReply.
// CONTRACT: documents/contracts/helper.md#messages
// CONTRACT: documents/contracts/helper.md#data-folder
import { spawn } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";

import type { Pix2texProvider } from "../../equations/node/index.js";
import { resolveSharedToolsDir } from "../../latex/node/index.js";
import type { MessageEnd } from "../../libraryUi/protocol/index.js";
import type { ILogger } from "../../ports/index.js";
import type { PythonProvider } from "../../qmd/compute/node/index.js";
import { createToolsPortHost } from "../../tools/toolsPortHost.js";
import { serveTools, type HostToTools, type ToolsPort, type ToolsToHost } from "../../tools/toolsModel.js";
import { createSharedToolDrivers } from "../../tools/node/sharedToolDrivers.js";
import { createToolsService, type ToolCacheLocation } from "../../tools/node/toolsService.js";
import { PROTOCOL_VERSION } from "../helperMessages.js";
import type { HelperHandler, HelperSend } from "./helperHandlers.js";

const MODULE = "helper-tools";

/**
 * The parts of the Helper's data folder that are caches: build copies, Typst fonts and packages, biber's WASM tree and leftover publication snapshots.
 * INVARIANT: never `bin/`, `logs/`, `cell-drivers/` or `pix2tex/`, which the Helper needs to start or writes only at start-up.
 */
export function helperCacheLocations(dataDir: string): ToolCacheLocation[] {
  return [
    { id: "helperBuilds", label: "Helper build copies", description: "The copies LabShelf Helper builds your projects in; made again on the next build.", path: path.join(dataDir, "projects") },
    { id: "typstFonts", label: "Typst fonts", description: "Fonts downloaded for Typst projects built through LabShelf Helper.", path: path.join(dataDir, "typst-fonts") },
    { id: "typstPackages", label: "Typst packages", description: "Packages your Typst projects import, kept by LabShelf Helper.", path: path.join(dataDir, "typst-packages") },
    { id: "biberWasm", label: "Biber program files", description: "The bibliography program's files, unpacked again on the next build that needs them.", path: path.join(dataDir, "biber-wasm") },
    { id: "publishing", label: "Template publication copies", description: "Copies left by template publications that did not finish.", path: path.join(dataDir, "publishing") },
  ];
}

/** Shows a path in the file manager of the computer the Helper runs on. PLATFORM: each OS has its own command; Linux opens the folder that holds the path. */
function revealOnDesktop(target: string): Promise<void> {
  const [command, args] = process.platform === "darwin" ? ["open", ["-R", target]]
    : process.platform === "win32" ? ["explorer.exe", [`/select,${target}`]]
      : ["xdg-open", [path.dirname(target)]];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.once("error", reject);
    child.once("spawn", () => { child.unref(); resolve(); });
  });
}

export interface HelperToolsOptions {
  dataDir: string;
  logger: ILogger;
  python: PythonProvider;
  /** The Helper's pix2tex provider, which already knows where the executable wrote its requirements. */
  pix2tex: Pix2texProvider;
}

/** The ToolsPort of the Helper. No path settings reach it (they live in the browser), so each tool is found by the shared rules and preferences alone. */
export function createHelperToolsPort(options: HelperToolsOptions): ToolsPort & { dispose(): void } {
  const { logger } = options;
  const env = process.env;
  const platform = process.platform;
  const homeDir = os.homedir();
  const toolsDir = resolveSharedToolsDir(env, platform, homeDir);
  // No openTerminal: the Helper has no terminal to show, so Activate answers with the command to run.
  const drivers = createSharedToolDrivers({ toolsDir, env, platform, homeDir, logger, python: options.python, pix2tex: options.pix2tex });
  const service = createToolsService({ toolsDir, drivers, logger, caches: () => helperCacheLocations(options.dataDir), reveal: revealOnDesktop });
  return createToolsPortHost({ ...service, toolsDir, forget: service.forgetVersions });
}

/** Wraps every method of `port` so a call that throws or rejects is logged instead of escaping: serveTools does not await what it calls. */
function guardPort(port: ToolsPort, logger: ILogger): ToolsPort {
  const guarded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(port)) {
    if (typeof value !== "function") { guarded[key] = value; continue; }
    guarded[key] = (...args: unknown[]): unknown => {
      try {
        const result: unknown = (value as (...a: unknown[]) => unknown).apply(port, args);
        if (result instanceof Promise) return result.catch((error: unknown) => logger.error(MODULE, error, { call: key }));
        return result;
      } catch (error) {
        void logger.error(MODULE, error, { call: key });
        return key === "watch" ? () => undefined : Promise.resolve();
      }
    };
  }
  return guarded as unknown as ToolsPort;
}

/**
 * The toolsRequest handler: the first request starts serving the port; every request's tools.* message goes to it, and what the port posts
 * goes back as toolsReply under the id of the latest request, over the socket that sent it.
 */
export function createToolsHandlers(port: ToolsPort, logger: ILogger): { toolsRequest: HelperHandler; dispose(): void } {
  const listeners = new Set<(message: ToolsToHost) => void>();
  let reply: { send: HelperSend; id: string } | undefined;
  let stop: (() => void) | undefined;
  const end: MessageEnd<HostToTools, ToolsToHost> = {
    post: (message) => { reply?.send({ v: PROTOCOL_VERSION, id: reply.id, type: "toolsReply", message }); },
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  const toolsRequest: HelperHandler = (message, send) => {
    if (message.type !== "toolsRequest") { throw new Error(`toolsRequest handler received ${message.type}`); }
    reply = { send, id: message.id };
    stop ??= serveTools(end, guardPort(port, logger));
    for (const listener of [...listeners]) listener(message.message);
    return Promise.resolve();
  };
  return { toolsRequest, dispose: () => { stop?.(); stop = undefined; listeners.clear(); } };
}
