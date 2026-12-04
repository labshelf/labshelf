// Runs code cells through the session manager: one persistent driver process per (note key, language), launched from the managed Python or a located tool.
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import type { ILogger } from "../../../ports/index.js";
import type { ICellRunner } from "../cellRunner.js";
import { createCellSessions, type DriverLaunch } from "./cellSessions.js";
import { isToolChoiceUnmet, kernelBeside, type ToolChoiceUnmet } from "./locateTool.js";
import { launchRscript } from "./managedR.js";
import type { PythonProvider } from "./managedPython.js";

type LocatedLanguage = "mathematica" | "r";

export interface NodeCellRunnerOptions {
  python: PythonProvider;
  /** The driver script of each language; hosts resolve them next to the bundle. */
  drivers: { python: string; mathematica: string; r: string };
  /**
   * Finds the interpreter or tool of a language under the user's choice, or says the chosen copy is missing. Without it Python falls back to the
   * managed Python; with it nothing falls back, since the choice already names the copy.
   */
  locate?: (language: "python" | LocatedLanguage) => Promise<string | ToolChoiceUnmet | undefined>;
  logger?: ILogger;
}

/** @returns the driver scripts that sit beside this module. PLATFORM: core compiles to CommonJS for Node, where __dirname is this folder; an ESM bundle must pass the paths itself. */
export function bundledCellDrivers(): NodeCellRunnerOptions["drivers"] {
  if (typeof __dirname === "undefined") { throw new Error("The cell driver folder is unknown here: pass the driver paths"); }
  return { python: path.join(__dirname, "cellDriver.py"), mathematica: path.join(__dirname, "cellDriver.wl"), r: path.join(__dirname, "cellDriver.R") };
}

/** @returns the folder of the note file a `file:<uri>` note key names, where its cells run so relative paths resolve beside it; undefined for any other key. */
export function noteWorkingDir(noteKey: string): string | undefined {
  if (!noteKey.startsWith("file:file:")) { return undefined; }
  try { return path.dirname(fileURLToPath(noteKey.slice("file:".length))); } catch { return undefined; }
}

export function createNodeCellRunner({ python, drivers, locate, logger }: NodeCellRunnerOptions): ICellRunner {
  async function launch(language: "python" | LocatedLanguage): Promise<DriverLaunch | { unavailable: string } | undefined> {
    if (language === "python") {
      const located = await locate?.("python");
      if (isToolChoiceUnmet(located)) { return { unavailable: located.message }; }
      if (located) { return { command: located, args: ["-u", drivers.python] }; }
      const status = await python.status();
      const interpreter = status.state === "installed" ? python.pythonPath?.() : undefined;
      return interpreter ? { command: interpreter, args: ["-u", drivers.python] } : undefined;
    }
    const tool = await locate?.(language);
    if (isToolChoiceUnmet(tool)) { return { unavailable: tool.message }; }
    if (!tool) { return undefined; }
    if (language === "mathematica") {
      const kernel = await kernelBeside(tool);
      return kernel ? { command: kernel, args: ["-noprompt", "-script", drivers.mathematica], ready: true } : undefined;
    }
    return launchRscript(tool, ["--vanilla", drivers.r]);
  }
  return createCellSessions({ launch, ...(logger ? { logger } : {}) });
}
