// Runs code cells in the browser: one session per (note, language), one run at a time per session, a cancel kills the session.
import type { CellLanguage, CellRequest, CellResult, RunCellPort } from "@labshelf/core";

import { cancelledResult, failedResult, findInvalidParam, toCellResult, unsupportedResult, type RuntimeAnswer } from "./cellResult.js";

/** One interpreter for one note: `run` resolves with the cell's answer (a cell error included) and rejects only when the runtime itself failed. */
export interface CellSession {
  run(request: CellRequest): Promise<RuntimeAnswer>;
  /** Stops the interpreter at once, even in the middle of a run. */
  dispose(): void;
}

/** Opens a session for a language the browser runs; it loads its runtime on its first run. */
export type OpenCellSession = (language: BrowserCellLanguage) => CellSession;

type BrowserCellLanguage = Extract<CellLanguage, "python" | "r">;

export interface BrowserCellPort { run: RunCellPort; restart(noteKey: string, language: CellLanguage): void; dispose(): void }

/** How long a session waits for its next cell before its interpreter, 100 MB or more, is closed; as on the desktop. */
const IDLE_MS = 10 * 60 * 1000;

const isBrowserLanguage = (language: CellLanguage): language is BrowserCellLanguage => language === "python" || language === "r";

const keyOf = (noteKey: string, language: CellLanguage): string => `${language}\u0000${noteKey}`;

/** Runs the tasks of one key one after the other. */
function createKeyedQueue(): <T>(key: string, task: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<unknown>>();
  return (key, task) => {
    const turn = (tails.get(key) ?? Promise.resolve()).then(task);
    const tail = turn.catch(() => undefined);
    tails.set(key, tail);
    void tail.then(() => { if (tails.get(key) === tail) { tails.delete(key); } });
    return turn;
  };
}

/** Runs a cell on its session; an abort or a runtime failure kills the session, and an abort settles at once. */
function settleRun(session: CellSession, request: CellRequest, signal: AbortSignal, { elapsed, restarted, kill }: { elapsed(): number; restarted: boolean; kill(): void }): Promise<CellResult> {
  const { language } = request;
  return new Promise((resolve) => {
    let settled = false;
    const settle = (result: CellResult): void => {
      if (settled) { return; }
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve(result);
    };
    const onAbort = (): void => { kill(); settle(cancelledResult(language, elapsed())); };
    signal.addEventListener("abort", onAbort, { once: true });
    session.run(request).then(
      (answer) => settle(toCellResult(answer, language, elapsed(), restarted)),
      (error: unknown) => { kill(); settle(failedResult(language, error, elapsed(), restarted)); },
    );
  });
}

/** @returns a cell port over `open`; a cancelled run kills its session, so the next run of that note starts fresh and says `restarted`. */
export function createCellPort(open: OpenCellSession): BrowserCellPort {
  const sessions = new Map<string, CellSession>();
  const enqueue = createKeyedQueue();
  const idle = new Map<string, ReturnType<typeof setTimeout>>();
  const restartedNext = new Set<string>();

  function drop(key: string): void {
    clearTimeout(idle.get(key));
    idle.delete(key);
    sessions.get(key)?.dispose();
    sessions.delete(key);
  }

  function sessionOf(key: string, language: BrowserCellLanguage): { session: CellSession; restarted: boolean } {
    const current = sessions.get(key);
    if (current) { return { session: current, restarted: false }; }
    const session = open(language);
    sessions.set(key, session);
    return { session, restarted: restartedNext.delete(key) };
  }

  function runNow(key: string, request: CellRequest & { language: BrowserCellLanguage }, signal: AbortSignal): Promise<CellResult> {
    const { language } = request;
    if (signal.aborted) { return Promise.resolve(cancelledResult(language, 0)); }
    const started = Date.now();
    const elapsed = (): number => Date.now() - started;
    clearTimeout(idle.get(key));
    const { session, restarted } = sessionOf(key, language);
    const kill = (): void => { if (sessions.get(key) === session) { drop(key); restartedNext.add(key); } };
    return settleRun(session, request, signal, { elapsed, restarted, kill })
      .finally(() => { if (sessions.get(key) === session) { idle.set(key, setTimeout(kill, IDLE_MS)); } });
  }

  const run: RunCellPort = (request, signal) => {
    const { language } = request;
    if (!isBrowserLanguage(language)) { return Promise.resolve(unsupportedResult(language)); }
    const invalid = findInvalidParam(request.params);
    if (invalid !== undefined) { return Promise.resolve({ status: "error", language, error: `Invalid parameter name ${invalid}`, durationMs: 0 }); }
    const key = keyOf(request.noteKey, language);
    return enqueue(key, () => runNow(key, { ...request, language }, signal));
  };

  return {
    run,
    restart(noteKey, language) {
      const key = keyOf(noteKey, language);
      drop(key);
      restartedNext.delete(key);
    },
    dispose() {
      for (const key of [...sessions.keys()]) { drop(key); }
      restartedNext.clear();
    },
  };
}
