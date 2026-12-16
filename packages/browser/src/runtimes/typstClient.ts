// The page's side of the Typst worker: starts it on the first compile and stops it when a cancelled compile does not end.
import { bx } from "../platform";
import type { BrowserCompileInput, BrowserCompileResult } from "./compileTypes.js";
import type { TypstReply, TypstRequest } from "./typstWorker.js";

/** How long a cancelled compile may go on before its worker is stopped; a new worker loads the compiler and the fonts again. */
const CANCEL_GRACE_MS = 3000;

interface Waiter { resolve(result: BrowserCompileResult): void; reject(error: unknown): void }

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, Waiter>();

function stopWorker(error: Error): void {
  worker?.terminate();
  worker = undefined;
  for (const waiter of waiting.values()) { waiter.reject(error); }
  waiting.clear();
}

function startWorker(): Worker {
  const started = new Worker(bx.runtime.getURL("runtimes/typstWorker.js"), { type: "module", name: "labshelf-typst" });
  started.onmessage = ({ data: { id, result, error } }: MessageEvent<TypstReply>) => {
    const waiter = waiting.get(id);
    waiting.delete(id);
    if (result) { waiter?.resolve(result); } else { waiter?.reject(new Error(error ?? "The Typst compiler stopped without an answer.")); }
  };
  started.onerror = (event) => { event.preventDefault(); stopWorker(new Error(`The Typst compiler stopped: ${event.message || "its worker failed"}`)); };
  return started;
}

/** Compiles one Typst project after any compile already running; aborting `signal` rejects at once with its reason. */
export async function compileTypstInWorker(input: BrowserCompileInput, signal?: AbortSignal): Promise<BrowserCompileResult> {
  signal?.throwIfAborted();
  worker ??= startWorker();
  const running = worker;
  const id = nextId++;
  let onAbort = (): void => undefined;
  const answer = new Promise<BrowserCompileResult>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    onAbort = () => {
      reject(signal?.reason);
      setTimeout(() => { if (worker === running && waiting.has(id)) { stopWorker(new Error("The Typst compiler was stopped.")); } }, CANCEL_GRACE_MS);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  running.postMessage({ id, input } satisfies TypstRequest);
  try { return await answer; } finally { signal?.removeEventListener("abort", onAbort); }
}
