// One persistent driver process for one (note key, language): spawn with the ready handshake, framed output and responses, one request at a time, interrupt, kill, memory guard, idle close.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir, totalmem } from "node:os";
import * as path from "node:path";
import type { Writable } from "node:stream";

import { createKillSwitch, type KillSwitch } from "../../../latex/node/index.js";
import type { CellStatus } from "../cellRunner.js";
import { frameMarker, lineReader, OutputCollector, parseFrame, type Outcome } from "./cellDriverProtocol.js";

const KILL_GRACE_MS = 2_000;
/** How long an interrupted run has to answer before its process is killed. */
const INTERRUPT_GRACE_MS = 3_000;
const STARTUP_TAIL_LINES = 20;
/** How long a session waits for its pipes to close after the process exits before it settles. */
const CLOSE_WAIT_MS = 200;
const MEMORY_CHECK_MS = 1_000;
/** A run whose driver holds more than this share of the machine's memory is stopped. */
const MEMORY_SHARE = 0.5;
const LIVE_LINES = 40;
const LIVE_EVERY_MS = 250;

/**
 * `ready`: the driver writes one ready frame after its startup; output before it goes to the logger, not to a cell.
 * `requestFd`: on POSIX the requests go on file descriptor 3 and stdin is empty, so a cell that reads stdin gets end of file instead of waiting on the request pipe.
 * `interrupt`: how a cancel or a timeout stops a run and keeps the session: `signal` sends SIGINT (POSIX only), `file` creates the file the driver
 * watches (its path is in LABSHELF_ABORT_FILE). Without it, or when the driver does not answer in time, the process is killed.
 */
export interface DriverLaunch { command: string; args: string[]; env?: Record<string, string>; ready?: boolean; requestFd?: boolean; interrupt?: "signal" | "file" }

export type SessionNote = (message: string, data?: Record<string, unknown>) => void;

export interface SessionContext { readonly key: string; readonly note: SessionNote }

export interface SessionHooks extends SessionContext {
  /** Called each time the session is dropped, by a kill or by the process ending. */
  onDrop(session: Session): void;
  /** Called when the process ended without a kill. */
  onEndedOnItsOwn(): void;
}

interface Pending {
  id: number;
  output: OutputCollector;
  /** Set once the run was interrupted: the status it ends with when the driver answers. */
  interrupted?: CellStatus;
  /** Set when the memory guard stopped the run: the error it ends with. */
  failure?: string;
  settle: (outcome: Outcome) => void;
}

export interface Session {
  readonly child: ChildProcess;
  /** Resolves once the process is gone and the session has settled. */
  readonly gone: Promise<void>;
  pending: Pending | undefined;
  idleTimer: NodeJS.Timeout | undefined;
  /** Set once the session is dropped, by a kill or by the process ending. */
  dead: boolean;
  /** Ends the in-flight run with `status` and kills the process tree. */
  kill(status: CellStatus, error?: string): void;
  /** Stops the in-flight run with `status`, keeping the session when the driver answers within the grace time; else kills it. */
  interrupt(status: CellStatus): void;
  /** Writes one request line. */
  send(line: string): void;
}

interface StreamState {
  /** Without the handshake every line belongs to the running cell from the start. */
  ready: boolean;
  /** The stderr lines written before the ready frame, which explain a driver that fails to start. */
  readonly startupTail: string[];
}

interface Channels { readonly marker: string; readonly abortFile: string | undefined; readonly requests: Writable | null }

