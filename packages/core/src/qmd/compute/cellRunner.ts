// The runtime-neutral port that runs one code cell and reports its result, which each app implements, and the run flow core hosts share.
import type { TexRewrite } from "../item/index.js";
import { formatError } from "../../errors/index.js";
import type { CellLanguage } from "./cellLanguage.js";
import { readCellOptions, writeCellOutput } from "./writeCellOutput.js";

export type CellStatus = "ok" | "error" | "timeout" | "cancelled" | "missing";

/** A widget a cell declares for one of its params; the host draws it and sends `value` back as a param. */
export interface CellControl { name: string; kind: "slider" | "select" | "checkbox"; min?: number; max?: number; step?: number; choices?: (number | string)[]; value: number | string | boolean }

/** One piece of what a cell made before its value, in order: printed text of one stream, a table (a Markdown pipe table), display math (TeX), or a figure (a PNG data URL with its labshelf-plot spec JSON when it has one). */
export type CellOutputPart = { kind: "stream"; name: "stdout" | "stderr"; text: string } | { kind: "table"; text: string } | { kind: "math"; tex: string } | { kind: "image"; src: string; plot?: string };

/**
 * `restarted` is set when the run had to start a fresh session first; `controls` lists the cell's param widgets; `image` is the value's figure as a PNG data URL and `plot` its labshelf-plot spec JSON; `text` is always text, never a figure;
 * `warnings` are the driver's warning lines, never part of `text` and never stored; `durationMs` is the driver round trip only.
 * `outputs` are the parts before the value (stderr, earlier figures, printed text beside a figure, math or an error); a result whose only parts are stdout text has none and carries that text at the start of `text`.
 */
export interface CellResult { status: CellStatus; language: CellLanguage; latex?: string; text?: string; image?: string; error?: string; durationMs: number; restarted?: boolean; controls?: CellControl[]; plot?: string; outputs?: readonly CellOutputPart[]; readonly warnings?: readonly string[] }

/**
 * One cell to run: its code, its language, and the key of the note whose session runs it; `params` are the cell's param values and `preview` marks a run whose result is not stored.
 * `options` are the cell's `#|` option lines, sent beside the code so the code keeps its line numbers (the R driver reads `fig-width` and `fig-height` from them).
 */
export interface CellRequest { code: string; language: CellLanguage; noteKey: string; params?: Record<string, number | string | boolean>; preview?: boolean; options?: string }

/** One variable of a live session: its name, its type (cut to 40 characters) and a short summary of its value (cut to 80). */
export interface CellVariable { name: string; type: string; summary: string }

/** The variables of a note's session: `none` when no session lives, `truncated` when the driver listed only the first 200 by name. */
export type VariablesResult = { state: "none" } | { state: "ok"; variables: CellVariable[]; truncated: boolean } | { state: "failed"; error: string };

/**
 * Cancelling `signal` stops the run (the session is kept when the driver stops in time); the host passes the timeout (the `cells.timeoutSeconds` setting, 300 s by default).
 * `onOutput`, when given, receives the last lines the run printed while it runs.
 */
export interface ICellRunner {
  run(request: CellRequest, opts: { cwd: string; signal: AbortSignal; timeoutMs: number; onOutput?: (text: string) => void }): Promise<CellResult>;
  /** Drops the note's session for `language`, so the next run starts fresh. */
  restart(noteKey: string, language: CellLanguage): Promise<void>;
  /**
   * Evaluates or checks one piece of TeX on the note's Mathematica session, queued behind that note's earlier runs. Aborting `signal` drops the request while it is queued; after it was sent the abort is ignored and the session is never killed for it.
   * Optional because not every runner hosts a Mathematica session.
   */
  runMath?(request: MathRequest, signal?: AbortSignal): Promise<MathResult>;
  /** Lists the variables of the note's live session for `language`, queued behind that note's earlier runs; `none` without starting a session when none lives. Never re-arms the idle timer. */
  variables?(noteKey: string, language: CellLanguage): Promise<VariablesResult>;
  dispose(): Promise<void>;
}

/** The limit of one cell run when the `cells.timeoutSeconds` setting is unset: what Settings shows. */
export const DEFAULT_CELL_TIMEOUT_MS = 300_000;
const MIN_CELL_TIMEOUT_S = 5;
const MAX_CELL_TIMEOUT_S = 86_400;

/** @returns the run limit in ms of the `cells.timeoutSeconds` setting, kept between 5 s and a day; the default when it is not a number. */
export function cellTimeoutMs(seconds: unknown): number {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) { return DEFAULT_CELL_TIMEOUT_MS; }
  return Math.round(Math.min(MAX_CELL_TIMEOUT_S, Math.max(MIN_CELL_TIMEOUT_S, seconds)) * 1000);
}

export type CellRunState = "running" | "done" | "error" | "cancelled" | "missing";

/** What a core host runs a cell with: the app binds its ICellRunner, working directory and timeout; aborting `signal` cancels; `onOutput`, when the host can stream, receives the last lines printed so far. */
export type RunCellPort = (request: CellRequest, signal: AbortSignal, onOutput?: (text: string) => void) => Promise<CellResult>;

/** @returns the state a view shows for a finished run. */
export function toCellRunState(status: CellStatus): Exclude<CellRunState, "running"> {
  if (status === "ok") { return "done"; }
  return status === "timeout" ? "error" : status;
}

/** What a finished run tells the cell that ran: the driver round trip, its warning lines, present only when there are any, and `restarted` when the run had to start a fresh session (the last one was cancelled, timed out, went idle or died). */
export interface CellRunInfo { durationMs: number; warnings?: readonly string[]; restarted?: boolean }

