// Answers the page's code cell messages: runCell, cancelCell, restartCell, evalMath and listVariables.
// CONTRACT: documents/contracts/helper.md#messages
import { PROTOCOL_VERSION } from "../helperMessages.js";
import type { ILogger } from "../../ports/index.js";
import type { ICellRunner } from "../../qmd/compute/index.js";
import type { HelperHandler } from "./helperHandlers.js";

const CELL_MODULE = "helper-cells";

export interface CellHandlersOptions {
  runner: ICellRunner;
  /** The folder a cwd scope (a project id or `paper:<id>`) names, or undefined for one the helper does not know. */
  resolveCwd(scope: string): string | undefined;
  logger: ILogger;
}

/** Runs one code cell and answers cellResult under the request id. */
// INVARIANT: the controller is registered before any await, because the dispatcher runs a `cancelCell` without waiting for this run.
function createRunCell(options: CellHandlersOptions, running: Map<string, AbortController>): HelperHandler {
  const { runner, resolveCwd, logger } = options;
  return async (message, send) => {
    if (message.type !== "runCell") { throw new Error(`runCell handler received ${message.type}`); }
    const { id } = message;
    const cwd = resolveCwd(message.cwd);
    if (cwd === undefined) {
      void logger.log("WARN", CELL_MODULE, "Cell refused: unknown cwd scope", { id, scope: message.cwd });
      send({ v: PROTOCOL_VERSION, id, type: "error", code: "project-id", message: `cwd "${message.cwd}" is not a project that is open or a known paper` });
      return;
    }
    const controller = new AbortController();
    running.set(id, controller);
    try {
      const result = await runner.run({ code: message.code, language: message.language, noteKey: message.noteKey, ...(message.params !== undefined && { params: message.params }), ...(message.preview === true && { preview: true }), ...(message.options !== undefined && { options: message.options }) }, { cwd, signal: controller.signal, timeoutMs: message.timeoutMs });
      const { status, language, restarted, latex, text, image, error, controls, plot, outputs, warnings, durationMs } = result;
      send({
        v: PROTOCOL_VERSION, id, type: "cellResult", status, language, ...(restarted !== undefined && { restarted }),
        ...(latex !== undefined && { latex }), ...(text !== undefined && { text }), ...(image !== undefined && { image }), ...(error !== undefined && { error }), ...(controls !== undefined && { controls }), ...(plot !== undefined && { plot }),
        ...(outputs !== undefined && outputs.length > 0 && { outputs: [...outputs] }),
        ...(warnings !== undefined && warnings.length > 0 && { warnings: [...warnings] }), durationMs,
      });
    } finally {
      running.delete(id);
    }
  };
}

/** Aborts the run registered under the request id, if any. */
function createCancelCell(logger: ILogger, running: Map<string, AbortController>): HelperHandler {
  return (message) => {
    if (message.type !== "cancelCell") { throw new Error(`cancelCell handler received ${message.type}`); }
    const controller = running.get(message.requestId);
    void logger.log("INFO", CELL_MODULE, controller ? "Cancelling the running cell" : "Cancel with no running cell", { requestId: message.requestId });
    controller?.abort();
    return Promise.resolve();
  };
}

// The dispatcher runs this one ahead of the queue, so a restart lands while a run is still pending.
function createRestartCell(runner: ICellRunner, logger: ILogger): HelperHandler {
  return async (message) => {
    if (message.type !== "restartCell") { throw new Error(`restartCell handler received ${message.type}`); }
    void logger.log("INFO", CELL_MODULE, "Restarting the note's cell session", { language: message.language });
    await runner.restart(message.noteKey, message.language);
  };
}

// A throw becomes an error reply under the id in the dispatcher. The request carries no signal: nothing cancels a math request once sent.
function createEvalMath(options: CellHandlersOptions): HelperHandler {
  const { runner, resolveCwd, logger } = options;
  return async (message, send) => {
    if (message.type !== "evalMath") { throw new Error(`evalMath handler received ${message.type}`); }
    if (!runner.runMath) { throw new Error("This helper's cell runner does not run math."); }
    if (resolveCwd(message.cwd) === undefined) {
      void logger.log("WARN", CELL_MODULE, "Math refused: unknown cwd scope", { id: message.id, scope: message.cwd });
      send({ v: PROTOCOL_VERSION, id: message.id, type: "error", code: "project-id", message: `cwd "${message.cwd}" is not a project that is open or a known paper` });
      return;
    }
    const result = await runner.runMath({ noteKey: message.noteKey, op: message.op, tex: message.tex });
    send({ v: PROTOCOL_VERSION, id: message.id, type: "mathResult", result });
  };
}

// Queued behind the note's earlier runs. A runner without a listing answers none; no cwd is needed, as the session key is the note key and the language.
function createListVariables(runner: ICellRunner): HelperHandler {
  return async (message, send) => {
    if (message.type !== "listVariables") { throw new Error(`listVariables handler received ${message.type}`); }
    const result = runner.variables ? await runner.variables(message.noteKey, message.language) : { state: "none" as const };
    send({ v: PROTOCOL_VERSION, id: message.id, type: "variablesResult", result });
  };
}

/** Runs, cancels and restarts code cells for the page: runCell answers cellResult under the request id, cancelCell aborts a run by that id, restartCell drops a note's session for a language and sends no reply, evalMath answers mathResult and listVariables answers variablesResult under the request id. */
export function createCellHandlers(options: CellHandlersOptions): { runCell: HelperHandler; cancelCell: HelperHandler; restartCell: HelperHandler; evalMath: HelperHandler; listVariables: HelperHandler } {
  const running = new Map<string, AbortController>();
  return {
    runCell: createRunCell(options, running),
    cancelCell: createCancelCell(options.logger, running),
    restartCell: createRestartCell(options.runner, options.logger),
    evalMath: createEvalMath(options),
    listVariables: createListVariables(options.runner),
  };
}