function spawnDriver(launch: DriverLaunch, cwd: string): { child: ChildProcess; channels: Channels } {
  const nonce = randomBytes(12).toString("hex");
  const requestFd = launch.requestFd === true && process.platform !== "win32";
  const abortFile = launch.interrupt === "file" ? path.join(tmpdir(), `labshelf-abort-${nonce}`) : undefined;
  // PLATFORM: detached makes the driver a group leader on POSIX so a kill reaches its children; on Windows killTree uses taskkill /T.
  const child = spawn(launch.command, launch.args, {
    cwd,
    env: {
      ...process.env, PYTHONIOENCODING: "utf-8", ...launch.env, LABSHELF_FRAME: nonce,
      ...(requestFd ? { LABSHELF_REQUEST_FD: "3" } : {}), ...(abortFile ? { LABSHELF_ABORT_FILE: abortFile } : {}),
    },
    stdio: requestFd ? ["ignore", "pipe", "pipe", "pipe"] : ["pipe", "pipe", "pipe"],
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  const requests = (requestFd ? child.stdio[3] : child.stdin) as Writable | null;
  return { child, channels: { marker: frameMarker(nonce), abortFile, requests } };
}

function settlePending(session: Session, outcome: Outcome): void {
  const pending = session.pending;
  if (!pending) { return; }
  session.pending = undefined;
  pending.settle(outcome);
}

/** How a pending run ends once the driver answered: an interrupted or guarded run ends with that status, keeping what it printed. */
function answered(pending: Pending, outcome: Outcome & { kind: "response" }): Outcome {
  if (pending.failure !== undefined) { return { kind: "ended", status: "error", error: pending.failure, parts: outcome.parts }; }
  if (pending.interrupted !== undefined) { return { kind: "ended", status: pending.interrupted, parts: outcome.parts }; }
  return outcome;
}

function dropSession(session: Session, hooks: SessionHooks): void {
  session.dead = true;
  clearTimeout(session.idleTimer);
  hooks.onDrop(session);
}

function logStartup(context: SessionContext, stream: string, line: string): void {
  context.note("Cell driver output before it was ready", { key: context.key, stream, line });
}

function readStdout(session: Session, state: StreamState, marker: string, context: SessionContext): ReturnType<typeof lineReader> {
  return lineReader((line) => {
    const at = line.indexOf(marker);
    // Text before a marker is printed text that did not end its line.
    const text = at < 0 ? `${line}\n` : line.slice(0, at);
    if (text !== "") {
      if (!state.ready) { logStartup(context, "stdout", text); } else { session.pending?.output.addStream("stdout", text); }
    }
    if (at < 0) { return; }
    const frame = parseFrame(line.slice(at + marker.length));
    if (!frame) { return; }
    // Lines of the other stream written just before the frame may still be in flight; give them one turn.
    if (frame.kind === "ready") { setImmediate(() => { state.ready = true; }); return; }
    const pending = session.pending;
    // A frame of an earlier request (a thread that prints after its cell returned) is not this run's.
    if (frame.kind === "part") {
      if (pending && frame.id === pending.id) { pending.output.addPart(frame.part); }
      return;
    }
    if (!pending || frame.response.id !== pending.id) { return; }
    setImmediate(() => {
      if (session.pending !== pending) { return; }
      settlePending(session, answered(pending, { kind: "response", response: frame.response, parts: pending.output.take() }));
    });
  });
}

function readStderr(session: Session, state: StreamState, context: SessionContext): ReturnType<typeof lineReader> {
  return lineReader((line) => {
    if (!state.ready) {
      state.startupTail.push(line);
      if (state.startupTail.length > STARTUP_TAIL_LINES) { state.startupTail.shift(); }
      logStartup(context, "stderr", line);
      return;
    }
    session.pending?.output.addStream("stderr", `${line}\n`);
  });
}

/** Calls `finish` with the reason once the process failed to start or exited and its pipes closed (or did not close in time). */
function watchEnd(child: ChildProcess, finish: (reason: string) => void): void {
  child.on("error", (error) => {
    finish(error.message);
  });
  child.on("exit", (code, signal) => {
    const reason = signal ? `signal ${signal}` : `exit code ${String(code)}`;
    const wait = setTimeout(() => finish(reason), CLOSE_WAIT_MS);
    wait.unref();
    child.once("close", () => { clearTimeout(wait); finish(reason); });
  });
}

/** The ended run keeps what it printed; the error names the reason, and adds the startup stderr only for a driver that never became ready (a ready one's stderr is in the parts). */
function endSession(session: Session, hooks: SessionHooks, reason: string, state: StreamState): void {
  if (!session.dead) {
    hooks.onEndedOnItsOwn();
    hooks.note("The cell driver ended on its own", { key: hooks.key, reason });
  }
  dropSession(session, hooks);
  const pending = session.pending;
  if (!pending) { return; }
  const tail = state.ready ? "" : state.startupTail.join("\n").trim();
  const error = pending.failure ?? (tail ? `The cell driver ended (${reason}): ${tail}` : `The cell driver ended (${reason})`);
  settlePending(session, pending.interrupted !== undefined && pending.failure === undefined
    ? { kind: "ended", status: pending.interrupted, parts: pending.output.take() }
    : { kind: "ended", status: "error", error, parts: pending.output.take() });
}

/** Sends SIGINT to the driver's process group (its children too), or creates its abort file; false when the launch has no interrupt here. */
function sendInterrupt(child: ChildProcess, launch: DriverLaunch, abortFile: string | undefined): boolean {
  if (launch.interrupt === "file" && abortFile) {
    try { writeFileSync(abortFile, ""); return true; } catch { return false; }
  }
  if (launch.interrupt !== "signal" || process.platform === "win32" || child.pid === undefined) { return false; }
  try { process.kill(-child.pid, "SIGINT"); return true; } catch { return false; }
}

export function startSession(launch: DriverLaunch, cwd: string, hooks: SessionHooks): Session {
  const { child, channels } = spawnDriver(launch, cwd);
  let killSwitch: KillSwitch | undefined;
  let resolveGone: () => void = () => undefined;
  const gone = new Promise<void>((resolve) => { resolveGone = resolve; });
  const removeAbortFile = (): void => { if (channels.abortFile) { rmSync(channels.abortFile, { force: true }); } };
  const session: Session = {
    child,
    gone,
    pending: undefined,
    idleTimer: undefined,
    dead: false,
    kill(status, error) {
      const pending = session.pending;
      if (pending) { settlePending(session, { kind: "ended", status, ...(error !== undefined ? { error } : {}), parts: pending.output.take() }); }
      dropSession(session, hooks);
      killSwitch ??= createKillSwitch(child, { timeoutMs: undefined, graceMs: KILL_GRACE_MS, note: (message) => hooks.note(message, { key: hooks.key }) });
      killSwitch.terminate();
    },
    interrupt(status) {
      const pending = session.pending;
      if (!pending || session.dead || pending.interrupted !== undefined) { return; }
      pending.interrupted = status;
      if (!sendInterrupt(child, launch, channels.abortFile)) { session.kill(status); return; }
      hooks.note("Interrupting a cell run", { key: hooks.key, status });
      const grace = setTimeout(() => {
        if (session.pending !== pending) { return; }
        hooks.note("The cell driver did not stop in time; killing it", { key: hooks.key });
        session.kill(status);
      }, INTERRUPT_GRACE_MS);
      grace.unref();
    },
    send(line) { channels.requests?.write(line); },
  };
  const state: StreamState = { ready: !launch.ready, startupTail: [] };
  const onStdout = readStdout(session, state, channels.marker, hooks);
  const onStderr = readStderr(session, state, hooks);
  child.stdout?.on("data", onStdout.push);
  child.stderr?.on("data", onStderr.push);
  channels.requests?.on("error", () => undefined);
  let finished = false;
  watchEnd(child, (reason) => {
    if (finished) { return; }
    finished = true;
    onStdout.flush();
    onStderr.flush();
    killSwitch?.close();
    removeAbortFile();
    endSession(session, hooks, reason, state);
    resolveGone();
  });
  return session;
}

/** `onOutput` receives the last lines the run printed, at most every LIVE_EVERY_MS while it runs. */
export interface RequestOptions { readonly signal: AbortSignal; readonly timeoutMs: number; readonly onOutput?: (text: string) => void }

const UNITS: Readonly<Record<string, number>> = { B: 1, KB: 2 ** 10, MB: 2 ** 20, GB: 2 ** 30, TB: 2 ** 40 };

/**
 * The memory process `pid` holds in bytes, or undefined where it cannot be read. PLATFORM: on macOS the resident size leaves out compressed and
 * swapped pages, so `footprint` gives the physical footprint there; elsewhere `ps` gives the resident size.
 */
function heldBytes(pid: number): Promise<number | undefined> {
  return new Promise((resolve) => {
    if (process.platform === "darwin") {
      execFile("footprint", ["-p", String(pid)], { timeout: 2_000 }, (error, stdout) => {
        const match = /phys_footprint:\s*([\d.]+)\s*([KMGT]?B)/.exec(String(stdout));
        if (!error && match) { resolve(Number.parseFloat(match[1]!) * (UNITS[match[2]!] ?? 1)); return; }
        void psBytes(pid).then(resolve);
      });
      return;
    }
    void psBytes(pid).then(resolve);
  });
}

function psBytes(pid: number): Promise<number | undefined> {
  return new Promise((resolve) => {
    execFile("ps", ["-o", "rss=", "-p", String(pid)], { timeout: 1_000 }, (error, stdout) => {
      const kilobytes = Number.parseInt(String(stdout).trim(), 10);
      resolve(error || !Number.isFinite(kilobytes) ? undefined : kilobytes * 1024);
    });
  });
}

/** Stops the run when the driver holds more than MEMORY_SHARE of the machine's memory; returns the stop of the guard. PLATFORM: POSIX only, through `ps`. */
function guardMemory(session: Session, context: SessionContext): () => void {
  const pid = session.child.pid;
  if (process.platform === "win32" || pid === undefined) { return () => undefined; }
  const limit = totalmem() * MEMORY_SHARE;
  const timer = setInterval(() => {
    void heldBytes(pid).then((bytes) => {
      const pending = session.pending;
      if (bytes === undefined || bytes < limit || !pending || pending.failure !== undefined) { return; }
      const gigabytes = (limit / 2 ** 30).toFixed(1);
      context.note("A cell used too much memory; killing its driver", { key: context.key, bytes });
      pending.failure = `The cell used more than ${gigabytes} GB of memory (half of this computer's), so it was stopped.`;
      session.kill("error", pending.failure);
    });
  }, MEMORY_CHECK_MS);
  timer.unref();
  return () => clearInterval(timer);
}

/** Calls `onOutput` with the live text at most every LIVE_EVERY_MS; returns the stop. */
function streamLive(output: OutputCollector, onOutput: ((text: string) => void) | undefined): () => void {
  if (!onOutput) { return () => undefined; }
  let timer: NodeJS.Timeout | undefined;
  output.onChange(() => {
    timer ??= setTimeout(() => { timer = undefined; onOutput(output.liveText(LIVE_LINES)); }, LIVE_EVERY_MS);
  });
  return () => { clearTimeout(timer); output.onChange(undefined); };
}

/** Writes one request line (`line` beside its `id`) and resolves with its response, or with the end of the run on a cancel, a timeout or the process ending. */
export function sendRequest(session: Session, id: number, line: Record<string, unknown>, opts: RequestOptions, context: SessionContext): Promise<Outcome> {
  return new Promise<Outcome>((resolve) => {
    let timer: NodeJS.Timeout | undefined;
    const onAbort = (): void => { session.interrupt("cancelled"); };
    const output = new OutputCollector();
    const stopLive = streamLive(output, opts.onOutput);
    const stopGuard = guardMemory(session, context);
    session.pending = {
      id,
      output,
      settle: (result) => {
        clearTimeout(timer);
        stopLive();
        stopGuard();
        opts.signal.removeEventListener("abort", onAbort);
        resolve(result);
      },
    };
    opts.signal.addEventListener("abort", onAbort, { once: true });
    // The driver's own limit (a little under the host's) lets a driver without an interrupt stop the run itself.
    session.send(`${JSON.stringify({ id, ...line, timeoutMs: opts.timeoutMs })}\n`);
    timer = setTimeout(() => {
      context.note("A cell timed out; interrupting it", { key: context.key, timeoutMs: opts.timeoutMs });
      session.interrupt("timeout");
    }, opts.timeoutMs);
  });
}

/** (Re)starts the idle timer: after `idleMs` without a run the session is killed; `onIdle` runs just before the kill. */
export function armIdle(session: Session, idleMs: number, context: SessionContext, onIdle: () => void): void {
  clearTimeout(session.idleTimer);
  if (session.dead) { return; }
  session.idleTimer = setTimeout(() => {
    if (session.dead || session.pending) { return; }
    context.note("Closing an idle cell driver", { key: context.key });
    onIdle();
    session.kill("cancelled");
  }, idleMs);
  session.idleTimer.unref();
}