/** @returns the run info a `cellState` message carries, or undefined when it has no `durationMs`. */
export function cellRunInfoOf({ durationMs, warnings, restarted }: { durationMs?: number | undefined; warnings?: readonly string[] | undefined; restarted?: boolean | undefined }): CellRunInfo | undefined {
  return durationMs === undefined ? undefined : { durationMs, ...(warnings ? { warnings } : {}), ...(restarted ? { restarted } : {}) };
}

/** The item a host runs a cell of: reading and storing its body, pushing the items again, and answering the view. */
export interface CellRunTarget {
  /** The item body, or undefined when the item is gone. */
  read(): Promise<string | undefined>;
  write(body: string): Promise<void>;
  /** Pushes the updated items exactly as after any other write. */
  push(): Promise<void> | void;
  /** `info` comes with the end state of a run whose port returned a result. */
  post(state: CellRunState, info?: CellRunInfo): void;
  /** Logs a failed run; the view is told `error`. */
  fail(error: unknown): void;
  /** Receives the result of a preview run, which is never written or pushed. */
  preview?(result: CellResult): void;
  /** Receives the last lines a normal run printed so far, while it runs. */
  progress?(text: string): void;
}

/** The runs a host has in flight, by the view's request id. */
export interface CellRuns {
  run(port: RunCellPort | undefined, request: { requestId: string; label: string; code: string; language: CellLanguage; noteKey: string; params?: CellRequest["params"]; preview?: boolean }, target: CellRunTarget): Promise<void>;
  cancel(requestId: string): void;
}

/** @returns a run registry: each run posts `running` before the runner starts, then writes its result into the item body, pushes the items, then posts the end state. */
export function createCellRuns(): CellRuns {
  const active = new Map<string, AbortController>();
  return {
    async run(port, { requestId, label, code, language, noteKey, params, preview }, target) {
      if (!port) { target.fail(new Error("This host has no cell runner.")); target.post("error"); return; }
      const controller = new AbortController();
      active.set(requestId, controller);
      try {
        const body = await target.read();
        if (body === undefined) { throw new Error("The item to run a cell of is gone."); }
        if (controller.signal.aborted) { target.post("cancelled"); return; }
        target.post("running");
        const options = readCellOptions(body, label);
        let started = true;
        const onOutput = preview || !target.progress ? undefined : (text: string): void => { if (!controller.signal.aborted) target.progress?.(text); };
        const result = await port({ code, language, noteKey, ...(params !== undefined ? { params } : {}), ...(preview ? { preview } : {}), ...(options ? { options } : {}) }, controller.signal, onOutput)
          .catch((error: unknown) => { started = false; return failedRun(target, language, error); });
        const state = controller.signal.aborted ? "cancelled" : toCellRunState(result.status);
        if (preview) { target.preview?.(result); }
        // A stopped run keeps what it printed (writeCellOutput writes nothing for one that printed nothing).
        else if (state !== "missing") { await storeResult(target, label, state === "cancelled" ? { ...result, status: "cancelled" } : result, params); }
        const warnings = result.warnings;
        const info: CellRunInfo | undefined = preview || !started || state === "cancelled" || state === "missing" ? undefined
          : { durationMs: result.durationMs, ...(warnings && warnings.length > 0 ? { warnings } : {}), ...(result.restarted ? { restarted: true } : {}) };
        if (info) { target.post(state, info); } else { target.post(state); }
      } catch (error) {
        target.fail(error);
        target.post("error");
      } finally {
        active.delete(requestId);
      }
    },
    cancel(requestId) { active.get(requestId)?.abort(); },
  };
}

/** A port that rejects (the runner could not start, a bad interpreter setting) is logged and answers an error result, so the cell shows why as its output; its end state carries no run info. */
function failedRun(target: CellRunTarget, language: CellLanguage, error: unknown): CellResult {
  target.fail(error);
  return { status: "error", language, error: formatError(error), durationMs: 0 };
}

/** How often the output is placed again on a body that changed while it was being placed, before the last placement is written anyway. */
const STORE_ATTEMPTS = 5;

// Placing the output awaits, so a host update can change the body meanwhile: the output is placed again on the body read after the await, never written over the newer one.
async function storeResult(target: CellRunTarget, label: string, result: CellResult, params: CellRequest["params"]): Promise<void> {
  const meta = { ran: new Date().toISOString(), ...(params ? { params } : {}) };
  let body = await target.read();
  for (let attempt = 1; body !== undefined; attempt++) {
    const next = await writeCellOutput(body, label, result, meta);
    const now = await target.read();
    if (now === undefined) { return; }
    if (now === body || attempt >= STORE_ATTEMPTS) {
      if (next !== body) { await target.write(next); }
      break;
    }
    body = now;
  }
  if (body !== undefined) { await target.push(); }
}

export type MathOp = "eval" | "numeric" | "solve" | "check";

const MATH_OPS: readonly MathOp[] = ["eval", "numeric", "solve", "check"];

export function isMathOp(value: unknown): value is MathOp {
  return MATH_OPS.some((op) => op === value);
}

export type MathState = "value" | "proved" | "sampled" | "differs" | "conditional" | "unread" | "failed";

/** One piece of TeX to compute (`eval`, `numeric`, `solve`) or to check (`check`), for the session of the note `noteKey`. */
export interface MathRequest { noteKey: string; op: MathOp; tex: string }

/** `rewrites` are the notation rewrites the normaliser applied; `restarted` is set when the request had to start a fresh session first. */
export interface MathResult { state: MathState; latex?: string; readAs?: string; rewrites: TexRewrite[]; messages: string[]; counterexample?: { point: Record<string, number>; lhs: string; rhs: string }; condition?: string; restarted?: boolean }
