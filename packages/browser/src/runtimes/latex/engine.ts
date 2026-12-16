// Drives one wasm-latex engine worker (pdfTeX, XeTeX, LuaTeX, dvipdfm, BibTeX or makeindex): starting it, its project files and its runs.
// Follows LibrePaper's web/src/lib/latex/driver.js and staging.js (MIT, Copyright (c) 2026 Vincent Arel-Bundock).
import { gunzip, sameBytes } from "@labshelf/core";
import { checkWorker, fetchReleaseFile, LATEX_BASE, loadBundleIndex, loadRelease, type EngineKind } from "./release.js";
import { readWorkingSet, writeWorkingSet } from "./workingSet.js";

/** Biber runs through its own one-shot worker (biber.ts). */
export type TexEngineKind = Exclude<EngineKind, "biber">;

interface EngineRun {
  log: string;
  /** What the engine wrote as its output: the PDF, or XeTeX's XDV. */
  output: Uint8Array | undefined;
}

export interface TexEngine {
  /** Makes the engine's project folder hold exactly `files` and the `generated` files of earlier runs. */
  stage(files: ReadonlyMap<string, Uint8Array>, generated?: ReadonlyMap<string, Uint8Array>): Promise<void>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  /** Undefined for a missing or empty file. */
  read(path: string): Promise<Uint8Array | undefined>;
  /** Runs the engine on `target`: the main file for a TeX engine, the job name for BibTeX and makeindex. */
  run(target: string): Promise<EngineRun>;
  terminate(): void;
}

interface Reply { cmd?: string; result?: string; [field: string]: unknown }
interface Waiter { resolve(reply: Reply): void; reject(error: Error): void }

const RUN_COMMAND: Record<TexEngineKind, string> = {
  pdftex: "compilelatex", xetex: "compilelatex", luatex: "compilelatex", dvipdfm: "compilepdf",
  bibtex: "compilebibtex", bibtex8: "compilebibtex8", makeindex: "compilemakeindex",
};
const TAKES_JOB_NAME = new Set<TexEngineKind>(["bibtex", "bibtex8", "makeindex"]);
/** The name XeTeX and LuaTeX look for their format under, in the project folder; pdfTeX takes its format by message. */
const FORMAT_FILE: Partial<Record<TexEngineKind, string>> = { xetex: "xetex.fmt", luatex: "luatex.fmt" };
const WORKING_SET_LIMIT = 64 * 1024 * 1024;

/** Over the largest format or ICU table of the release once unpacked. */
const MAX_UNPACKED_BYTES = 128 * 1024 * 1024;

/** A format or table as the engine takes it: the release ships some of them as gzip archives. */
async function fetchUnpacked(name: string): Promise<Uint8Array> {
  const bytes = await fetchReleaseFile(name);
  return name.endsWith(".gz") ? gunzip(bytes, MAX_UNPACKED_BYTES) : bytes;
}

class WorkerEngine implements TexEngine {
  // INVARIANT: replies carry no id, only the command they answer, so the waiters of one command are served in order.
  private readonly waiting = new Map<string, Waiter[]>();
  private readonly folders = new Set<string>();
  private readonly started: Promise<Reply>;
  private starting: Waiter | undefined;
  private staged: ReadonlyMap<string, Uint8Array> | undefined;

  constructor(private readonly kind: TexEngineKind, private readonly worker: Worker) {
    this.started = new Promise((resolve, reject) => { this.starting = { resolve, reject }; });
    this.started.catch(() => undefined);
    worker.onmessage = ({ data }: MessageEvent<Reply>) => this.receive(data);
    worker.onerror = (event) => { event.preventDefault(); this.fail(new Error(`The LaTeX engine (${kind}) stopped: ${event.message || "its worker failed"}`)); };
  }

  private receive(message: Reply): void {
    switch (message.cmd) {
      case undefined:
        // The one message without a command says the engine finished starting.
        if (message.result === "ok") { this.starting?.resolve(message); } else { this.starting?.reject(new Error(`The LaTeX engine (${this.kind}) could not start.`)); }
        return;
      case "workererror": this.fail(new Error(String(message["errorMessage"] ?? "The LaTeX engine failed."))); return;
      // Messages nobody waits for (downloads, the resolver's telemetry) are dropped.
      default: this.waiting.get(message.cmd)?.shift()?.resolve(message);
    }
  }

  private fail(error: Error): void {
    this.starting?.reject(error);
    for (const waiters of this.waiting.values()) { for (const waiter of waiters.splice(0)) { waiter.reject(error); } }
  }

  private ask(message: { cmd: string; [field: string]: unknown }, answer = message.cmd, transfer: Transferable[] = []): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const waiters = this.waiting.get(answer) ?? [];
      waiters.push({ resolve, reject });
      this.waiting.set(answer, waiters);
      this.worker.postMessage(message, transfer);
    });
  }

  /** Hands over a copy of `bytes` under `field`, so the cached original stays usable. */
  private give(cmd: string, field: string, bytes: Uint8Array, rest: Record<string, unknown> = {}): Promise<Reply> {
    const buffer = bytes.slice().buffer;
    return this.ask({ cmd, ...rest, [field]: buffer }, cmd, [buffer]);
  }

  async start(format: Uint8Array | undefined, icu: Uint8Array | undefined, index: Uint8Array): Promise<void> {
    await this.started;
    this.worker.postMessage({ cmd: "settexliveurl", url: new URL(`${LATEX_BASE}bundles/`, location.href).href });
    if (this.kind === "pdftex") {
      await this.ask({ cmd: "setpreamblesnapshot", enabled: false });
      await this.give("loadformat", "data", format!);
    } else if (format) { await this.write(FORMAT_FILE[this.kind]!, format); }
    await this.give("loadbundleindex", "data", index);
    const set = await readWorkingSet(this.kind);
    if (set) { await this.give("loadworkingset", "files", set.files, { resolutions: set.resolutions }); }
    if (icu) { await this.give("loadicudata", "data", icu); }
  }

  private async makeFolders(path: string): Promise<void> {
    const parts = path.split("/").slice(0, -1);
    for (let depth = 1; depth <= parts.length; depth++) {
      const folder = parts.slice(0, depth).join("/");
      if (parts[depth - 1] === ".." || this.folders.has(folder)) { continue; }
      this.folders.add(folder);
      await this.ask({ cmd: "mkdir", url: folder });
    }
  }

  async write(path: string, bytes: Uint8Array): Promise<void> {
    await this.makeFolders(path);
    const { result } = await this.ask({ cmd: "writefile", url: path, src: bytes });
    if (result !== "ok") { throw new Error(`The LaTeX engine (${this.kind}) could not take the file ${path}.`); }
  }

  async read(path: string): Promise<Uint8Array | undefined> {
    const { result, data } = await this.ask({ cmd: "readfile", url: path, encoding: "binary" });
    if (result !== "ok" || data === undefined || data === null) { return undefined; }
    // BibTeX's and makeindex's workers answer text whatever encoding is asked for.
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data as ArrayBuffer);
    return bytes.length > 0 ? bytes : undefined;
  }

  async stage(files: ReadonlyMap<string, Uint8Array>, generated: ReadonlyMap<string, Uint8Array> = new Map()): Promise<void> {
    const previous = this.staged;
    this.staged = undefined;
    let dirty = new Set<string>();
    if (!TAKES_JOB_NAME.has(this.kind)) {
      const format = FORMAT_FILE[this.kind];
      const reply = await this.ask({ cmd: "retain", keep: [...files.keys(), ...generated.keys(), ...(format ? [format] : [])] });
      if (reply.result !== "ok") { throw new Error(`The LaTeX engine (${this.kind}) could not update its files.`); }
      // The worker deletes the kept files TeX wrote over or never had, and names them here.
      dirty = new Set(reply["dirty"] as string[] | undefined);
      // The sweep may have removed emptied folders.
      this.folders.clear();
    }
    for (const [path, bytes] of files) {
      const known = previous?.get(path);
      if (known && !dirty.has(path) && sameBytes(known, bytes)) { continue; }
      await this.write(path, bytes);
    }
    for (const [path, bytes] of generated) { if (dirty.has(path)) { await this.write(path, bytes); } }
    this.staged = files;
  }

  async run(target: string): Promise<EngineRun> {
    const byName = TAKES_JOB_NAME.has(this.kind);
    if (!byName) { this.worker.postMessage({ cmd: "setmainfile", url: target }); }
    const reply = await this.ask({ cmd: RUN_COMMAND[this.kind], ...(byName ? { url: target } : {}) }, "compile");
    // A negative status is a crash: the worker may not answer again.
    if (typeof reply["status"] === "number" && reply["status"] < 0) { throw new Error(`The LaTeX engine (${this.kind}) crashed.`); }
    await this.keepWorkingSet();
    const output = reply["pdf"] ? new Uint8Array(reply["pdf"] as ArrayBuffer) : undefined;
    return { log: typeof reply["log"] === "string" ? reply["log"] : "", output: output?.length ? output : undefined };
  }

  private async keepWorkingSet(): Promise<void> {
    const set = await this.ask({ cmd: "workingset", limit: WORKING_SET_LIMIT });
    if (!set["changed"]) { return; }
    void writeWorkingSet(this.kind, { resolutions: set["resolutions"] as unknown[], files: new Uint8Array(set["files"] as ArrayBuffer) }).catch(() => undefined);
  }

  terminate(): void {
    this.worker.terminate();
    this.fail(new Error("The LaTeX engine was stopped."));
  }
}

/** Starts an engine. Its scripts are checked first, then the worker loads them from the browser's HTTP cache, since /runtimes/ answers immutable. */
export async function startEngine(kind: TexEngineKind): Promise<TexEngine> {
  const spec = (await loadRelease()).engines[kind];
  if (!spec) { throw new Error(`The LaTeX release has no ${kind} engine.`); }
  const [script, format, icu, index] = await Promise.all([
    checkWorker(kind),
    spec.format ? fetchUnpacked(spec.format) : undefined,
    spec.icu ? fetchUnpacked(spec.icu) : undefined,
    loadBundleIndex(),
    ...spec.files.filter((name) => name !== spec.worker && name !== spec.format && name !== spec.icu).map(fetchReleaseFile),
  ]);
  const engine = new WorkerEngine(kind, new Worker(LATEX_BASE + script, { name: `labshelf-${kind}` }));
  try { await engine.start(format, icu, index); } catch (error) { engine.terminate(); throw error; }
  return engine;
}
